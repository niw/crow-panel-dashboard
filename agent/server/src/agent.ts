// What the widget's session needs from an agent: Claude Code, or Codex. The server runs one of them, which the page
// names when it starts the server.

import type { AgentEvent } from "../shared/agent-server-protocol.ts";

// What an agent tells the session as it works.
export interface AgentHandlers {
	// A streamed text, or an entry of the conversation.
	event(event: Extract<AgentEvent, { type: "text_delta" | "item" }>): void;
	// The agent answered the messages that it had, with why it failed when it did.
	result(failure: string | undefined): void;
	// The agent stopped working without a result, such as when its process ended.
	stopped(failure: string | undefined): void;
}

export interface Agent {
	// The directory in the home where the agent keeps its sign-in and its conversations, such as ~/.claude.
	readonly configDir: string;
	readonly credentialsPath: string;
	// The agent says this when it is not signed in, or its sign-in no longer works.
	readonly loginPattern: RegExp;
	readonly sessionId: string | undefined;
	// Continues the conversation of an earlier run, whose files are back under the agent's directory.
	resume(sessionId: string): void;
	// Sends the user's message, for the conversation's model, or the agent's default when it is undefined. A message
	// during a turn joins it.
	send(text: string, model: string | undefined): Promise<void>;
	interrupt(): Promise<void>;
	// Ends the conversation, so that the next message starts a new one.
	close(): Promise<void>;
	// The agent's files of the session, which a later run resumes it from.
	transcriptFiles(sessionId: string): Promise<string[]>;
}

export type AgentFactory = (handlers: AgentHandlers) => Agent;
