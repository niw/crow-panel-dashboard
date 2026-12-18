import { useMemo, useSyncExternalStore } from "react";
import type { AgentEvent, AgentKind, ChatItem } from "../../shared/agent-server-protocol.ts";
import type { AgentClientMessage, AgentServerMessage, AgentState } from "../../shared/conversation-protocol.ts";
import { type RunningAgent, runningAgent, setRunningAgent } from "./agent-activity.ts";
import { AgentRunner } from "./agent-runner.ts";
import { refreshWidgets, widgetAgentUrl } from "./api.ts";
import { showError } from "./toasts.ts";

const PING_INTERVAL_MS = 15_000;
const MIN_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;

interface Conversation {
	items: ChatItem[];
	// The texts that the agent is writing, by the ID of the item that each ends in, in the order they started.
	partials: Map<string, string>;
	// Unknown until the first snapshot.
	state: AgentState | null;
	// The conversation's model, or null for the agent's default.
	model: string | null;
}

interface SessionSnapshot extends Conversation {
	connection: "connecting" | "open" | "closed";
	blockedBy: string | null;
}

const INITIAL: SessionSnapshot = {
	items: [],
	partials: new Map(),
	state: null,
	model: null,
	connection: "connecting",
	blockedBy: null,
};

function reduce(conversation: Conversation, message: AgentServerMessage): Conversation {
	switch (message.type) {
		case "snapshot":
			return {
				items: message.items,
				partials: new Map(message.partials.map((partial) => [partial.itemId, partial.text])),
				state: message.state,
				model: message.model,
			};
		case "state":
			return { ...conversation, state: message.state };
		case "event":
			return reduceEvent(conversation, message.event);
		default:
			return conversation;
	}
}

function reduceEvent(conversation: Conversation, event: AgentEvent): Conversation {
	switch (event.type) {
		case "text_delta": {
			const partials = new Map(conversation.partials);
			partials.set(event.itemId, (partials.get(event.itemId) ?? "") + event.text);
			return { ...conversation, partials };
		}
		case "item": {
			const index = conversation.items.findIndex((item) => item.id === event.item.id);
			const items = index === -1 ? [...conversation.items, event.item] : conversation.items.with(index, event.item);
			const partials = new Map(conversation.partials);
			partials.delete(event.item.id);
			return { ...conversation, items, partials };
		}
		case "turn_end":
			return { ...conversation, partials: new Map() };
		default:
			return conversation;
	}
}

interface Editor {
	widgetId: string;
	kind: AgentKind;
	notify: () => void;
}

const editors = new Set<Editor>();
let active: AgentSession | null = null;

// One Linux and workspace serve this tab. A different editor waits for the current turn to finish.
function updateSession(): void {
	const current = active;
	const subscribed = [...editors];
	if (current !== null && !current.hasWork && !subscribed.some((editor) => current.matches(editor))) {
		current.close();
		active = null;
	}
	const first = subscribed[0];
	if (active === null && first !== undefined) active = new AgentSession(first.widgetId, first.kind);
	setRunningAgent(active?.hasWork ? active.target : null, active?.isRunner === true);
	for (const editor of subscribed) editor.notify();
}

class AgentSession {
	readonly target: RunningAgent;
	readonly waiting: SessionSnapshot;
	snapshot = INITIAL;
	#socket: WebSocket | null = null;
	#runner: AgentRunner | null = null;
	#pingTimer?: ReturnType<typeof setInterval>;
	#reconnectTimer?: ReturnType<typeof setTimeout>;
	#reconnectDelay = MIN_RECONNECT_DELAY_MS;
	isRunner = false;
	#pendingPrompt = false;

	constructor(widgetId: string, kind: AgentKind) {
		this.target = { widgetId, kind };
		this.waiting = { ...INITIAL, blockedBy: widgetId };
		this.#connect();
	}

	matches(editor: Pick<Editor, "widgetId" | "kind">): boolean {
		return this.target.widgetId === editor.widgetId && this.target.kind === editor.kind;
	}

	get hasWork(): boolean {
		const state = this.snapshot.state;
		// A running agent in another tab needs no help from this one.
		return this.#pendingPrompt || (state?.busy === true && (this.isRunner || state.phase !== "running"));
	}

	send(message: AgentClientMessage): boolean {
		if (this.#socket?.readyState !== WebSocket.OPEN) return false;
		const running = runningAgent();
		if (running && !this.matches(running) && (message.type === "prompt" || message.type === "wake")) return false;
		this.#socket.send(JSON.stringify(message));
		// NOTE: The editor can close before the server reports that the agent is busy.
		if (message.type === "prompt") {
			this.#pendingPrompt = true;
			updateSession();
		}
		return true;
	}

	#connect(): void {
		const { widgetId, kind } = this.target;
		const socket = new WebSocket(widgetAgentUrl(widgetId, kind));
		this.#socket = socket;
		const runner = new AgentRunner(this.target, (message) => this.#socket === socket && this.send(message));
		this.#runner = runner;
		socket.addEventListener("open", () => {
			if (this.#socket !== socket) return;
			this.#reconnectDelay = MIN_RECONNECT_DELAY_MS;
			this.#pingTimer = setInterval(() => this.send({ type: "ping" }), PING_INTERVAL_MS);
			this.snapshot = { ...this.snapshot, connection: "open" };
			updateSession();
		});
		socket.addEventListener("message", (event) => {
			if (this.#socket !== socket) return;
			const message = JSON.parse(String(event.data)) as AgentServerMessage;
			if (runner.handle(message)) {
				if (message.type === "start_runner" || message.type === "stop_runner") {
					this.isRunner = message.type === "start_runner";
					updateSession();
				}
				return;
			}
			if (message.type === "pong") return;
			if (message.type === "error") {
				this.#pendingPrompt = false;
				showError(message.message);
			}
			if (message.type === "event" && message.event.type === "turn_end") void refreshWidgets();
			const next = reduce(this.snapshot, message);
			if (message.type === "state" && message.state.busy) this.#pendingPrompt = false;
			if (
				message.type === "event" &&
				message.event.type === "item" &&
				message.event.item.type === "user_message" &&
				next.state?.busy
			) {
				this.#pendingPrompt = false;
			}
			this.snapshot = { ...next, connection: "open", blockedBy: null };
			updateSession();
		});
		socket.addEventListener("close", () => {
			if (this.#socket !== socket) return;
			this.close();
			this.snapshot = { ...this.snapshot, connection: "closed", state: null };
			this.#reconnectTimer = setTimeout(() => {
				this.#connect();
				this.snapshot = { ...this.snapshot, connection: "connecting" };
				updateSession();
			}, this.#reconnectDelay);
			this.#reconnectDelay = Math.min(this.#reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
			updateSession();
		});
	}

	close(): void {
		clearInterval(this.#pingTimer);
		clearTimeout(this.#reconnectTimer);
		const socket = this.#socket;
		this.#socket = null;
		socket?.close();
		this.#runner?.dispose();
		this.#runner = null;
		this.isRunner = false;
		this.#pendingPrompt = false;
	}
}

export function agentSession(widgetId: string, kind: AgentKind) {
	const target = { widgetId, kind };
	return {
		subscribe(notify: () => void) {
			const editor = { ...target, notify };
			editors.add(editor);
			updateSession();
			return () => {
				editors.delete(editor);
				updateSession();
			};
		},
		getSnapshot() {
			if (active === null) return INITIAL;
			return active.matches(target) ? active.snapshot : active.waiting;
		},
		send(message: AgentClientMessage) {
			return active?.matches(target) === true && active.send(message);
		},
	};
}

export function useAgentSession(widgetId: string, kind: AgentKind) {
	const session = useMemo(() => agentSession(widgetId, kind), [widgetId, kind]);
	const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
	return { ...snapshot, send: session.send };
}
