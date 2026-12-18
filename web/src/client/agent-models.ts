// The models that each agent can use, which the user chooses for its messages.

import useSWR from "swr";
import type { AgentKind } from "../../shared/agent-server-protocol.ts";
import { runLinuxCommand } from "./agent-linux.ts";

export interface AgentModel {
	// What the agent takes on its command line.
	id: string;
	name: string;
}

// NOTE: Claude Code takes these aliases, and runs the latest model of each.
const CLAUDE_MODELS: AgentModel[] = [
	{ id: "opus", name: "Opus" },
	{ id: "sonnet", name: "Sonnet" },
	{ id: "haiku", name: "Haiku" },
];

interface CodexCatalogModel {
	slug?: unknown;
	display_name?: unknown;
	visibility?: unknown;
	priority?: unknown;
}

// The models that Codex lists in its catalog, in its order, which it has without signing in.
async function readCodexModels(): Promise<AgentModel[]> {
	const output = await runLinuxCommand("/home/user/.local/bin/codex", ["debug", "models"]);
	if (output === null) return [];
	const catalog = JSON.parse(output) as { models?: CodexCatalogModel[] };
	return (catalog.models ?? [])
		.filter((model) => model.visibility === "list" && typeof model.slug === "string")
		.toSorted((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0))
		.map((model) => ({
			id: model.slug as string,
			name: typeof model.display_name === "string" ? model.display_name : (model.slug as string),
		}));
}

// The agent's models, which are none while Codex's are read.
export function useAgentModels(kind: AgentKind): AgentModel[] {
	const { data: codexModels } = useSWR(kind === "codex" ? "agent-models:codex" : null, readCodexModels, {
		revalidateOnFocus: false,
	});
	return kind === "claude" ? CLAUDE_MODELS : (codexModels ?? []);
}
