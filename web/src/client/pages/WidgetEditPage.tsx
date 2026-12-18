import type { LucideIcon } from "lucide-react";
import BookOpen from "lucide-react/icons/book-open";
import Code from "lucide-react/icons/code";
import ImageIcon from "lucide-react/icons/image";
import MessagesSquare from "lucide-react/icons/messages-square";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Save from "lucide-react/icons/save";
import { type CSSProperties, useEffect, useRef, useState, useTransition } from "react";
import { type AgentKind, isAgentKind } from "../../../shared/agent-server-protocol.ts";
import { MAX_SCRIPT_LENGTH, type Widget } from "../../../shared/api.ts";
import type { WidgetDefinition } from "../../../shared/widget-definition.ts";
import { useRunningAgent } from "../agent-activity.ts";
import { useSignedInAgents } from "../agent-sign-in.ts";
import { errorMessage, updateWidget, useWidget } from "../api.ts";
import { AgentConversation } from "../components/AgentConversation.tsx";
import { PageError, PageLoading } from "../components/PageHeader.tsx";
import { PanelBar } from "../components/PanelBar.tsx";
import { ScriptReference } from "../components/ScriptReference.tsx";
import { clamp, Splitter } from "../components/Splitter.tsx";
import { WidgetHeader } from "../components/WidgetHeader.tsx";
import { WidgetImages } from "../components/WidgetImages.tsx";
import { WidgetPreview } from "../components/WidgetPreview.tsx";
import { localStorageKey } from "../local-storage.ts";
import { readDefinitionWithLua } from "../lua-renderer.ts";
import { Link, useParams } from "../router.tsx";
import { showError, showToast } from "../toasts.ts";
import {
	DEFAULT_MAIN_FRACTION,
	DEFAULT_REFERENCE_WIDTH,
	type EditLayout,
	type EditTab,
	MAX_MAIN_FRACTION,
	MAX_REFERENCE_WIDTH,
	MIN_MAIN_FRACTION,
	MIN_REFERENCE_WIDTH,
	useEditLayout,
} from "../use-edit-layout.ts";
import { useStoredState } from "../use-stored-state.ts";

const DEFINITION_DELAY_MS = 300;

// The definition that the script declares, read a moment after typing stops.
function useScriptDefinition(script: string, initial: WidgetDefinition) {
	const [result, setResult] = useState<{ definition: WidgetDefinition; errors: string[] }>({
		definition: initial,
		errors: [],
	});
	useEffect(() => {
		let isCancelled = false;
		const timer = setTimeout(async () => {
			const read = await readDefinitionWithLua(script);
			if (!isCancelled) {
				setResult(read);
			}
		}, DEFINITION_DELAY_MS);
		return () => {
			isCancelled = true;
			clearTimeout(timer);
		};
	}, [script]);
	return result;
}

// The script that the editor shows, which follows the saved one, such as after the agent changes it, unless the
// editor has changes of its own.
function useEditedScript(widget: Widget) {
	const [script, setScript] = useState(widget.script);
	const [savedScript, setSavedScript] = useState(widget.script);
	if (widget.script !== savedScript) {
		setSavedScript(widget.script);
		if (script === savedScript) {
			setScript(widget.script);
		}
	}
	return [script, setScript] as const;
}

// The buttons that revert and save the script, which sit in the bar of the script's tab.
function ScriptActions({
	widget,
	script,
	onChange,
}: {
	widget: Widget;
	script: string;
	onChange: (script: string) => void;
}) {
	const [isPending, startTransition] = useTransition();
	const isDirty = script !== widget.script;

	const save = () =>
		startTransition(async () => {
			try {
				// NOTE: The definition is read again, since the one being shown may be of an older script.
				const read = await readDefinitionWithLua(script);
				const saved = await updateWidget(widget.id, { script, definition: read.definition });
				onChange(saved.script);
				if (read.errors.length === 0) {
					showToast("success", "Saved. Press Menu on a device to show it now.");
				} else {
					showError("Saved, but the definition has errors.");
				}
			} catch (error) {
				showError(errorMessage(error));
			}
		});

	return (
		<>
			<button
				type="button"
				className="btn btn-ghost btn-xs"
				disabled={!isDirty || isPending}
				onClick={() => onChange(widget.script)}
			>
				<RotateCcw className="size-3.5" />
				Revert
			</button>
			<button type="button" className="btn btn-primary btn-xs" disabled={!isDirty || isPending} onClick={save}>
				<Save className="size-3.5" />
				Save
			</button>
		</>
	);
}

function ScriptEditor({
	widget,
	script,
	onChange,
	errors,
}: {
	widget: Widget;
	script: string;
	onChange: (script: string) => void;
	errors: string[];
}) {
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-1.5">
			<PanelBar>
				<ScriptActions widget={widget} script={script} onChange={onChange} />
			</PanelBar>
			<div className="flex min-h-0 flex-1 flex-col gap-2">
				<textarea
					className="textarea min-h-64 w-full flex-1 resize-none font-mono text-sm"
					spellCheck={false}
					maxLength={MAX_SCRIPT_LENGTH}
					value={script}
					onChange={(event) => onChange(event.target.value)}
					aria-label="Lua script"
				/>
				{errors.length === 0 ? null : (
					<div role="alert" className="alert alert-warning alert-soft flex-none">
						<ul className="font-mono text-xs whitespace-pre-wrap">
							{errors.map((message) => (
								<li key={message}>{message}</li>
							))}
						</ul>
					</div>
				)}
			</div>
		</div>
	);
}

declare module "../local-storage.ts" {
	interface LocalStorageKeys {
		// The agent that writes each widget as the user edits it, by the widget's ID.
		"widget:agent": true;
	}
}

function parseAgentKind(stored: unknown): AgentKind {
	return isAgentKind(stored) ? stored : "claude";
}

// Leads to Settings, where the user signs an agent in, when none is.
function AgentSignInGuide() {
	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
			<p className="max-w-md text-sm text-base-content/70">
				Sign in an agent to write the widget with it: Claude Code with your Claude account, or Codex with your ChatGPT
				account.
			</p>
			<Link to="/settings/agent" className="btn btn-primary btn-sm">
				Sign in in Settings
			</Link>
		</div>
	);
}

// The conversation of the widget with the agent that the user chose for it last, in this browser, among the ones signed
// in, or the first of those when that one is not.
function WidgetAgent({ widget, hasUnsavedChanges }: { widget: Widget; hasUnsavedChanges: boolean }) {
	const running = useRunningAgent();
	const signedIn = useSignedInAgents();
	const [chosen, setKind] = useStoredState(localStorageKey("widget:agent", widget.id), parseAgentKind);
	const [draft, setDraft] = useState("");
	if (signedIn === undefined) return null;
	const kind = running?.widgetId === widget.id ? running.kind : signedIn.includes(chosen) ? chosen : signedIn[0];
	if (kind === undefined) return <AgentSignInGuide />;
	return (
		<AgentConversation
			key={kind}
			widget={widget}
			kinds={signedIn}
			kind={kind}
			onChooseKind={setKind}
			draft={draft}
			onChangeDraft={setDraft}
			hasUnsavedChanges={hasUnsavedChanges}
		/>
	);
}

const TABS: { tab: EditTab; label: string; icon: LucideIcon; title: string }[] = [
	{ tab: "agent", label: "Agent", icon: MessagesSquare, title: "Write the widget with the agent" },
	{ tab: "script", label: "Script", icon: Code, title: "The widget's Lua script" },
	{ tab: "images", label: "Images", icon: ImageIcon, title: "The widget's own images, such as its icons" },
];

// The columns of a widget's Edit page: the agent or the script, the preview of the script that the editor has, and
// the reference when it is open, with splitters between them on wide screens, and one under the other on narrow ones.
function Workspace({ widget, layout }: { widget: Widget; layout: EditLayout }) {
	const [script, setScript] = useEditedScript(widget);
	const { definition, errors } = useScriptDefinition(script, widget.definition);
	const columnsRef = useRef<HTMLDivElement>(null);
	const draggedMainFraction = useRef<number | null>(null);
	const draggedReferenceWidth = useRef<number | null>(null);
	const { tab } = layout;

	return (
		<div
			ref={columnsRef}
			className="flex min-h-0 flex-1 flex-col scroll-panel lg:flex-row lg:overflow-hidden"
			style={
				{
					"--main-width": `${layout.mainFraction * 100}%`,
					"--reference-width": `${layout.referenceWidth}px`,
				} as CSSProperties
			}
		>
			<section className="flex h-[70vh] flex-none flex-col bg-base-100 lg:h-auto lg:w-(--main-width)">
				<div role="tablist" className="tabs tabs-border tabs-sm flex shrink-0 border-b border-base-300 px-1">
					{TABS.map(({ tab: id, label, icon: Icon, title }) => (
						<button
							key={id}
							type="button"
							role="tab"
							aria-selected={tab === id}
							title={title}
							className={`tab gap-1 ${tab === id ? "tab-active" : ""}`}
							onClick={() => layout.chooseTab(id)}
						>
							<Icon className="size-3.5" />
							{label}
						</button>
					))}
				</div>
				{/* NOTE: The tabs stay mounted, so that switching keeps the draft message, the scroll, and the edits. */}
				<div className={`min-h-0 flex-1 flex-col p-3 ${tab === "agent" ? "flex" : "hidden"}`}>
					<WidgetAgent key={widget.id} widget={widget} hasUnsavedChanges={script !== widget.script} />
				</div>
				<div className={`min-h-0 flex-1 flex-col px-3 pt-1.5 pb-3 ${tab === "script" ? "flex" : "hidden"}`}>
					<ScriptEditor widget={widget} script={script} onChange={setScript} errors={errors} />
				</div>
				<div className={`min-h-0 flex-1 flex-col px-3 pt-1.5 pb-3 ${tab === "images" ? "flex" : "hidden"}`}>
					<WidgetImages widget={widget} />
				</div>
			</section>
			<Splitter
				orientation="vertical"
				className="hidden lg:block"
				title="Drag to resize, double-click to reset"
				onDrag={(position) => {
					const columns = columnsRef.current;
					const bounds = columns?.getBoundingClientRect();
					if (columns === null || bounds === undefined || bounds.width === 0) {
						return;
					}
					draggedMainFraction.current = clamp(
						(position - bounds.left) / bounds.width,
						MIN_MAIN_FRACTION,
						MAX_MAIN_FRACTION,
					);
					columns.style.setProperty("--main-width", `${draggedMainFraction.current * 100}%`);
				}}
				onDragEnd={() => {
					if (draggedMainFraction.current !== null) {
						layout.setMainFraction(draggedMainFraction.current);
					}
					draggedMainFraction.current = null;
				}}
				onDoubleClick={() => layout.setMainFraction(DEFAULT_MAIN_FRACTION)}
			/>
			<section className="flex min-w-0 flex-1 flex-col gap-3 scroll-panel bg-base-100 p-3">
				<h2 className="text-sm font-semibold text-base-content/70">Preview</h2>
				<WidgetPreview script={script} definition={definition} images={widget.images} />
			</section>
			{layout.isReferenceOpen ? (
				<>
					<Splitter
						orientation="vertical"
						className="hidden lg:block"
						title="Drag to resize, double-click to reset"
						onDrag={(position) => {
							const columns = columnsRef.current;
							const bounds = columns?.getBoundingClientRect();
							if (columns === null || bounds === undefined) {
								return;
							}
							draggedReferenceWidth.current = clamp(bounds.right - position, MIN_REFERENCE_WIDTH, MAX_REFERENCE_WIDTH);
							columns.style.setProperty("--reference-width", `${draggedReferenceWidth.current}px`);
						}}
						onDragEnd={() => {
							if (draggedReferenceWidth.current !== null) {
								layout.setReferenceWidth(draggedReferenceWidth.current);
							}
							draggedReferenceWidth.current = null;
						}}
						onDoubleClick={() => layout.setReferenceWidth(DEFAULT_REFERENCE_WIDTH)}
					/>
					<section className="flex h-[70vh] flex-none flex-col gap-3 bg-base-100 p-3 lg:h-auto lg:w-(--reference-width)">
						<h2 className="text-sm font-semibold text-base-content/70">Reference</h2>
						<ScriptReference />
					</section>
				</>
			) : null}
		</div>
	);
}

// Where a widget is written: with the agent, or by hand in its script, with its preview.
export function WidgetEditPage() {
	const { widgetId = "" } = useParams();
	const { data: widget, error } = useWidget(widgetId);
	const layout = useEditLayout();

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<WidgetHeader widget={widget} back={`/widgets/${widgetId}`}>
				<button
					type="button"
					className={layout.isReferenceOpen ? "btn btn-sm btn-active" : "btn btn-ghost btn-sm"}
					aria-pressed={layout.isReferenceOpen}
					onClick={layout.toggleReference}
				>
					<BookOpen className="size-4" />
					<span className="hidden sm:inline">Reference</span>
				</button>
			</WidgetHeader>
			{error !== undefined ? (
				<PageError>This widget does not exist.</PageError>
			) : widget === undefined ? (
				<PageLoading message="Loading the widget" />
			) : (
				<Workspace widget={widget} layout={layout} />
			)}
		</div>
	);
}
