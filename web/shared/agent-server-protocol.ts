// Messages between the web app and the agent server in a page's Linux, which keeps a conversation with an agent about
// one widget open. The agent's Linux image has a copy of this file, so both sides read it.

// The agents that can write a widget: Claude Code, or Codex. A widget has a conversation with each.
export const AGENT_KINDS = ["claude", "codex"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export function isAgentKind(value: unknown): value is AgentKind {
	return (AGENT_KINDS as readonly unknown[]).includes(value);
}

// One entry of the conversation, as the app shows it. A streamed text and the item that ends it share an ID, and a
// tool's result has the ID of its call with ":result" after it.
export type ChatItem =
	| { id: string; type: "user_message"; text: string; createdAt: number }
	| { id: string; type: "assistant_text"; text: string; createdAt: number }
	| { id: string; type: "tool_use"; name: string; input: unknown; createdAt: number }
	| {
			id: string;
			type: "tool_result";
			toolUseId: string;
			output: string;
			isError: boolean;
			// Whether the call never finished, such as when the agent stopped during it.
			cancelled?: boolean;
			createdAt: number;
	  }
	// What the app says in the conversation, such as that it saved the widget.
	| { id: string; type: "notice"; text: string; createdAt: number }
	| { id: string; type: "error"; text: string; createdAt: number };

export type TurnStatus = "completed" | "interrupted" | "failed";

// What the agent server tells the Worker, in order. Each has a number, which goes up from 0 for each run of the
// server.
export type AgentEvent =
	| { type: "text_delta"; itemId: string; text: string }
	| { type: "item"; item: ChatItem }
	| { type: "turn_start" }
	| {
			type: "turn_end";
			status: TurnStatus;
			error?: string;
			// Whether the agent needs to sign in, in the terminal of the agent's Linux.
			needsLogin?: boolean;
			// The widget's script, the definition that it declares, and its images, when the turn changed the script
			// or the images and check-widget found no problems in them.
			script?: string;
			definition?: unknown;
			images?: WidgetImageFile[];
	  };

export type SequencedAgentEvent = AgentEvent & { sequence: number };

// The header that names the run of the agent server, whose event numbers start again from 0.
export const SERVER_ID_HEADER = "x-agent-server";

// An image of a widget, with its pixels in base64 as bitmap.ts has them.
export interface WidgetImageFile {
	name: string;
	width: number;
	height: number;
	data: string;
}

// A message to the agent, with the widget's saved script and images, which the workspace takes when they differ, such
// as after the user changed them by hand.
export interface MessageRequest {
	text: string;
	script: string;
	images: WidgetImageFile[];
	// The agent's model, such as "opus" or "gpt-6.2-sol", or the agent's default when left out.
	model?: string;
}

// A model's name, as an agent takes it on its command line.
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

// The agent's files of the conversation, which let a later run resume it: the ID of its session, and each file by its
// path under the agent's directory in the home, such as ~/.claude, in base64.
export interface Transcript {
	sessionId: string;
	files: { path: string; data: string }[];
}
