import Bot from "lucide-react/icons/bot";
import { useState } from "react";
import { AGENT_KINDS, type AgentKind } from "../../../../shared/agent-server-protocol.ts";
import { forgetSignIn, useAgentSignIn } from "../../agent-sign-in.ts";
import { AGENTS } from "../../agents.ts";
import { errorMessage } from "../../api.ts";
import { showError } from "../../toasts.ts";
import { AgentSignInDialog } from "../AgentSignInDialog.tsx";
import { SettingsSection } from "./SettingsSection.tsx";

// The sign-in of one agent, which only this browser keeps.
function AgentSignIn({ kind }: { kind: AgentKind }) {
	const { isSignedIn } = useAgentSignIn(kind);
	const [isTerminalOpen, setIsTerminalOpen] = useState(false);
	const agent = AGENTS[kind];
	const forget = () => void forgetSignIn(kind).catch((cause) => showError(errorMessage(cause)));
	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center gap-2">
				<span className="font-medium">{agent.name}</span>
				<span className={`badge badge-soft badge-sm ${isSignedIn ? "badge-success" : ""}`}>
					{isSignedIn ? "Signed in" : "Not signed in"}
				</span>
			</div>
			<p className="text-sm text-base-content/70">
				{isSignedIn
					? `${agent.name} writes widgets with your ${agent.account} account. Only this browser keeps the sign-in.`
					: `Sign ${agent.name} in to let it write widgets with your ${agent.account} account. Only this browser keeps the sign-in, so sign in again in other browsers.`}
			</p>
			<div className="flex flex-wrap gap-2">
				<button type="button" className="btn btn-sm" onClick={() => setIsTerminalOpen(true)}>
					{isSignedIn ? "Sign in again" : "Sign in"}
				</button>
				{isSignedIn ? (
					<button type="button" className="btn btn-ghost btn-sm text-error" onClick={forget}>
						Forget the sign-in
					</button>
				) : null}
			</div>
			<AgentSignInDialog kind={kind} isOpen={isTerminalOpen} onClose={() => setIsTerminalOpen(false)} />
		</div>
	);
}

// How the agents sign in, one tab for each company that makes one.
export function AgentSection() {
	const [kind, setKind] = useState<AgentKind>("claude");
	return (
		<SettingsSection
			title="Agent"
			icon={Bot}
			description="Choose the agent that writes a widget as you edit it. Sign in the ones that you use."
		>
			<div role="tablist" className="tabs tabs-border tabs-sm">
				{AGENT_KINDS.map((option) => (
					<button
						key={option}
						type="button"
						role="tab"
						aria-selected={option === kind}
						className={`tab ${option === kind ? "tab-active" : ""}`}
						onClick={() => setKind(option)}
					>
						{AGENTS[option].provider}
					</button>
				))}
			</div>
			<AgentSignIn key={kind} kind={kind} />
		</SettingsSection>
	);
}
