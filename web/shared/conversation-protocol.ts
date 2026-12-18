// Messages between a page and the web app's server about a widget's conversation with an agent, over the WebSocket of
// the conversation. The page that runs the agent in its Linux also passes the server's requests to the agent server
// there, whose own messages are in agent-server-protocol.ts.

import type { AgentEvent, ChatItem, SequencedAgentEvent } from "./agent-server-protocol.ts";

// Where a widget's agent is: it sleeps until a page starts it in its Linux, when the page opens or sends a message,
// and goes back to sleep when that page closes. The conversation is saved at the end of each turn for the next start.
export type AgentPhase = "sleeping" | "starting" | "running";

export interface AgentState {
	phase: AgentPhase;
	// Whether the agent is answering, from the message that asks it until its turn ends.
	busy: boolean;
}

// A request to the agent server in the page's Linux, which the page answers with a RunnerResponsePart. Long bodies go
// in parts, since a WebSocket message has a limit.
export interface RunnerRequestPart {
	type: "runner_request";
	id: string;
	method: string;
	path: string;
	part: number;
	parts: number;
	data: string;
}

export interface RunnerResponsePart {
	type: "runner_response";
	id: string;
	status: number;
	part: number;
	parts: number;
	data: string;
}

// What a widget's agent tells the page over its WebSocket: the whole conversation when the page connects, and then
// each change. The page that runs the agent in its Linux also gets what to do with it.
export type AgentServerMessage =
	// `model` is the conversation's model, which its first message chose, or null for the agent's default.
	| {
			type: "snapshot";
			items: ChatItem[];
			state: AgentState;
			partials: { itemId: string; text: string }[];
			model: string | null;
	  }
	| { type: "state"; state: AgentState }
	| { type: "event"; event: AgentEvent }
	| { type: "error"; message: string }
	| { type: "pong" }
	// Start the agent server in this page's Linux, and say runner_ready when it answers.
	| { type: "start_runner" }
	// Stop the agent server, since another page runs the agent, or the agent could not start.
	| { type: "stop_runner" }
	| RunnerRequestPart;

// What the page tells a widget's agent. The page that runs the agent also says when its agent server is ready, answers
// the requests to it, and passes on its events.
export type AgentClientMessage =
	// `model` names the agent's model for a new conversation, or is left out for the agent's default. A conversation
	// keeps the model of its first message.
	| { type: "prompt"; text: string; model?: string }
	| { type: "stop" }
	| { type: "wake" }
	| { type: "reset" }
	| { type: "ping" }
	| { type: "runner_ready" }
	| { type: "runner_failed"; message: string }
	| RunnerResponsePart
	| { type: "runner_events"; serverId: string; events: SequencedAgentEvent[] };

// The most characters of a body in one part of a runner request or response.
export const RUNNER_PART_LENGTH = 128 * 1024;

// Splits a body into the parts of runner requests or responses.
export function splitParts(text: string): string[] {
	const parts: string[] = [];
	for (let start = 0; start < text.length; start += RUNNER_PART_LENGTH) {
		parts.push(text.slice(start, start + RUNNER_PART_LENGTH));
	}
	return parts.length === 0 ? [""] : parts;
}

export const MAX_AGENT_MESSAGE_LENGTH = 4000;
