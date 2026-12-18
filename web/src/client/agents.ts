// What the web app knows of each agent: how it is named, where its sign-in is in the Linux, and how to sign in.

import type { AgentKind } from "../../shared/agent-server-protocol.ts";

export interface AgentInfo {
	// The agent's name, such as "Claude Code".
	name: string;
	// The account that the agent signs in with, such as "Claude".
	account: string;
	// The company that makes it, which names its tab in Settings.
	provider: string;
	// The file of the sign-in in the Linux.
	credentialsPath: string;
	// What the user runs in the Linux's terminal to sign in, and what tells that it is done.
	signInSteps: string;
	// When the sign-in was last refreshed or expires, which tells which of two is newer, or 0 when it does not tell.
	freshnessOf(credentials: string): number;
}

function parseObject(text: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export const AGENTS: Record<AgentKind, AgentInfo> = {
	claude: {
		name: "Claude Code",
		account: "Claude",
		provider: "Anthropic",
		credentialsPath: "/home/user/.claude/.credentials.json",
		signInSteps:
			"Run claude, then /login in it, and follow its steps. When it says that you are signed in, press Done.",
		freshnessOf(credentials) {
			const oauth = parseObject(credentials)?.claudeAiOauth as { expiresAt?: unknown } | undefined;
			return typeof oauth?.expiresAt === "number" ? oauth.expiresAt : 0;
		},
	},
	codex: {
		name: "Codex",
		account: "ChatGPT",
		provider: "OpenAI",
		credentialsPath: "/home/user/.codex/auth.json",
		signInSteps:
			"Run codex login --device-auth, open the link that it shows in a browser, and enter the code. When it says that you are signed in, press Done.",
		freshnessOf(credentials) {
			const lastRefresh = parseObject(credentials)?.last_refresh;
			const time = typeof lastRefresh === "string" ? Date.parse(lastRefresh) : Number.NaN;
			return Number.isNaN(time) ? 0 : time;
		},
	},
};
