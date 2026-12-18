// A widget's agent: it keeps the conversation, tells the pages that show it what happens, and saves the widget when a
// turn ends. The agent itself, Claude Code and the agent server, runs in the Linux of one of those pages, the runner,
// which this starts, sends requests to, and hears the agent's events from. Each platform keeps one for each widget,
// with its own storage and WebSockets.

import {
	type AgentEvent,
	type ChatItem,
	type MessageRequest,
	MODEL_PATTERN,
	type SequencedAgentEvent,
} from "../../shared/agent-server-protocol.ts";
import { MAX_SCRIPT_LENGTH } from "../../shared/api.ts";
import {
	type AgentClientMessage,
	type AgentServerMessage,
	type AgentState,
	MAX_AGENT_MESSAGE_LENGTH,
	type RunnerResponsePart,
	splitParts,
} from "../../shared/conversation-protocol.ts";
import { normalizeDefinition } from "../../shared/widget-definition.ts";
import { replaceWidgetImages } from "./images.ts";
import type { SqlDatabase } from "./platform.ts";
import { findWidget, updateWidget } from "./widgets.ts";

function errorText(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

// NOTE: The first start downloads the parts of the Linux image that the agent reads, which may take minutes.
const RUNNER_START_TIMEOUT_MS = 5 * 60 * 1000;
const RUNNER_REQUEST_TIMEOUT_MS = 2 * 60 * 1000;
const SIGN_IN_NEEDED_MESSAGE =
	"The agent needs to sign in to Claude. Sign in from Settings, and send the message again.";

// Where the agent server's events were read up to: the run of the server, and the number of its last event.
interface EventStreamPosition {
	serverId: string | null;
	lastSequence: number;
}

// What a page's WebSocket is to the agent, which the platform keeps with the socket.
export interface SocketRole {
	// Whether the page runs the agent.
	isRunner: boolean;
	// Whether its agent server answers.
	isReady: boolean;
}

interface PendingRequest {
	status: number;
	parts: string[];
	received: number;
	resolve: (response: Response) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

interface RunnerStart {
	resolve: () => void;
	reject: (error: Error) => void;
}

// What the agent keeps, which outlives the pages and the agent server.
export interface AgentStore {
	items(): ChatItem[];
	// Stores the item, in place of the one with its ID.
	putItem(item: ChatItem): void;
	// Claude Code's files of the conversation, as the agent server gives them, or null.
	transcript(): string | null;
	saveTranscript(text: string): void;
	// Forgets the items and the transcript.
	clearConversation(): void;
	get<Value>(key: string): Value | undefined;
	put<Value>(key: string, value: Value): void;
	deleteAll(): Promise<void>;
}

// The pages' WebSockets of the agent, of the platform's type `Socket`.
export interface AgentSockets<Socket> {
	all(): Socket[];
	role(socket: Socket): SocketRole;
	setRole(socket: Socket, role: SocketRole): void;
	send(socket: Socket, text: string): void;
	close(socket: Socket, code: number, reason: string): void;
}

export class AgentConversation<Socket> {
	readonly #store: AgentStore;
	readonly #sockets: AgentSockets<Socket>;
	readonly #database: SqlDatabase;
	// The texts that the agent is writing, by the ID of the item that each ends in. They are not stored.
	readonly #partials = new Map<string, string>();
	// The requests to the runner's agent server that wait for their responses, by ID.
	readonly #requests = new Map<string, PendingRequest>();
	#runnerStart: RunnerStart | null = null;
	#starting: Promise<void> | null = null;
	// The runner's events, handled one batch after another.
	#events: Promise<void> = Promise.resolve();

	constructor(store: AgentStore, sockets: AgentSockets<Socket>, database: SqlDatabase) {
		this.#store = store;
		this.#sockets = sockets;
		this.#database = database;
	}

	// Puts the agent to sleep when the page that ran it closed while the agent was away, such as for a deploy.
	recover(): void {
		if (this.#state.phase !== "sleeping" && this.#readyRunner() === undefined) this.#stopped();
	}

	// Tells the agent which widget it is for.
	setWidgetId(widgetId: string): void {
		this.#store.put("widgetId", widgetId);
	}

	// Takes a page's WebSocket that the platform accepted.
	connected(socket: Socket): void {
		this.#sockets.setRole(socket, { isRunner: false, isReady: false });
		this.#send(socket, this.#snapshot());
	}

	async message(socket: Socket, data: string | Uint8Array): Promise<void> {
		let message: AgentClientMessage;
		try {
			message = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)) as AgentClientMessage;
		} catch {
			return;
		}
		const role = this.#sockets.role(socket);
		switch (message.type) {
			case "ping":
				this.#send(socket, { type: "pong" });
				return;
			case "runner_ready":
				if (!role.isRunner) return;
				this.#sockets.setRole(socket, { isRunner: true, isReady: true } satisfies SocketRole);
				this.#runnerStart?.resolve();
				return;
			case "runner_failed":
				if (role.isRunner) this.#runnerStart?.reject(new Error(message.message));
				return;
			case "runner_response":
				if (role.isRunner) this.#receiveResponse(message);
				return;
			case "runner_events": {
				if (!role.isRunner) return;
				const { serverId, events } = message;
				this.#events = this.#events
					.then(() => this.#applyEvents(serverId, events))
					.catch((cause: unknown) => console.error("Could not handle the agent's events", cause));
				return;
			}
		}
		try {
			switch (message.type) {
				case "prompt":
					// A turn that is still saving must finish before the next prompt reads the widget.
					await this.#events;
					await this.#prompt(message.text, typeof message.model === "string" ? message.model : undefined, socket);
					break;
				case "stop":
					if (this.#isRunning) await this.#agentFetch("/interrupt", "POST");
					break;
				case "wake":
					await this.#ensureStarted(socket);
					break;
				case "reset":
					await this.#reset();
					break;
			}
		} catch (cause) {
			this.#send(socket, { type: "error", message: errorText(cause) });
		}
	}

	// Lets go of a page's WebSocket that closed or failed.
	closed(socket: Socket): void {
		if (this.#sockets.role(socket).isRunner) this.#runnerGone(socket);
	}

	// Closes the pages and removes everything that the agent keeps, for a widget that was deleted.
	async forget(): Promise<void> {
		for (const socket of this.#sockets.all()) this.#sockets.close(socket, 1000, "The widget was deleted");
		await this.#store.deleteAll();
	}

	get #state(): AgentState {
		return this.#store.get<AgentState>("state") ?? { phase: "sleeping", busy: false };
	}

	#setState(state: AgentState): void {
		const current = this.#state;
		if (current.phase === state.phase && current.busy === state.busy) return;
		this.#store.put("state", state);
		this.#broadcast({ type: "state", state });
	}

	// The page that runs the agent, or undefined when none does.
	#runner(): Socket | undefined {
		return this.#sockets.all().find((socket) => this.#sockets.role(socket).isRunner);
	}

	// The page that runs the agent, once its agent server answers.
	#readyRunner(): Socket | undefined {
		const runner = this.#runner();
		return runner !== undefined && this.#sockets.role(runner).isReady ? runner : undefined;
	}

	get #isRunning(): boolean {
		return this.#state.phase === "running" && this.#readyRunner() !== undefined;
	}

	#items(): ChatItem[] {
		return this.#store.items();
	}

	// Stores the item, in place of the one with its ID, and tells the pages.
	#record(item: ChatItem): void {
		this.#store.putItem(item);
		this.#partials.delete(item.id);
		this.#broadcast({ type: "event", event: { type: "item", item } });
	}

	// The conversation's model, which its first message chose, or undefined for the agent's default.
	#model(): string | undefined {
		return this.#store.get<string | null>("model") ?? undefined;
	}

	#snapshot(): AgentServerMessage {
		return {
			type: "snapshot",
			items: this.#items(),
			state: this.#state,
			partials: [...this.#partials].map(([itemId, text]) => ({ itemId, text })),
			model: this.#model() ?? null,
		};
	}

	#send(socket: Socket, message: AgentServerMessage): void {
		try {
			this.#sockets.send(socket, JSON.stringify(message));
		} catch {
			// NOTE: A page that went away is left to close by itself.
		}
	}

	#broadcast(message: AgentServerMessage): void {
		for (const socket of this.#sockets.all()) this.#send(socket, message);
	}

	async #prompt(text: string, model: string | undefined, socket: Socket): Promise<void> {
		const trimmed = text.trim();
		if (trimmed === "" || trimmed.length > MAX_AGENT_MESSAGE_LENGTH) {
			throw new Error(`Write a message of up to ${MAX_AGENT_MESSAGE_LENGTH} characters`);
		}
		if (model !== undefined && !MODEL_PATTERN.test(model)) throw new Error("No such model");
		const widgetId = this.#store.get<string>("widgetId");
		const widget = widgetId === undefined ? null : await findWidget(this.#database, widgetId);
		if (widget === null) throw new Error("The widget no longer exists");
		const wasBusy = this.#state.busy;
		const isNew = this.#items().length === 0;
		if (isNew) this.#store.put("model", model ?? null);
		this.#record({ id: crypto.randomUUID(), type: "user_message", text: trimmed, createdAt: Date.now() });
		if (isNew) this.#broadcast(this.#snapshot());
		this.#setState({ ...this.#state, busy: true });
		try {
			await this.#ensureStarted(socket);
			const request: MessageRequest = {
				text: trimmed,
				script: widget.script,
				images: widget.images.map(({ name, width, height, data }) => ({ name, width, height, data })),
				...(this.#model() === undefined ? {} : { model: this.#model() }),
			};
			const response = await this.#agentFetch("/messages", "POST", JSON.stringify(request));
			// NOTE: A message that the agent could not take ends its turn, which tells why among the events.
			if (!response.ok && response.status !== 500) {
				const body = (await response.json().catch(() => null)) as { error?: string } | null;
				throw new Error(body?.error ?? `The agent server returned ${response.status}`);
			}
		} catch (cause) {
			this.#record({ id: crypto.randomUUID(), type: "error", text: errorText(cause), createdAt: Date.now() });
			if (!wasBusy) this.#setState({ ...this.#state, busy: false });
		}
	}

	// Starts the agent in the page of `socket` when it sleeps.
	async #ensureStarted(socket: Socket): Promise<void> {
		if (this.#starting !== null) await this.#starting;
		if (this.#isRunning) return;
		this.#starting = this.#start(socket).finally(() => {
			this.#starting = null;
		});
		await this.#starting;
	}

	// Has the page start the agent server in its Linux, and gives it the conversation that was saved.
	async #start(socket: Socket): Promise<void> {
		this.#setState({ ...this.#state, phase: "starting" });
		for (const other of this.#sockets.all()) {
			if (other !== socket && this.#sockets.role(other).isRunner) {
				this.#sockets.setRole(other, { isRunner: false, isReady: false } satisfies SocketRole);
				this.#send(other, { type: "stop_runner" });
			}
		}
		this.#sockets.setRole(socket, { isRunner: true, isReady: false } satisfies SocketRole);
		try {
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error("The agent took too long to start")), RUNNER_START_TIMEOUT_MS);
				this.#runnerStart = {
					resolve: () => {
						clearTimeout(timer);
						resolve();
					},
					reject: (error) => {
						clearTimeout(timer);
						reject(error);
					},
				};
				this.#send(socket, { type: "start_runner" });
			});
			const transcript = this.#readTranscript();
			if (transcript !== null) {
				const restored = await this.#agentFetch("/transcript", "PUT", transcript);
				if (!restored.ok) console.error(`Could not restore the conversation: ${restored.status}`);
			}
		} catch (cause) {
			this.#sockets.setRole(socket, { isRunner: false, isReady: false } satisfies SocketRole);
			this.#send(socket, { type: "stop_runner" });
			this.#setState({ phase: "sleeping", busy: false });
			throw new Error(`The agent could not start in this browser: ${errorText(cause)}`);
		} finally {
			this.#runnerStart = null;
		}
		this.#store.put<EventStreamPosition>("events", { serverId: null, lastSequence: -1 });
		this.#setState({ ...this.#state, phase: "running" });
	}

	// Sends a request to the runner's agent server, and returns its response.
	async #agentFetch(path: string, method: string, body = ""): Promise<Response> {
		const runner = this.#readyRunner();
		if (runner === undefined) throw new Error("The agent is not running");
		const id = crypto.randomUUID();
		const parts = splitParts(body);
		const response = new Promise<Response>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#requests.delete(id);
				reject(new Error(`The agent did not answer ${method} ${path}`));
			}, RUNNER_REQUEST_TIMEOUT_MS);
			this.#requests.set(id, { status: 0, parts: [], received: 0, resolve, reject, timer });
		});
		parts.forEach((data, part) => {
			this.#send(runner, { type: "runner_request", id, method, path, part, parts: parts.length, data });
		});
		return await response;
	}

	#receiveResponse(message: RunnerResponsePart): void {
		const pending = this.#requests.get(message.id);
		if (pending === undefined || pending.parts[message.part] !== undefined) return;
		pending.status = message.status;
		pending.parts[message.part] = message.data;
		pending.received += 1;
		if (pending.received < message.parts) return;
		clearTimeout(pending.timer);
		this.#requests.delete(message.id);
		pending.resolve(new Response(pending.parts.join(""), { status: pending.status }));
	}

	// The page that ran the agent closed or left it.
	#runnerGone(socket: Socket): void {
		this.#sockets.setRole(socket, { isRunner: false, isReady: false } satisfies SocketRole);
		const error = new Error("The page that ran the agent closed");
		for (const pending of this.#requests.values()) {
			clearTimeout(pending.timer);
			pending.reject(error);
		}
		this.#requests.clear();
		this.#runnerStart?.reject(error);
		this.#stopped();
	}

	// Marks the calls that were under way as cancelled, since they never get their results, and puts the agent to sleep.
	#stopped(): void {
		const results = new Set(this.#items().flatMap((item) => (item.type === "tool_result" ? [item.toolUseId] : [])));
		for (const item of this.#items()) {
			if (item.type === "tool_use" && !results.has(item.id)) {
				this.#record({
					id: `${item.id}:result`,
					type: "tool_result",
					toolUseId: item.id,
					output: "",
					isError: true,
					cancelled: true,
					createdAt: Date.now(),
				});
			}
		}
		this.#partials.clear();
		this.#setState({ phase: "sleeping", busy: false });
	}

	// Ends the conversation and forgets it, so that the next message starts a new one.
	async #reset(): Promise<void> {
		if (this.#isRunning) await this.#agentFetch("/reset", "POST");
		this.#store.clearConversation();
		this.#store.put("model", null);
		this.#partials.clear();
		this.#setState({ ...this.#state, busy: false });
		this.#broadcast(this.#snapshot());
	}

	// Handles the events that the runner read from its agent server, from where the object left off.
	async #applyEvents(serverId: string, events: SequencedAgentEvent[]): Promise<void> {
		const position = this.#store.get<EventStreamPosition>("events") ?? { serverId: null, lastSequence: -1 };
		if (serverId !== position.serverId) {
			// NOTE: Another run of the server knows nothing of what the last one was doing.
			position.lastSequence = -1;
			if (position.serverId !== null) this.#setState({ ...this.#state, busy: false });
			position.serverId = serverId;
		}
		for (const event of events) {
			if (event.sequence <= position.lastSequence) continue;
			await this.#handleEvent(event);
			position.lastSequence = event.sequence;
			this.#store.put("events", position);
		}
	}

	async #handleEvent({ sequence: _, ...event }: SequencedAgentEvent): Promise<void> {
		switch (event.type) {
			case "text_delta":
				this.#partials.set(event.itemId, (this.#partials.get(event.itemId) ?? "") + event.text);
				this.#broadcast({ type: "event", event });
				return;
			case "item":
				this.#record(event.item);
				return;
			case "turn_start":
				this.#setState({ ...this.#state, busy: true });
				this.#broadcast({ type: "event", event });
				return;
			case "turn_end":
				await this.#endTurn(event);
				return;
		}
	}

	// Saves the script and the images that the turn checked, says how the turn ended, and saves the conversation.
	async #endTurn(event: Extract<AgentEvent, { type: "turn_end" }>): Promise<void> {
		this.#partials.clear();
		const now = Date.now();
		const widgetId = this.#store.get<string>("widgetId");
		if (event.script !== undefined && event.script.length > MAX_SCRIPT_LENGTH) {
			this.#record({
				id: crypto.randomUUID(),
				type: "error",
				text: `The script was not saved: it has more than ${MAX_SCRIPT_LENGTH} characters.`,
				createdAt: now,
			});
		} else if (event.script !== undefined && widgetId !== undefined) {
			try {
				const { definition } = normalizeDefinition(event.definition);
				if (event.images !== undefined && (await findWidget(this.#database, widgetId)) !== null) {
					await replaceWidgetImages(this.#database, widgetId, event.images, now);
				}
				const saved = await updateWidget(this.#database, widgetId, { script: event.script, definition }, now);
				this.#record({
					id: crypto.randomUUID(),
					type: saved === null ? "error" : "notice",
					text: saved === null ? "The widget no longer exists." : "Saved the widget.",
					createdAt: now,
				});
			} catch (cause) {
				this.#record({ id: crypto.randomUUID(), type: "error", text: errorText(cause), createdAt: now });
			}
		}
		if (event.status === "failed") {
			const text = event.needsLogin === true ? SIGN_IN_NEEDED_MESSAGE : (event.error ?? "The agent stopped.");
			this.#record({ id: crypto.randomUUID(), type: "error", text, createdAt: now });
		} else if (event.status === "interrupted") {
			this.#record({ id: crypto.randomUUID(), type: "notice", text: "Stopped.", createdAt: now });
		}
		// NOTE: The pages read the saved widget, so the event goes without its images.
		const { images: _images, ...pageEvent } = event;
		this.#broadcast({ type: "event", event: pageEvent });
		try {
			await this.#saveTranscript();
		} catch (cause) {
			console.error("Could not save the conversation", cause);
		}
		// NOTE: A tab that left the editor can disconnect as soon as the agent is idle.
		this.#setState({ ...this.#state, busy: false });
	}

	#readTranscript(): string | null {
		return this.#store.transcript();
	}

	// Keeps Claude Code's files of the conversation, which the next start resumes it from.
	async #saveTranscript(): Promise<void> {
		if (this.#readyRunner() === undefined) return;
		const response = await this.#agentFetch("/transcript", "GET");
		if (response.status === 404) return;
		if (!response.ok) throw new Error(`The agent server returned ${response.status}`);
		this.#store.saveTranscript(await response.text());
	}
}
