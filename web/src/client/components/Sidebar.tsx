import type { LucideIcon } from "lucide-react";
import Bot from "lucide-react/icons/bot";
import Cpu from "lucide-react/icons/cpu";
import Image from "lucide-react/icons/image";
import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import PanelLeftClose from "lucide-react/icons/panel-left-close";
import PanelLeftOpen from "lucide-react/icons/panel-left-open";
import Puzzle from "lucide-react/icons/puzzle";
import Settings from "lucide-react/icons/settings";
import { type CSSProperties, useRef, useState } from "react";
import { agentEditPath, type RunningAgent, useRunningAgent } from "../agent-activity.ts";
import { AGENTS } from "../agents.ts";
import { useWidget } from "../api.ts";
import { Link, usePathname } from "../router.tsx";
import { clampSidebarWidth, SIDEBAR_DEFAULT_WIDTH, useSidebarLayout } from "../use-sidebar-layout.ts";
import { CreateWidgetButton } from "./CreateWidgetButton.tsx";
import { Splitter } from "./Splitter.tsx";

interface NavigationItem {
	path: string;
	label: string;
	icon: LucideIcon;
}

const MAIN_ITEMS: NavigationItem[] = [
	{ path: "/devices", label: "Devices", icon: MonitorSmartphone },
	{ path: "/widgets", label: "Widgets", icon: Puzzle },
	{ path: "/images", label: "Images", icon: Image },
	{ path: "/firmware", label: "Firmware", icon: Cpu },
];

// NOTE: The icons keep their place from the left edge while the width animates, so the padding of the header, the
// Create widget button, and the menu items puts them at the center of exactly this width.
const COLLAPSED_WIDTH = 64;

// An item is highlighted on its own page and on the pages below it, such as a device's page under Devices.
function isWithin(pathname: string, path: string): boolean {
	return pathname === path || pathname.startsWith(`${path}/`);
}

// The sidebar: the button that creates a widget, the places of the app, and the settings. On wide screens it can be
// resized and collapsed to a column of icons, and on narrow ones it is a drawer behind a menu button.
export function Sidebar() {
	const pathname = usePathname();
	const running = useRunningAgent();
	const layout = useSidebarLayout();
	const { isCollapsed } = layout;
	const [isResizing, setIsResizing] = useState(false);
	const sidebarRef = useRef<HTMLElement>(null);
	const draggedWidth = useRef<number | null>(null);
	// NOTE: Parts that only the expanded sidebar shows are hidden on wide screens while it is collapsed.
	const expandedOnly = isCollapsed ? "lg:hidden" : "";

	return (
		<div className="flex h-full">
			<aside
				ref={sidebarRef}
				style={{ "--sidebar-width": `${isCollapsed ? COLLAPSED_WIDTH : layout.width}px` } as CSSProperties}
				className={`flex h-full w-72 flex-col overflow-x-hidden border-base-300 bg-base-100 lg:w-(--sidebar-width) ${
					isCollapsed ? "lg:border-r" : ""
				} ${
					// NOTE: The drawer animates the width of its side by itself, which would make the width trail the pointer.
					isResizing ? "transition-none" : "transition-[width] duration-150"
				}`}
			>
				<div className="flex h-16 shrink-0 items-center gap-2 px-4">
					<button
						type="button"
						className="btn btn-square btn-ghost btn-sm hidden lg:inline-flex"
						aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
						title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
						onClick={layout.toggleCollapsed}
					>
						{isCollapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
					</button>
					<span className={`min-w-0 flex-1 truncate font-semibold ${expandedOnly}`}>CrowPanel</span>
				</div>
				<nav aria-label="Main" className="flex min-h-0 flex-1 flex-col scroll-panel overflow-x-hidden">
					<div className="p-2">
						<CreateWidgetButton expandedOnly={expandedOnly} />
					</div>
					<ul className="menu w-full gap-1 p-2">
						{MAIN_ITEMS.map((item) => (
							<li key={item.path}>
								<SidebarLink
									to={item.path}
									icon={item.icon}
									label={item.label}
									title={item.label}
									active={isWithin(pathname, item.path)}
									expandedOnly={expandedOnly}
								/>
							</li>
						))}
					</ul>
				</nav>
				<ul className="menu w-full shrink-0 gap-1 border-t border-base-300 p-2">
					{running && (
						<li>
							<RunningAgentLink agent={running} expandedOnly={expandedOnly} />
						</li>
					)}
					<li>
						<SidebarLink
							to="/settings"
							icon={Settings}
							label="Settings"
							title="Settings"
							active={isWithin(pathname, "/settings")}
							expandedOnly={expandedOnly}
						/>
					</li>
				</ul>
			</aside>
			{!isCollapsed && (
				<Splitter
					orientation="vertical"
					className="hidden lg:block"
					title="Drag to resize, double-click to reset the width"
					onDragStart={() => setIsResizing(true)}
					onDrag={(position) => {
						const sidebar = sidebarRef.current;
						if (sidebar === null) return;
						draggedWidth.current = clampSidebarWidth(position - sidebar.getBoundingClientRect().left);
						sidebar.style.setProperty("--sidebar-width", `${draggedWidth.current}px`);
					}}
					onDragEnd={() => {
						if (draggedWidth.current !== null) layout.setWidth(draggedWidth.current);
						draggedWidth.current = null;
						setIsResizing(false);
					}}
					onDoubleClick={() => layout.setWidth(SIDEBAR_DEFAULT_WIDTH)}
				/>
			)}
		</div>
	);
}

function RunningAgentLink({ agent, expandedOnly }: { agent: RunningAgent; expandedOnly: string }) {
	const { data: widget } = useWidget(agent.widgetId);
	const name = AGENTS[agent.kind].name;
	const title = `View ${name} working on ${widget?.name ?? "a widget"}`;
	return (
		<Link to={agentEditPath(agent.widgetId)} title={title} className="bg-primary/10 px-4 text-primary">
			<span className="relative shrink-0" aria-hidden="true">
				<Bot className="size-4" />
				<span className="absolute -top-1 -right-1 size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
			</span>
			<span className="sr-only">{title}</span>
			<span className={`min-w-0 ${expandedOnly}`} aria-hidden="true">
				<span className="block truncate font-medium">{name}</span>
				{widget && <span className="block truncate text-xs text-base-content/70">{widget.name}</span>}
			</span>
		</Link>
	);
}

// A place in the sidebar: its icon, which stays while the sidebar is collapsed, and its label.
function SidebarLink({
	to,
	icon: Icon,
	label,
	title,
	active,
	expandedOnly,
}: {
	to: string;
	icon: LucideIcon;
	label: string;
	title: string;
	active: boolean;
	// The class that hides parts on wide screens while the sidebar is collapsed.
	expandedOnly: string;
}) {
	return (
		<Link to={to} className={`px-4 ${active ? "menu-active" : ""}`} title={title} isCurrent={active}>
			<span className="relative shrink-0">
				<Icon className="size-4" />
			</span>
			<span className={`min-w-0 flex-1 truncate text-left ${expandedOnly}`}>{label}</span>
		</Link>
	);
}
