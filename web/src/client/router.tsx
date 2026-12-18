import {
	Children,
	createContext,
	isValidElement,
	type MouseEvent,
	type ReactNode,
	use,
	useLayoutEffect,
	useMemo,
	useSyncExternalStore,
} from "react";
import { matchPath, pagePath, type RouteParameters } from "./route-matching.ts";

// What a page remembers about how it was reached, kept in the browser's history rather than in the URL, so
// that a URL stays a permalink.
export interface PageState {
	// The list, with its query, that an item was opened from.
	backPath?: string;
}

// NOTE: sessionStorage rather than localStorage, since an entry lasts only as long as the tab's history. The key
// follows the format of src/client/local-storage.ts.
const ENTRY_MEMORIES_KEY = "history:entry-memories";
const MAX_ENTRY_MEMORIES = 100;
// Marks an item of a page, such as a device of a list, with an ID that the page gives it, so that going back to the
// page brings the same items back into view even when others came or left above them meanwhile.
const SCROLL_ANCHOR_ATTRIBUTE = "data-scroll-anchor";
// The part of the shown page that scrolls, which PageContent marks.
const PAGE_CONTENT_SELECTOR = "[data-page-content]";
// NOTE: What loads after a page shows what it had, such as an alert above a list, would push the items out of
// place, so they are kept in place for this long after they come back, unless the person scrolls first.
const SETTLING_MS = 3_000;
const INTERACTION_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

// An item that was in view when its history entry was left, with how far below the top of the window it was.
interface ScrollAnchor {
	id: string;
	top: number;
}

// What the app remembers of a history entry to show it again as it was left, such as after going back to it.
interface EntryMemory {
	scrollTop?: number;
	// The items that were in view, top first.
	anchors?: ScrollAnchor[];
}

// NOTE: Each history entry carries a key of its own in its state, under which the app remembers it. Where an entry
// was left is kept here rather than in the state, since the history has moved on by the time `popstate` tells of it.
const entryMemories = readEntryMemories();

// NOTE: crypto.randomUUID() is only in secure contexts, but the web app is also opened at its address on the LAN
// over HTTP, such as to try it from another computer.
function newEntryKey(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// NOTE: The browser restores the scroll position before a page has loaded what it shows, so the app does it.
window.history.scrollRestoration = "manual";
if (currentEntryKey() === "") {
	window.history.replaceState({ ...stateObject(), entryKey: newEntryKey() }, "");
}
// The entry that the page shows.
let shownEntryKey = currentEntryKey();
// The entry whose place is waiting for its page to load. Leaving it meanwhile keeps what it had, since the page is
// shorter until then.
let restoringEntryKey: string | null = shownEntryKey;
// Grows each time an entry is shown.
let visit = 0;
// Stops keeping the items of a restored entry in place.
let stopSettling = () => {};
// Stops waiting for the shown entry's page to load before restoring its place.
let stopWaiting = () => {};

// NOTE: The browser's location lives outside React, so components read it as an external store. Each hook reads
// one part of it, so that a component renders again only when that part changes. Every reader shares one set of
// listeners, which `navigate` and the window's one `popstate` listener call.
const locationListeners = new Set<() => void>();

function notifyLocationListeners(): void {
	for (const listener of locationListeners) listener();
}

window.addEventListener("popstate", () => {
	leaveShownEntry();
	shownEntryKey = currentEntryKey();
	restoringEntryKey = shownEntryKey;
	waitToRestore();
	visit += 1;
	notifyLocationListeners();
});
window.addEventListener("pagehide", () => {
	leaveShownEntry();
	writeEntryMemories();
});

function stateObject(): object {
	const state: unknown = window.history.state;
	return typeof state === "object" && state !== null ? state : {};
}

function currentEntryKey(): string {
	const key: unknown = Reflect.get(stateObject(), "entryKey");
	return typeof key === "string" ? key : "";
}

// Waits for the shown entry's page to load to restore its place. The person may scroll or act first, which gives up
// the place, so that what they did stays.
function waitToRestore(): void {
	stopWaiting();
	const giveUp = () => {
		if (restoringEntryKey === shownEntryKey) restoringEntryKey = null;
		stopWaiting();
	};
	for (const type of INTERACTION_EVENTS) window.addEventListener(type, giveUp, { capture: true, passive: true });
	stopWaiting = () => {
		stopWaiting = () => {};
		for (const type of INTERACTION_EVENTS) window.removeEventListener(type, giveUp, { capture: true });
	};
}
waitToRestore();

// Remembers where the shown entry is left. The page still shows it, even once `popstate` has moved the history on.
function leaveShownEntry(): void {
	stopSettling();
	if (shownEntryKey === restoringEntryKey) return;
	// NOTE: Remembering an entry anew makes it the latest, which the storage keeps the longest.
	entryMemories.delete(shownEntryKey);
	const content = pageContent();
	if (content === null) return;
	entryMemories.set(shownEntryKey, { scrollTop: content.scrollTop, anchors: anchorsInView(content) });
}

function pageContent(): HTMLElement | null {
	return document.querySelector<HTMLElement>(PAGE_CONTENT_SELECTOR);
}

function anchorsInView(content: HTMLElement): ScrollAnchor[] {
	const view = content.getBoundingClientRect();
	return [...content.querySelectorAll(`[${SCROLL_ANCHOR_ATTRIBUTE}]`)].flatMap((element) => {
		const { top, bottom } = element.getBoundingClientRect();
		const id = element.getAttribute(SCROLL_ANCHOR_ATTRIBUTE) ?? "";
		return bottom > view.top && top < view.bottom ? [{ id, top }] : [];
	});
}

// The first of the remembered items still on the page that kept its place beside the next one, so that an item that
// moved alone, such as an item that went to the top of its list, does not take the others with it. Without such a
// pair, the first item still on the page.
function anchorToRestore(anchors: ScrollAnchor[]): { element: Element; top: number } | null {
	const found = anchors.flatMap((anchor) => {
		const element = document.querySelector(`[${SCROLL_ANCHOR_ATTRIBUTE}="${CSS.escape(anchor.id)}"]`);
		if (element === null) return [];
		return [{ element, top: anchor.top, shift: element.getBoundingClientRect().top - anchor.top }];
	});
	const kept = found.find((anchor, index) => {
		const next = found[index + 1];
		return next !== undefined && Math.abs(next.shift - anchor.shift) < 1;
	});
	return kept ?? found[0] ?? null;
}

// Scrolls to where the entry was left, by the items that were in view or else by its position, and keeps it there
// while the page settles. An entry that was never left goes to the top.
function restore(memory: EntryMemory | undefined): void {
	stopSettling();
	const content = pageContent();
	if (content === null) return;
	const anchor = anchorToRestore(memory?.anchors ?? []);
	const scrollToPlace = () => {
		if (anchor === null) content.scrollTo(0, memory?.scrollTop ?? 0);
		else if (anchor.element.isConnected) content.scrollBy(0, anchor.element.getBoundingClientRect().top - anchor.top);
	};
	scrollToPlace();
	if (memory === undefined) return;
	// NOTE: The content keeps its own size, so what grows as the page loads is what it holds.
	const observer = new ResizeObserver(scrollToPlace);
	for (const child of content.children) observer.observe(child);
	const timer = setTimeout(() => stopSettling(), SETTLING_MS);
	const stop = () => stopSettling();
	for (const type of INTERACTION_EVENTS) window.addEventListener(type, stop, { capture: true, passive: true });
	stopSettling = () => {
		stopSettling = () => {};
		observer.disconnect();
		clearTimeout(timer);
		for (const type of INTERACTION_EVENTS) window.removeEventListener(type, stop, { capture: true });
	};
}

// NOTE: The memories outlive a reload of the page through the session's storage, as the history does.
function readEntryMemories(): Map<string, EntryMemory> {
	try {
		const stored: unknown = JSON.parse(sessionStorage.getItem(ENTRY_MEMORIES_KEY) ?? "[]");
		return new Map(Array.isArray(stored) ? (stored as [string, EntryMemory][]) : []);
	} catch {
		return new Map();
	}
}

function writeEntryMemories(): void {
	try {
		sessionStorage.setItem(ENTRY_MEMORIES_KEY, JSON.stringify([...entryMemories].slice(-MAX_ENTRY_MEMORIES)));
	} catch {
		// NOTE: Storage can be unavailable, such as in a private window. A reload then starts at the top.
	}
}

// Moves to another URL within the app. Replacing keeps the current page state unless another is given.
// Another path starts at the top, since its page is created afresh, while a change of the query alone keeps the
// scroll position.
export function navigate(to: string, options: { replace?: boolean; state?: PageState } = {}): void {
	leaveShownEntry();
	if (options.replace === true) {
		const entryKey = currentEntryKey();
		window.history.replaceState({ ...(options.state ?? pageStateOf(window.history.state)), entryKey }, "", to);
	} else {
		window.history.pushState({ ...options.state, entryKey: newEntryKey() }, "", to);
	}
	shownEntryKey = currentEntryKey();
	restoringEntryKey = null;
	stopWaiting();
	visit += 1;
	notifyLocationListeners();
}

// Scrolls the shown page's content to the top, such as for another page of a list, which keeps the path.
export function scrollPageContentToTop(): void {
	pageContent()?.scrollTo(0, 0);
}

// Counts each time a history entry is shown, going back to one included, so that a page can tell this showing of
// its entry from the last.
export function useHistoryVisit(): number {
	return useSyncExternalStore(subscribeToNavigation, () => visit);
}

// Scrolls back to where the history entry was left, once the page shows what it had then. A page calls it with
// whether its content has loaded, and marks each item that it lists with `data-scroll-anchor`.
export function useScrollRestoration(isReady: boolean): void {
	const entryKey = useSyncExternalStore(subscribeToNavigation, currentEntryKey);
	useLayoutEffect(() => {
		if (!isReady || restoringEntryKey !== entryKey) return;
		restoringEntryKey = null;
		stopWaiting();
		restore(entryMemories.get(entryKey));
	}, [isReady, entryKey]);
}

// Calls back whenever the app moves to another URL, the query alone included, until the returned function is called.
export function subscribeToNavigation(onChange: () => void): () => void {
	locationListeners.add(onChange);
	return () => {
		locationListeners.delete(onChange);
	};
}

export function usePathname(): string {
	return useSyncExternalStore(subscribeToNavigation, () => window.location.pathname);
}

// The query, with its leading "?", or an empty string.
export function useSearch(): string {
	return useSyncExternalStore(subscribeToNavigation, () => window.location.search);
}

export function useSearchParams(): URLSearchParams {
	const search = useSearch();
	return useMemo(() => new URLSearchParams(search), [search]);
}

export function usePageState(): PageState {
	const state: unknown = useSyncExternalStore(subscribeToNavigation, () => window.history.state);
	return useMemo(() => pageStateOf(state), [state]);
}

// Only paths within the app are trusted, since the history can hold anything.
function pageStateOf(state: unknown): PageState {
	if (typeof state !== "object" || state === null) return {};
	const backPath: unknown = Reflect.get(state, "backPath");
	return typeof backPath === "string" && backPath.startsWith("/") && !backPath.startsWith("//") ? { backPath } : {};
}

// A click that the app handles itself, as opposed to one that opens the link in another tab or window.
export function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function Link({
	to,
	state,
	className,
	title,
	isCurrent = false,
	children,
}: {
	to: string;
	state?: PageState;
	className?: string;
	title?: string;
	// Whether the link leads to the page that is shown, which assistive technology then announces.
	isCurrent?: boolean;
	children: ReactNode;
}) {
	const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		// NOTE: A link to the page already shown takes its entry's place, so that Back does not stay on it.
		navigate(to, { state, replace: to === `${window.location.pathname}${window.location.search}` });
	};
	return (
		<a
			href={to}
			className={className}
			title={title}
			aria-current={isCurrent ? "page" : undefined}
			onClick={handleClick}
		>
			{children}
		</a>
	);
}

// A link to the page that this one was opened from. It goes back in the history when the page was opened from
// there, so that the page comes back as it was left, such as at the same place of a list.
export function BackLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
	const { backPath } = usePageState();
	const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		if (backPath === to) window.history.back();
		else navigate(to);
	};
	return (
		<a href={to} className={className} onClick={handleClick}>
			{children}
		</a>
	);
}

// Takes the place of the current URL with another, such as for a path that is only an alias.
export function Redirect({ to }: { to: string }) {
	useLayoutEffect(() => navigate(to, { replace: true }), [to]);
	return null;
}

const ParametersContext = createContext<RouteParameters>({});

// One page of the app. Without a path, it matches every path, so it serves as the last one.
export function Route(_: { path?: string; children: ReactNode }): ReactNode {
	throw new Error("A Route renders only inside Routes");
}

// Shows the first route whose path matches. Each path is a page of its own, so the page is created afresh when
// the path changes, such as for another device, while a change of the query alone keeps it. The rest of a path that
// a pattern's "/*" matches keeps the page too.
export function Routes({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	for (const child of Children.toArray(children)) {
		if (!isValidElement<{ path?: string; children: ReactNode }>(child) || child.type !== Route) continue;
		const { path } = child.props;
		const parameters = path === undefined ? {} : matchPath(path, pathname);
		if (parameters === null) continue;
		return (
			<ParametersContext key={path === undefined ? pathname : pagePath(path, pathname)} value={parameters}>
				{child.props.children}
			</ParametersContext>
		);
	}
	return null;
}

// The parameters that the matched route's path names, such as `deviceId` for "/devices/:deviceId", and
// "*" for the rest of a path that a pattern's "/*" matches.
export function useParams(): RouteParameters {
	return use(ParametersContext);
}
