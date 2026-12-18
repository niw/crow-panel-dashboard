import Settings from "lucide-react/icons/settings";
import { type ReactNode, useEffect, useRef } from "react";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { AgentSection } from "../components/settings/AgentSection.tsx";
import { ThemeSection } from "../components/settings/GeneralSection.tsx";
import { isPlainClick, Link, navigate, Redirect, useParams, useSearchParams } from "../router.tsx";

// One of a settings item's tabs, which the URL's `view` names.
interface SettingsView {
	path: string;
	label: string;
	render: () => ReactNode;
}

// An item of the settings' side menu: a page of its own under /settings, with tabs when it holds several things.
interface SettingsItem {
	path: string;
	label: string;
	// What the item's tabs share, above them.
	intro?: ReactNode;
	views: SettingsView[];
}

interface SettingsGroup {
	label: string;
	items: SettingsItem[];
}

// NOTE: Each item is a page of its own under /settings and each tab a `view` of its query, so that a link and Back
// reach them.
const GROUPS: SettingsGroup[] = [
	{
		label: "This browser",
		items: [
			{
				path: "general",
				label: "General",
				intro: "These settings apply to this browser only.",
				views: [{ path: "theme", label: "Theme", render: () => <ThemeSection /> }],
			},
			{
				path: "agent",
				label: "Agent",
				views: [{ path: "sign-in", label: "Sign-in", render: () => <AgentSection /> }],
			},
		],
	},
];

// The app's settings, with a side menu of their items beside the one that is open, which lines up in a row above it
// on a narrow screen.
export function SettingsPage() {
	const { tab: itemPath } = useParams();
	const viewPath = useSearchParams().get("view");
	const navigationRef = useRef<HTMLElement>(null);
	// NOTE: On a narrow screen, the open item may be scrolled out of sight in the row.
	useEffect(() => {
		navigationRef.current
			?.querySelector('[aria-current="page"]')
			?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, []);
	const item = GROUPS.flatMap((group) => group.items).find((candidate) => candidate.path === itemPath);
	if (item === undefined) return <Redirect to="/settings/general" />;
	const view = item.views.find((candidate) => candidate.path === viewPath) ?? item.views[0];

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={Settings} title="Settings" />
			<div className="flex min-h-0 flex-1 flex-col md:flex-row">
				{/* NOTE: On a narrow screen, the tabs line up in a row that scrolls sideways. */}
				<nav
					ref={navigationRef}
					aria-label="Settings"
					className="shrink-0 overflow-x-auto border-b border-base-300 bg-base-100 md:w-52 md:scroll-panel md:border-r md:border-b-0"
				>
					<ul className="menu menu-horizontal menu-sm w-max flex-nowrap items-center md:menu-vertical md:w-full md:items-stretch">
						{GROUPS.map((group) => (
							<SettingsGroupItems key={group.label} group={group} current={item} />
						))}
					</ul>
				</nav>
				<PageContent>
					<div className="mx-auto flex max-w-2xl flex-col gap-4 p-4 text-sm">
						{item.intro !== undefined && <p className="text-base-content/70">{item.intro}</p>}
						{item.views.length > 1 && <SettingsViewTabs item={item} current={view} />}
						<div key={`${item.path}/${view?.path}`} className="flex flex-col gap-8">
							{view?.render()}
						</div>
					</div>
				</PageContent>
			</div>
		</div>
	);
}

function SettingsGroupItems({ group, current }: { group: SettingsGroup; current: SettingsItem }) {
	return (
		<>
			<li className="menu-title text-xs">{group.label}</li>
			{group.items.map((candidate) => (
				<li key={candidate.path}>
					<Link
						to={`/settings/${candidate.path}`}
						className={`whitespace-nowrap ${candidate === current ? "menu-active" : ""}`}
						isCurrent={candidate === current}
					>
						{candidate.label}
					</Link>
				</li>
			))}
		</>
	);
}

// The tabs of a settings item, on daisyUI's tabs, which scroll sideways on a narrow screen. Each is a link to its
// view, so that it opens in another tab too.
function SettingsViewTabs({ item, current }: { item: SettingsItem; current: SettingsView | undefined }) {
	return (
		<div
			role="tablist"
			aria-label={item.label}
			className="tabs tabs-border flex-nowrap overflow-x-auto border-b border-base-300"
		>
			{item.views.map((candidate) => {
				const to = `/settings/${item.path}?view=${candidate.path}`;
				return (
					<a
						key={candidate.path}
						href={to}
						role="tab"
						aria-selected={candidate === current}
						className={`tab whitespace-nowrap ${candidate === current ? "tab-active" : ""}`}
						onClick={(event) => {
							if (!isPlainClick(event)) return;
							event.preventDefault();
							navigate(to);
						}}
					>
						{candidate.label}
					</a>
				);
			})}
		</div>
	);
}
