import { useState } from "react";
import { localStorageKey, readLocalStorage, removeLocalStorage, writeLocalStorage } from "./local-storage.ts";

declare module "./local-storage.ts" {
	interface LocalStorageKeys {
		"settings:theme": true;
	}
}

// NOTE: index.html reads the same key before the first paint.
const THEME_KEY = localStorageKey("settings:theme");

// The themes that index.css builds, with the color-scheme each declares: daisyUI's own, in the order of its list,
// whose light and dark System switches between.
const THEME_SCHEMES = {
	light: "light",
	dark: "dark",
	cupcake: "light",
	bumblebee: "light",
	emerald: "light",
	corporate: "light",
	synthwave: "dark",
	retro: "light",
	cyberpunk: "light",
	valentine: "light",
	halloween: "dark",
	garden: "light",
	forest: "dark",
	aqua: "dark",
	lofi: "light",
	pastel: "light",
	fantasy: "light",
	wireframe: "light",
	black: "dark",
	luxury: "dark",
	dracula: "dark",
	cmyk: "light",
	autumn: "light",
	business: "dark",
	acid: "light",
	lemonade: "light",
	night: "dark",
	coffee: "dark",
	winter: "light",
	dim: "dark",
	nord: "light",
	sunset: "dark",
	caramellatte: "light",
	abyss: "dark",
	silk: "light",
} as const satisfies Record<string, "light" | "dark">;

export type ThemeName = keyof typeof THEME_SCHEMES;

export const THEME_NAMES = Object.keys(THEME_SCHEMES) as ThemeName[];

export type ThemePreference = ThemeName | "system";

function isThemeName(value: string): value is ThemeName {
	return Object.hasOwn(THEME_SCHEMES, value);
}

function readPreference(): ThemePreference {
	const stored = readLocalStorage(THEME_KEY);
	return stored !== undefined && isThemeName(stored) ? stored : "system";
}

function applyPreference(preference: ThemePreference): void {
	// NOTE: Without data-theme, daisyUI follows prefers-color-scheme.
	if (preference === "system") {
		document.documentElement.removeAttribute("data-theme");
		removeLocalStorage(THEME_KEY);
	} else {
		document.documentElement.setAttribute("data-theme", preference);
		writeLocalStorage(THEME_KEY, preference);
	}
}

// Applies the stored preference when the app starts, or the system's when the stored one is not a theme.
export function applyStoredThemePreference(): void {
	applyPreference(readPreference());
}

// The color theme, remembered in this browser.
export function useThemePreference() {
	const [preference, setPreference] = useState(readPreference);
	return {
		preference,
		setPreference: (next: ThemePreference) => {
			applyPreference(next);
			setPreference(next);
		},
	};
}
