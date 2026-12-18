// Claude Code, through the Agent SDK, in one conversation that stays open between messages. A turn ends with Claude's
// result.

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
	getSessionInfo,
	type Query,
	query,
	type SDKMessage,
	type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent, ChatItem } from "../../shared/agent-server-protocol.ts";
import type { Agent, AgentHandlers } from "../agent.ts";
import { CLAUDE_PATH, HOME_DIR, WORKSPACE_DIR } from "../paths.ts";
import { filesBelow } from "../transcript.ts";

const CONFIG_DIR = join(HOME_DIR, ".claude");

interface OpenConversation {
	query: Query;
	input: MessageStream;
}

export class ClaudeAgent implements Agent {
	readonly configDir = CONFIG_DIR;
	readonly credentialsPath = join(CONFIG_DIR, ".credentials.json");
	readonly loginPattern = /\/login|not logged in|not signed in|invalid api key|authenticat|oauth token/i;
	readonly #handlers: AgentHandlers;
	#conversation: OpenConversation | undefined;
	#sessionId: string | undefined;
	#translator = new MessageTranslator();
	#inTurn = false;

	constructor(handlers: AgentHandlers) {
		this.#handlers = handlers;
	}

	get sessionId(): string | undefined {
		return this.#sessionId;
	}

	resume(sessionId: string): void {
		if (this.#conversation === undefined) this.#sessionId = sessionId;
	}

	async send(text: string, model: string | undefined): Promise<void> {
		const conversation = await this.#open(model);
		conversation.input.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
	}

	async interrupt(): Promise<void> {
		await this.#conversation?.query.interrupt();
	}

	async close(): Promise<void> {
		const conversation = this.#conversation;
		this.#conversation = undefined;
		if (conversation !== undefined) {
			conversation.input.close();
			conversation.query.close();
		}
		this.#sessionId = undefined;
	}

	// The transcript of the session, with its subagents and long tool results beside it, and the file history that
	// rewinds it.
	async transcriptFiles(sessionId: string): Promise<string[]> {
		const projects = join(CONFIG_DIR, "projects");
		const paths = [join(CONFIG_DIR, "file-history", sessionId)];
		for (const project of await readdir(projects).catch(() => [])) {
			paths.push(join(projects, project, `${sessionId}.jsonl`), join(projects, project, sessionId));
		}
		return (await Promise.all(paths.map(filesBelow))).flat();
	}

	async #open(model: string | undefined): Promise<OpenConversation> {
		if (this.#conversation !== undefined) return this.#conversation;
		const input = new MessageStream();
		const conversation: OpenConversation = {
			input,
			query: query({
				prompt: input,
				options: {
					cwd: WORKSPACE_DIR,
					pathToClaudeCodeExecutable: CLAUDE_PATH,
					resume: await this.#resumableSessionId(),
					...(model === undefined ? {} : { model }),
					// NOTE: The Linux holds nothing but the widget, and runs as an unprivileged user, so Claude may run
					// any command without asking.
					permissionMode: "bypassPermissions",
					allowDangerouslySkipPermissions: true,
					includePartialMessages: true,
					systemPrompt: { type: "preset", preset: "claude_code" },
					env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
				},
			}),
		};
		this.#conversation = conversation;
		void this.#pump(conversation);
		return conversation;
	}

	// The session to resume. A conversation whose files are gone cannot be resumed, so a new one starts instead.
	async #resumableSessionId(): Promise<string | undefined> {
		const sessionId = this.#sessionId;
		if (sessionId === undefined) return undefined;
		if ((await getSessionInfo(sessionId, { dir: WORKSPACE_DIR })) !== undefined) return sessionId;
		console.error(`The conversation of session ${sessionId} is gone, so a new one starts.`);
		return undefined;
	}

	async #pump(conversation: OpenConversation): Promise<void> {
		let failure: string | undefined;
		try {
			for await (const message of conversation.query) this.#handle(message);
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : String(cause);
		}
		conversation.input.close();
		if (this.#conversation !== conversation) return;
		this.#conversation = undefined;
		this.#inTurn = false;
		this.#handlers.stopped(failure ?? "The agent stopped");
	}

	#handle(message: SDKMessage): void {
		if (message.type === "system") {
			if (message.subtype === "init") this.#sessionId = message.session_id;
			return;
		}
		if (message.type === "result") {
			this.#inTurn = false;
			this.#handlers.result(resultFailure(message));
			return;
		}
		if (message.type !== "stream_event" && message.type !== "assistant" && message.type !== "user") return;
		if (!this.#inTurn) {
			this.#inTurn = true;
			this.#translator = new MessageTranslator();
		}
		for (const event of this.#translator.translate(message)) this.#handlers.event(event);
	}
}

function resultFailure(message: Extract<SDKMessage, { type: "result" }>): string | undefined {
	if (message.subtype !== "success") return message.errors.join("\n") || message.subtype;
	if (message.is_error) return message.result;
	return undefined;
}

// The user's messages of an open query, which waits for the next one while there is none.
class MessageStream implements AsyncIterable<SDKUserMessage> {
	readonly #messages: SDKUserMessage[] = [];
	#wake: (() => void) | undefined;
	#closed = false;

	push(message: Omit<SDKUserMessage, "session_id">): void {
		this.#messages.push({ session_id: "", ...message } as SDKUserMessage);
		this.#wake?.();
	}

	close(): void {
		this.#closed = true;
		this.#wake?.();
	}

	async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
		while (!this.#closed) {
			const message = this.#messages.shift();
			if (message !== undefined) {
				yield message;
				continue;
			}
			await new Promise<void>((resolve) => {
				this.#wake = resolve;
			});
			this.#wake = undefined;
		}
	}
}

// Turns the SDK's messages into the conversation's items. A streamed text and the block that ends it share the ID
// `<message ID>:<block index>`.
class MessageTranslator {
	#streamingMessageId: string | undefined;
	readonly #nextBlockIndex = new Map<string, number>();

	*translate(message: SDKMessage): Iterable<Extract<AgentEvent, { type: "text_delta" | "item" }>> {
		if (message.type === "stream_event") {
			const event = message.event;
			if (event.type === "message_start") {
				this.#streamingMessageId = event.message.id;
			} else if (
				event.type === "content_block_delta" &&
				event.delta.type === "text_delta" &&
				this.#streamingMessageId !== undefined
			) {
				yield { type: "text_delta", itemId: `${this.#streamingMessageId}:${event.index}`, text: event.delta.text };
			}
		} else if (message.type === "assistant") {
			const messageId = message.message.id;
			for (const block of message.message.content) {
				const index = this.#nextBlockIndex.get(messageId) ?? 0;
				this.#nextBlockIndex.set(messageId, index + 1);
				const createdAt = Date.now();
				let item: ChatItem | undefined;
				if (block.type === "text") {
					item = { id: `${messageId}:${index}`, type: "assistant_text", text: block.text, createdAt };
				} else if (block.type === "tool_use") {
					item = { id: block.id, type: "tool_use", name: block.name, input: block.input, createdAt };
				}
				if (item !== undefined) yield { type: "item", item };
			}
		} else if (message.type === "user") {
			const content = message.message.content;
			if (typeof content === "string") return;
			for (const block of content) {
				if (block.type !== "tool_result") continue;
				yield {
					type: "item",
					item: {
						id: `${block.tool_use_id}:result`,
						type: "tool_result",
						toolUseId: block.tool_use_id,
						output: flattenToolResult(block.content),
						isError: block.is_error ?? false,
						createdAt: Date.now(),
					},
				};
			}
		}
	}
}

function flattenToolResult(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part: { type?: string; text?: string }) => (part.type === "text" ? (part.text ?? "") : `[${part.type}]`))
		.join("\n");
}
