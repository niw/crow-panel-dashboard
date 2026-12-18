import type { LucideIcon } from "lucide-react";
import ChevronLeft from "lucide-react/icons/chevron-left";
import Menu from "lucide-react/icons/menu";
import type { MouseEvent, ReactNode } from "react";
import { isPlainClick, navigate } from "../router.tsx";

// The checkbox that opens the sidebar's drawer on narrow screens.
export const DRAWER_ID = "app-drawer";

// The bar at the top of a page, which stays still above the page's content.
export function PageHeaderBar({ children }: { children: ReactNode }) {
	return (
		<header className="navbar min-h-12 shrink-0 gap-2 border-b border-base-300 bg-base-100 px-3 py-0 lg:min-h-16">
			{children}
		</header>
	);
}

// The button that opens the sidebar on narrow screens, at the start of a page's header.
export function SidebarButton() {
	return (
		<label htmlFor={DRAWER_ID} className="btn btn-square btn-ghost btn-sm lg:hidden" aria-label="Open the sidebar">
			<Menu className="size-4" />
		</label>
	);
}

// NOTE: The router keeps a key in each history entry's state, and takes the place of the entry's key only when it
// pushes an entry. An entry other than the one that the app was opened on was pushed by the app, so the entry
// before it is a page of the app too.
const OPENING_ENTRY_KEY: unknown = Reflect.get(Object(window.history.state), "entryKey");

function isOpenedWithinApp(): boolean {
	return Reflect.get(Object(window.history.state), "entryKey") !== OPENING_ENTRY_KEY;
}

// A link back to the page that this one was opened from, or to `to`, the page above it, when the app was opened on
// this page, such as from a URL.
export function BackButton({ to }: { to: string }) {
	const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		if (isOpenedWithinApp()) window.history.back();
		else navigate(to);
	};
	return (
		<a
			href={to}
			className="btn btn-ghost btn-sm gap-1 px-2 text-base-content/70"
			aria-label="Back"
			title="Back"
			onClick={handleClick}
		>
			<ChevronLeft className="size-4" />
			<span className="hidden sm:inline">Back</span>
		</a>
	);
}

// The top of a page in the sidebar's frame: the button that opens the sidebar on narrow screens, a link back to the
// page above this one, the page's icon and title, and its actions after them.
export function PageHeader({
	icon: Icon,
	back,
	label,
	title,
	children,
}: {
	icon?: LucideIcon;
	// The page that this one belongs to, such as the list of its item, which the back link goes to when the app was
	// opened on this page.
	back?: string;
	// What comes before the title and stays whole while the title is cut short, such as an item's kind.
	label?: ReactNode;
	title: ReactNode;
	children?: ReactNode;
}) {
	return (
		<PageHeaderBar>
			<SidebarButton />
			{back === undefined ? null : <BackButton to={back} />}
			{Icon !== undefined && <Icon className="size-4 shrink-0" />}
			{label}
			<h1 className="min-w-0 flex-1 truncate font-semibold">{title}</h1>
			{children}
		</PageHeaderBar>
	);
}

// A page whose content is still loading, under its header.
export function PageLoading({ message }: { message: string }) {
	return (
		<div className="flex flex-1 items-center justify-center gap-2 text-sm text-base-content/70">
			<span className="loading loading-spinner loading-sm" />
			{message}
		</div>
	);
}

// A page whose content could not load, such as one of an item that does not exist, under its header.
export function PageError({ children }: { children: ReactNode }) {
	return (
		<div className="p-4">
			<div role="alert" className="alert alert-error alert-soft">
				<span>{children}</span>
			</div>
		</div>
	);
}

// The part of a page below its header, which scrolls by itself. The router keeps its scroll position in the history.
export function PageContent({ children }: { children: ReactNode }) {
	return (
		<div data-page-content className="min-h-0 min-w-0 flex-1 scroll-panel">
			{children}
		</div>
	);
}
