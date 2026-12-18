import { useCallback } from "react";
import { clamp } from "./components/Splitter.tsx";
import { localStorageKey } from "./local-storage.ts";
import { navigate, usePathname, useSearchParams } from "./router.tsx";
import { useStoredState } from "./use-stored-state.ts";

declare module "./local-storage.ts" {
	interface LocalStorageKeys {
		"layout:edit": true;
	}
}

const LAYOUT_KEY = localStorageKey("layout:edit");

export const MIN_MAIN_FRACTION = 0.25;
export const MAX_MAIN_FRACTION = 0.75;
export const DEFAULT_MAIN_FRACTION = 0.5;
export const MIN_REFERENCE_WIDTH = 240;
export const MAX_REFERENCE_WIDTH = 560;
export const DEFAULT_REFERENCE_WIDTH = 320;

export type EditTab = "agent" | "script" | "images";

// How the user arranges every widget's Edit page, which this browser remembers.
interface StoredEditLayout {
	// The tab of the main column that was used last.
	tab: EditTab;
	// The share of the width that the main column takes beside the preview, on wide screens.
	mainFraction: number;
	// Whether the reference column is open, and its width in pixels.
	isReferenceOpen: boolean;
	referenceWidth: number;
}

function parseLayout(stored: unknown): StoredEditLayout {
	const layout = (typeof stored === "object" && stored !== null ? stored : {}) as Partial<StoredEditLayout>;
	return {
		tab: layout.tab === "script" || layout.tab === "images" ? layout.tab : "agent",
		mainFraction:
			typeof layout.mainFraction === "number"
				? clamp(layout.mainFraction, MIN_MAIN_FRACTION, MAX_MAIN_FRACTION)
				: DEFAULT_MAIN_FRACTION,
		isReferenceOpen: layout.isReferenceOpen === true,
		referenceWidth:
			typeof layout.referenceWidth === "number"
				? clamp(layout.referenceWidth, MIN_REFERENCE_WIDTH, MAX_REFERENCE_WIDTH)
				: DEFAULT_REFERENCE_WIDTH,
	};
}

export type EditLayout = ReturnType<typeof useEditLayout>;

// The arrangement of a widget's Edit page and how to change it. The page keeps one, which its header and its
// columns share.
export function useEditLayout() {
	const [layout, setLayout] = useStoredState(LAYOUT_KEY, parseLayout);
	const pathname = usePathname();
	const showAgent = useSearchParams().get("tab") === "agent";
	return {
		...layout,
		tab: showAgent ? ("agent" as const) : layout.tab,
		chooseTab: useCallback(
			(tab: EditTab) => {
				setLayout((current) => ({ ...current, tab }));
				if (showAgent) navigate(pathname, { replace: true });
			},
			[setLayout, pathname, showAgent],
		),
		setMainFraction: useCallback(
			(fraction: number) => setLayout((current) => ({ ...current, mainFraction: fraction })),
			[setLayout],
		),
		toggleReference: useCallback(
			() => setLayout((current) => ({ ...current, isReferenceOpen: !current.isReferenceOpen })),
			[setLayout],
		),
		setReferenceWidth: useCallback(
			(width: number) => setLayout((current) => ({ ...current, referenceWidth: width })),
			[setLayout],
		),
	};
}
