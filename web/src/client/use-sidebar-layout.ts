import { useCallback } from "react";
import { clamp } from "./components/Splitter.tsx";
import { localStorageKey } from "./local-storage.ts";
import { useStoredState } from "./use-stored-state.ts";

declare module "./local-storage.ts" {
	interface LocalStorageKeys {
		"layout:sidebar": true;
	}
}

const LAYOUT_KEY = localStorageKey("layout:sidebar");
export const SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 420;

interface SidebarLayout {
	width: number;
	isCollapsed: boolean;
}

export function clampSidebarWidth(width: number): number {
	return Math.round(clamp(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH));
}

function parseLayout(stored: unknown): SidebarLayout {
	const layout = (typeof stored === "object" && stored !== null ? stored : {}) as Partial<SidebarLayout>;
	return {
		width: typeof layout.width === "number" ? clampSidebarWidth(layout.width) : SIDEBAR_DEFAULT_WIDTH,
		isCollapsed: layout.isCollapsed === true,
	};
}

// The desktop sidebar's width and whether it is collapsed, remembered in this browser.
export function useSidebarLayout() {
	const [layout, setLayout] = useStoredState(LAYOUT_KEY, parseLayout);

	return {
		...layout,
		setWidth: useCallback(
			(width: number) => setLayout((current) => ({ ...current, width: clampSidebarWidth(width) })),
			[setLayout],
		),
		toggleCollapsed: useCallback(
			() => setLayout((current) => ({ ...current, isCollapsed: !current.isCollapsed })),
			[setLayout],
		),
	};
}
