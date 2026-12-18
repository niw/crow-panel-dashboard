import CircleCheck from "lucide-react/icons/circle-check";
import CircleSlash from "lucide-react/icons/circle-slash";
import CircleX from "lucide-react/icons/circle-x";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Send from "lucide-react/icons/send";
import Square from "lucide-react/icons/square";
import Wrench from "lucide-react/icons/wrench";
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";
import { type AgentKind, type ChatItem, MODEL_PATTERN } from "../../../shared/agent-server-protocol.ts";
import type { Widget } from "../../../shared/api.ts";
import { MAX_AGENT_MESSAGE_LENGTH } from "../../../shared/conversation-protocol.ts";
import { agentEditPath, useRunningAgent } from "../agent-activity.ts";
import { useAgentModels } from "../agent-models.ts";
import { AGENTS } from "../agents.ts";
import { belongsToInputMethod } from "../input-method.ts";
import { localStorageKey } from "../local-storage.ts";
import { Link } from "../router.tsx";
import { showError } from "../toasts.ts";
import { useAgentSession } from "../use-agent-session.ts";
import { useStoredState } from "../use-stored-state.ts";
import { askConfirm } from "./Dialogs.tsx";
import { LazyView, MarkdownText } from "./LazyViews.tsx";

// How close to the end the conversation has to be scrolled to follow it.
const FOLLOWING_DISTANCE = 40;
const MAX_SUMMARY_LENGTH = 120;

type ToolUse = Extract<ChatItem, { type: "tool_use" }>;
type ToolResult = Extract<ChatItem, { type: "tool_result" }>;

// What a tool call works on, such as the command that it runs or the file that it reads, without the file's content.
function summarizeToolInput(input: unknown): string {
	if (typeof input !== "object" || input === null) return "";
	const fields = input as Record<string, unknown>;
	for (const key of ["command", "file_path", "pattern", "url", "query", "description"]) {
		const value = fields[key];
		if (typeof value === "string") return (value.split("\n")[0] ?? "").slice(0, MAX_SUMMARY_LENGTH);
	}
	return "";
}

// A call of a tool, folded, with its result once it comes.
function ToolCall({ call, result, isWaiting }: { call: ToolUse; result: ToolResult | undefined; isWaiting: boolean }) {
	const summary = summarizeToolInput(call.input);
	const icon =
		result === undefined ? (
			isWaiting ? (
				<span className="loading loading-spinner loading-xs" role="status" aria-label="Running" />
			) : (
				<Wrench className="size-3.5" />
			)
		) : result.cancelled === true ? (
			<CircleSlash className="size-3.5 text-base-content/50" />
		) : result.isError ? (
			<CircleX className="size-3.5 text-error" />
		) : (
			<CircleCheck className="size-3.5 text-success" />
		);
	return (
		<details className="collapse-arrow collapse rounded-box bg-base-200 text-xs">
			<summary className="collapse-title flex min-h-0 items-center gap-2 py-1.5 ps-3 pe-8">
				<span className="shrink-0">{icon}</span>
				<span className="shrink-0 font-semibold">{call.name}</span>
				<span className="min-w-0 truncate font-mono text-base-content/70">{summary}</span>
			</summary>
			<div className="collapse-content flex flex-col gap-2">
				<pre className="max-h-48 overflow-auto rounded bg-base-300/60 p-2 whitespace-pre-wrap">
					{JSON.stringify(call.input, null, 2)}
				</pre>
				{result === undefined ? null : (
					<pre
						className={`max-h-60 overflow-auto rounded bg-base-300/60 p-2 whitespace-pre-wrap ${result.isError ? "text-error" : ""}`}
					>
						{result.cancelled === true ? "The call was cancelled." : result.output || "(no output)"}
					</pre>
				)}
			</div>
		</details>
	);
}

function ConversationItem({
	item,
	results,
	isBusy,
}: {
	item: ChatItem;
	results: Map<string, ToolResult>;
	isBusy: boolean;
}) {
	switch (item.type) {
		case "user_message":
			return (
				<div className="chat chat-end">
					<div className="chat-bubble chat-bubble-primary text-sm whitespace-pre-wrap">{item.text}</div>
				</div>
			);
		case "assistant_text":
			return <MarkdownText text={item.text} className="text-sm" />;
		case "tool_use":
			return <ToolCall call={item} result={results.get(item.id)} isWaiting={isBusy} />;
		case "tool_result":
			return null;
		case "notice":
			return (
				<p className="flex items-center gap-1 text-xs text-success">
					<CircleCheck className="size-3.5" />
					{item.text}
				</p>
			);
		case "error":
			return (
				<div role="alert" className="alert alert-error alert-soft text-sm whitespace-pre-wrap">
					{item.text}
				</div>
			);
	}
}

declare module "../local-storage.ts" {
	interface LocalStorageKeys {
		// The model that each agent uses, by the agent, or an empty string for the agent's default.
		"agent:model": true;
	}
}

function parseModel(stored: unknown): string {
	return typeof stored === "string" && (stored === "" || MODEL_PATTERN.test(stored)) ? stored : "";
}

// Each agent has its own conversation. Only a new conversation can choose a model.
function AgentChoice({
	kinds,
	kind,
	onChooseKind,
	model,
	onChooseModel,
}: {
	// The agents that the user can choose, which are the ones signed in.
	kinds: readonly AgentKind[];
	kind: AgentKind;
	onChooseKind?: (kind: AgentKind) => void;
	model: string;
	onChooseModel?: (model: string) => void;
}) {
	const models = useAgentModels(kind);
	const modelName = model === "" ? "Default model" : (models.find((option) => option.id === model)?.name ?? model);
	if (!onChooseKind && !onChooseModel) {
		return <span className="text-xs text-base-content/70">{`${AGENTS[kind].name} · ${modelName}`}</span>;
	}
	return (
		<>
			{onChooseKind ? (
				<select
					className="select select-xs w-auto"
					value={kind}
					onChange={(event) => onChooseKind(event.target.value as AgentKind)}
					aria-label="Agent"
				>
					{kinds.map((option) => (
						<option key={option} value={option}>
							{AGENTS[option].name}
						</option>
					))}
				</select>
			) : (
				<span className="text-xs text-base-content/70">{AGENTS[kind].name}</span>
			)}
			{onChooseModel ? (
				<select
					className="select select-xs w-auto"
					value={model}
					onChange={(event) => onChooseModel(event.target.value)}
					aria-label="Model"
				>
					<option value="">Default model</option>
					{/* NOTE: Keep the stored model while the catalog loads. */}
					{model && !models.some((option) => option.id === model) && <option value={model}>{model}</option>}
					{models.map((option) => (
						<option key={option.id} value={option.id}>
							{option.name}
						</option>
					))}
				</select>
			) : (
				<span className="text-xs text-base-content/70">{modelName}</span>
			)}
		</>
	);
}

// The message to the agent, what goes with it at the start of the row below it, and the buttons that start the
// conversation over, and send the message, or stop the agent while it works.
function Composer({
	draft,
	onChangeDraft,
	leading,
	status,
	canSend,
	isBusy,
	onSubmit,
	onStop,
	onStartOver,
}: {
	draft: string;
	onChangeDraft: (draft: string) => void;
	leading: ReactNode;
	status: string;
	canSend: boolean;
	isBusy: boolean;
	onSubmit: () => void;
	onStop: () => void;
	// Undefined while there is no conversation to start over.
	onStartOver: (() => void) | undefined;
}) {
	return (
		<form
			className="flex flex-col gap-2"
			onSubmit={(event: FormEvent<HTMLFormElement>) => {
				event.preventDefault();
				onSubmit();
			}}
		>
			<textarea
				className="textarea w-full"
				rows={3}
				maxLength={MAX_AGENT_MESSAGE_LENGTH}
				placeholder="Show the next three departures, and make the time larger"
				value={draft}
				onChange={(event) => onChangeDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !belongsToInputMethod(event.nativeEvent)) {
						event.currentTarget.form?.requestSubmit();
					}
				}}
				aria-label="Message to the agent"
			/>
			<div className="flex flex-wrap items-center gap-2">
				{leading}
				<span className="min-w-0 flex-1 text-xs text-base-content/60">{status}</span>
				{onStartOver === undefined ? null : (
					<button type="button" className="btn btn-ghost btn-xs" onClick={onStartOver}>
						<RotateCcw className="size-3.5" />
						Start over
					</button>
				)}
				{isBusy && draft.trim() === "" ? (
					<button type="button" className="btn btn-sm" onClick={onStop}>
						<Square className="size-4" />
						Stop
					</button>
				) : (
					<button type="submit" className="btn btn-primary btn-sm" disabled={!canSend || draft.trim() === ""}>
						<Send className="size-4" />
						Send
					</button>
				)}
			</div>
		</form>
	);
}

// The conversation of the widget with the agent, which changes the widget's saved script. It continues across visits,
// and each agent has its own. Before the first message, it is only the message to send, in the middle.
// NOTE: A page that changes the agent mounts this afresh, with the key of the agent, so that nothing of one
// conversation stays in another. The draft belongs to the page, so that it stays. The agent is one that is signed in.
export function AgentConversation({
	widget,
	kinds,
	kind,
	onChooseKind,
	draft,
	onChangeDraft,
	hasUnsavedChanges,
}: {
	widget: Widget;
	kinds: readonly AgentKind[];
	kind: AgentKind;
	onChooseKind: (kind: AgentKind) => void;
	draft: string;
	onChangeDraft: (draft: string) => void;
	hasUnsavedChanges: boolean;
}) {
	const session = useAgentSession(widget.id, kind);
	const running = useRunningAgent();
	const blockedBy =
		running && (running.widgetId !== widget.id || running.kind !== kind) ? running.widgetId : session.blockedBy;
	const [model, setModel] = useStoredState(localStorageKey("agent:model", kind), parseModel);
	const scrollRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	// Whether the conversation follows its end as it grows, which it stops doing when the user scrolls up.
	const isFollowingRef = useRef(true);
	const state = session.state;
	const isBusy = state?.busy === true;
	const isConnected = session.connection === "open" && state !== null;
	const isEmpty = session.items.length === 0 && session.partials.size === 0 && !isBusy;

	// NOTE: The agent starts as the page opens, so that the first message does not wait the seconds that it takes.
	// It starts once a visit, so that an agent that cannot start does not try again and again.
	const hasStartedRef = useRef(false);
	const send = session.send;
	useEffect(() => {
		if (blockedBy || hasStartedRef.current || !isConnected || state?.phase !== "sleeping") return;
		hasStartedRef.current = true;
		send({ type: "wake" });
	}, [blockedBy, isConnected, state?.phase, send]);

	useEffect(() => {
		const scroller = scrollRef.current;
		const content = contentRef.current;
		if (blockedBy || isEmpty || scroller === null || content === null) return;
		const observer = new ResizeObserver(() => {
			if (isFollowingRef.current) scroller.scrollTo({ top: scroller.scrollHeight });
		});
		observer.observe(content);
		return () => observer.disconnect();
	}, [isEmpty, blockedBy]);

	if (blockedBy !== null) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm">
				<p>An agent is working on another widget. You can send a message here when it finishes.</p>
				<Link to={agentEditPath(blockedBy)} className="btn btn-sm">
					View running agent
				</Link>
			</div>
		);
	}

	const results = new Map(
		session.items.flatMap((item) => (item.type === "tool_result" ? [[item.toolUseId, item] as const] : [])),
	);

	const submit = () => {
		const text = draft.trim();
		if (text === "") return;
		if (!session.send({ type: "prompt", text, ...(model === "" ? {} : { model }) })) {
			showError("The agent is not connected. Try again in a moment.");
			return;
		}
		isFollowingRef.current = true;
		onChangeDraft("");
	};

	const startOver = async () => {
		const isConfirmed = await askConfirm({
			title: "Start over?",
			message: "The agent forgets this conversation. The widget's script stays as it is.",
			confirmLabel: "Start over",
			danger: true,
		});
		if (isConfirmed) session.send({ type: "reset" });
	};

	const composer = (
		<Composer
			draft={draft}
			onChangeDraft={onChangeDraft}
			leading={
				<AgentChoice
					kinds={kinds}
					kind={kind}
					onChooseKind={!running && !isBusy && kinds.length > 1 ? onChooseKind : undefined}
					model={isEmpty ? model : (session.model ?? "")}
					onChooseModel={isEmpty && !running ? setModel : undefined}
				/>
			}
			status={
				hasUnsavedChanges
					? "Save or revert the script first, since the agent changes the saved one."
					: !isConnected
						? session.connection === "closed"
							? "Offline"
							: "Connecting"
						: "⌘ Enter to send"
			}
			canSend={!hasUnsavedChanges && isConnected}
			isBusy={isBusy}
			onSubmit={submit}
			onStop={() => session.send({ type: "stop" })}
			onStartOver={isEmpty || !isConnected ? undefined : () => void startOver()}
		/>
	);

	if (isEmpty) {
		return (
			<div className="flex min-h-0 flex-1 flex-col items-center justify-center scroll-panel">
				<div className="flex w-full max-w-2xl flex-col gap-3">
					<p className="text-center text-sm text-base-content/60">
						Ask the agent to write or change this widget. It changes the saved script, checks it in every size of slot,
						and saves it when it is done.
					</p>
					{composer}
				</div>
			</div>
		);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			<div
				ref={scrollRef}
				className="min-h-0 flex-1 scroll-panel"
				onScroll={(event) => {
					const scroller = event.currentTarget;
					isFollowingRef.current =
						scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOWING_DISTANCE;
				}}
			>
				<div ref={contentRef} className="flex flex-col gap-3">
					<LazyView>
						{session.items.map((item) => (
							<ConversationItem key={item.id} item={item} results={results} isBusy={isBusy} />
						))}
						{[...session.partials].map(([itemId, text]) => (
							<MarkdownText key={itemId} text={text} className="text-sm" />
						))}
					</LazyView>
					{isBusy ? (
						<span className="flex items-center gap-2 text-xs text-base-content/60">
							<span className="loading loading-dots loading-xs" role="status" aria-label="Working" />
							{state?.phase === "starting" ? "Starting the agent" : "Working"}
						</span>
					) : null}
				</div>
			</div>
			{composer}
		</div>
	);
}
