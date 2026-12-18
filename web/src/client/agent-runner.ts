// The part of a widget's page that runs its agent when the server asks: it starts the agent server in this browser's
// Linux, answers the server's requests to it, and passes on its events.

import { SERVER_ID_HEADER, type SequencedAgentEvent } from "../../shared/agent-server-protocol.ts";
import {
	type AgentClientMessage,
	type AgentServerMessage,
	type RunnerRequestPart,
	splitParts,
} from "../../shared/conversation-protocol.ts";
import { ownsAgent, type RunningAgent } from "./agent-activity.ts";
import { fetchAgentServer, startAgentServer, stopAgentServer } from "./agent-linux.ts";
import { loadSignInIntoAgent, saveAgentSignInState } from "./agent-sign-in.ts";

const EVENTS_RETRY_DELAY_MS = 1000;

function errorText(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

interface PendingRequest {
	method: string;
	path: string;
	parts: string[];
	received: number;
}

export class AgentRunner {
	readonly #target: RunningAgent;
	readonly #send: (message: AgentClientMessage) => boolean;
	readonly #requests = new Map<string, PendingRequest>();
	// Aborts reading the events of the running agent server.
	#events: AbortController | null = null;
	// NOTE: All runners share one Linux. Finish stopping the previous server before starting the next.
	static #work: Promise<void> = Promise.resolve();

	constructor(target: RunningAgent, send: (message: AgentClientMessage) => boolean) {
		this.#target = target;
		this.#send = send;
	}

	// Handles the message when it is for the runner, and tells whether it was.
	handle(message: AgentServerMessage): boolean {
		switch (message.type) {
			case "start_runner":
				this.#enqueue(() => this.#start());
				return true;
			case "stop_runner":
				this.#enqueue(() => this.#stop());
				return true;
			case "runner_request":
				this.#receiveRequest(message);
				return true;
			default:
				return false;
		}
	}

	dispose(): void {
		this.#enqueue(() => this.#stop());
	}

	#enqueue(task: () => Promise<void>): void {
		AgentRunner.#work = AgentRunner.#work.then(task).catch((cause: unknown) => console.error(cause));
	}

	async #start(): Promise<void> {
		try {
			await startAgentServer(this.#target.widgetId, this.#target.kind);
			await loadSignInIntoAgent(this.#target.kind);
		} catch (cause) {
			this.#send({ type: "runner_failed", message: errorText(cause) });
			await stopAgentServer();
			return;
		}
		this.#events?.abort();
		const events = new AbortController();
		this.#events = events;
		void this.#readEvents(events.signal);
		this.#send({ type: "runner_ready" });
	}

	async #stop(): Promise<void> {
		const events = this.#events;
		if (events === null) return;
		this.#events = null;
		events.abort();
		await this.#saveSignIn(false);
		await stopAgentServer();
	}

	async #saveSignIn(isRejected: boolean): Promise<void> {
		try {
			await saveAgentSignInState(this.#target.kind, isRejected);
		} catch (cause) {
			console.error("Could not save the agent's sign-in", cause);
		}
	}

	#receiveRequest(message: RunnerRequestPart): void {
		let pending = this.#requests.get(message.id);
		if (pending === undefined) {
			pending = { method: message.method, path: message.path, parts: [], received: 0 };
			this.#requests.set(message.id, pending);
		}
		if (pending.parts[message.part] !== undefined) return;
		pending.parts[message.part] = message.data;
		pending.received += 1;
		if (pending.received < message.parts) return;
		this.#requests.delete(message.id);
		void this.#answer(message.id, pending);
	}

	async #answer(id: string, request: PendingRequest): Promise<void> {
		let status: number;
		let body: string;
		try {
			if (request.path === "/messages" && !(await ownsAgent(this.#target))) {
				throw new Error("Another agent is working in this browser. Try again when it finishes.");
			}
			const hasBody = request.method !== "GET" && request.method !== "HEAD";
			const response = await fetchAgentServer(request.path, {
				method: request.method,
				...(hasBody ? { headers: { "Content-Type": "application/json" }, body: request.parts.join("") } : {}),
			});
			status = response.status;
			body = await response.text();
		} catch (cause) {
			status = 502;
			body = JSON.stringify({ error: errorText(cause) });
		}
		const parts = splitParts(body);
		parts.forEach((data, part) => {
			this.#send({ type: "runner_response", id, status, part, parts: parts.length, data });
		});
	}

	// Passes on the agent server's events, from the start of its run, until `signal` aborts.
	// NOTE: The object skips the events that it has handled.
	async #readEvents(signal: AbortSignal): Promise<void> {
		while (!signal.aborted) {
			try {
				await this.#readEventStream(signal);
			} catch (cause) {
				if (!signal.aborted) console.error("The agent's events stopped", cause);
			}
			if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, EVENTS_RETRY_DELAY_MS));
		}
	}

	async #readEventStream(signal: AbortSignal): Promise<void> {
		const response = await fetchAgentServer("/events", { signal });
		const serverId = response.headers.get(SERVER_ID_HEADER);
		if (!response.ok || response.body === null || serverId === null) {
			throw new Error(`The agent server returned ${response.status}`);
		}
		const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
		signal.addEventListener("abort", () => void reader.cancel().catch(() => undefined), { once: true });
		let buffer = "";
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return;
			buffer += value;
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			const events = lines.filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as SequencedAgentEvent);
			if (events.length === 0) continue;
			this.#send({ type: "runner_events", serverId, events });
			for (const event of events) {
				if (event.type === "turn_end") void this.#saveSignIn(event.needsLogin === true);
			}
		}
	}
}
