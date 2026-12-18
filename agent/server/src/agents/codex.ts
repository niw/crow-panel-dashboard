// Codex, with one `codex exec --json` for each message, which resumes the conversation's thread after the first. A
// message that comes during a turn runs once the one before ends, in the same turn.

import { type ChildProcess, spawn } from "node:child_process";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import type { ChatItem } from "../../shared/agent-server-protocol.ts";
import type { Agent, AgentHandlers } from "../agent.ts";
import { CODEX_PATH, HOME_DIR, WORKSPACE_DIR } from "../paths.ts";
import { filesBelow } from "../transcript.ts";

const CONFIG_DIR = join(HOME_DIR, ".codex");
// How long an interrupted run has to end before it is killed.
const INTERRUPT_GRACE_MS = 5000;

// An item of `codex exec --json`, with the fields that the conversation shows.
interface CodexItem {
	id: string;
	type: string;
	text?: string;
	command?: string;
	aggregated_output?: string;
	exit_code?: number | null;
	status?: string;
	changes?: { path: string; kind: string }[];
	server?: string;
	tool?: string;
	arguments?: unknown;
	result?: unknown;
	error?: { message?: string } | null;
	query?: string;
	items?: unknown;
	message?: string;
}

interface CodexEvent {
	type: string;
	thread_id?: string;
	item?: CodexItem;
	error?: { message?: string };
	message?: string;
}

interface Run {
	process: ChildProcess;
	// Why the run failed, from its events or its exit.
	failure: string | undefined;
	interrupted: boolean;
}

export class CodexAgent implements Agent {
	readonly configDir = CONFIG_DIR;
	readonly credentialsPath = join(CONFIG_DIR, "auth.json");
	readonly loginPattern = /not logged in|codex login|401|unauthorized|refresh token|token (has )?expired|authenticat/i;
	readonly #handlers: AgentHandlers;
	readonly #queue: { text: string; model: string | undefined }[] = [];
	#threadId: string | undefined;
	#run: Run | undefined;
	// Numbers the runs, since the IDs of a run's items start again in the next.
	#runCount = 0;

	constructor(handlers: AgentHandlers) {
		this.#handlers = handlers;
	}

	get sessionId(): string | undefined {
		return this.#threadId;
	}

	resume(sessionId: string): void {
		if (this.#run === undefined) this.#threadId = sessionId;
	}

	async send(text: string, model: string | undefined): Promise<void> {
		this.#queue.push({ text, model });
		if (this.#run === undefined) await this.#runNext();
	}

	async interrupt(): Promise<void> {
		this.#queue.length = 0;
		const run = this.#run;
		if (run === undefined) return;
		run.interrupted = true;
		run.process.kill("SIGINT");
		setTimeout(() => {
			if (run.process.exitCode === null && run.process.signalCode === null) run.process.kill("SIGKILL");
		}, INTERRUPT_GRACE_MS).unref();
	}

	async close(): Promise<void> {
		this.#queue.length = 0;
		const run = this.#run;
		this.#run = undefined;
		run?.process.kill("SIGKILL");
		this.#threadId = undefined;
	}

	// The rollout of the thread, which Codex keeps in ~/.codex/sessions/<date>/rollout-<time>-<thread ID>.jsonl.
	async transcriptFiles(sessionId: string): Promise<string[]> {
		return (await filesBelow(join(CONFIG_DIR, "sessions"))).filter((path) => basename(path).includes(sessionId));
	}

	async #runNext(): Promise<void> {
		const message = this.#queue.shift();
		if (message === undefined) return;
		const threadId = await this.#resumableThreadId();
		const runPrefix = `codex-${Date.now()}-${(this.#runCount += 1)}`;
		const child = spawn(
			CODEX_PATH,
			[
				"exec",
				"--json",
				"--skip-git-repo-check",
				// NOTE: The Linux holds nothing but the widget, and runs as an unprivileged user, so Codex may run any
				// command without asking. Its own sandbox needs bubblewrap, which the image does not have.
				"--dangerously-bypass-approvals-and-sandbox",
				"--cd",
				WORKSPACE_DIR,
				...(message.model === undefined ? [] : ["--model", message.model]),
				...(threadId === undefined ? ["-"] : ["resume", threadId, "-"]),
			],
			{ cwd: WORKSPACE_DIR, env: process.env, stdio: ["pipe", "pipe", "pipe"] },
		);
		const run: Run = { process: child, failure: undefined, interrupted: false };
		this.#run = run;
		child.stdin?.end(message.text);
		let stderr = "";
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString("utf8")).slice(-4000);
		});
		const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
		lines.on("line", (line) => {
			if (this.#run !== run || line.trim() === "") return;
			let event: CodexEvent;
			try {
				event = JSON.parse(line) as CodexEvent;
			} catch {
				console.error(`Codex printed a line that is not JSON: ${line}`);
				return;
			}
			this.#handle(event, run, runPrefix);
		});
		const exit = await new Promise<{ code: number | null; error?: Error }>((resolve) => {
			child.once("error", (error) => resolve({ code: null, error }));
			child.once("close", (code) => resolve({ code }));
		});
		lines.close();
		if (this.#run !== run) return;
		this.#run = undefined;
		if (run.failure === undefined && exit.code !== 0 && !run.interrupted) {
			run.failure = exit.error?.message ?? (stderr.trim() || `Codex exited with ${exit.code}`);
		}
		if (run.failure !== undefined || run.interrupted) this.#queue.length = 0;
		if (this.#queue.length > 0) {
			await this.#runNext();
			return;
		}
		this.#handlers.result(run.failure);
	}

	// The thread to resume. A conversation whose files are gone cannot be resumed, so a new one starts instead.
	async #resumableThreadId(): Promise<string | undefined> {
		const threadId = this.#threadId;
		if (threadId === undefined) return undefined;
		if ((await this.transcriptFiles(threadId)).length > 0) return threadId;
		console.error(`The conversation of thread ${threadId} is gone, so a new one starts.`);
		this.#threadId = undefined;
		return undefined;
	}

	#handle(event: CodexEvent, run: Run, runPrefix: string): void {
		switch (event.type) {
			case "thread.started":
				if (event.thread_id !== undefined) this.#threadId = event.thread_id;
				return;
			case "item.started":
			case "item.completed":
				if (event.item !== undefined) {
					const isCompleted = event.type === "item.completed";
					for (const item of itemsOf(event.item, `${runPrefix}-${event.item.id}`, isCompleted)) {
						this.#handlers.event({ type: "item", item });
					}
				}
				return;
			case "turn.failed":
				run.failure = event.error?.message ?? "The turn failed";
				return;
			case "error":
				run.failure = event.message ?? event.error?.message ?? "Codex failed";
				return;
			case "turn.started":
			case "turn.completed":
			case "item.updated":
				return;
			default:
				console.error(`Codex sent an event that the server does not know: ${event.type}`);
		}
	}
}

// The conversation's entries of an item, as it starts or completes. A tool's call shows as the item starts, or as it
// completes when it was not seen to start, and its result as it completes.
function itemsOf(item: CodexItem, id: string, isCompleted: boolean): ChatItem[] {
	const createdAt = Date.now();
	const call = (name: string, input: unknown): ChatItem => ({ id, type: "tool_use", name, input, createdAt });
	const result = (output: string, isError: boolean): ChatItem => ({
		id: `${id}:result`,
		type: "tool_result",
		toolUseId: id,
		output,
		isError,
		createdAt,
	});
	switch (item.type) {
		case "agent_message":
			return isCompleted && item.text !== undefined
				? [{ id, type: "assistant_text", text: item.text, createdAt }]
				: [];
		case "command_execution":
			return isCompleted
				? [
						call("Bash", { command: item.command }),
						result(item.aggregated_output ?? "", item.status === "failed" || (item.exit_code ?? 0) !== 0),
					]
				: [call("Bash", { command: item.command })];
		case "file_change":
			return isCompleted
				? [
						call("Edit", { changes: item.changes }),
						result(
							(item.changes ?? []).map((change) => `${change.kind} ${change.path}`).join("\n"),
							item.status === "failed",
						),
					]
				: [];
		case "mcp_tool_call":
			return isCompleted
				? [
						call(`${item.server}.${item.tool}`, item.arguments),
						result(
							item.error?.message ?? JSON.stringify(item.result ?? null),
							item.status === "failed" || item.error != null,
						),
					]
				: [call(`${item.server}.${item.tool}`, item.arguments)];
		case "web_search":
			return isCompleted ? [call("WebSearch", { query: item.query }), result("", false)] : [];
		case "todo_list":
			return isCompleted ? [call("TodoWrite", { items: item.items }), result("", false)] : [];
		case "error":
			return isCompleted ? [{ id, type: "error", text: item.message ?? "Codex reported an error", createdAt }] : [];
		default:
			return [];
	}
}
