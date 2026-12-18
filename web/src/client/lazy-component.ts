import { type ComponentType, type LazyExoticComponent, lazy } from "react";

// Why a view's code could not load, which the error boundary tells apart from a bug in the view.
export class CodeLoadError extends Error {
	constructor(cause: unknown) {
		super("The app's code could not load", { cause });
		this.name = "CodeLoadError";
	}
}

// NOTE: sessionStorage, so that the reload is remembered only in this tab. The key follows the format of
// src/client/local-storage.ts.
const RELOADED_AT_KEY = "code:reloaded-at";
// NOTE: A reload that comes back to a failing load within this time does not reload again, so that a load that
// keeps failing shows its error rather than reloading forever.
const RELOAD_RETRY_WINDOW_MS = 30_000;

// Reloads the page once to fetch the code again, and tells whether it did.
function reloadOnce(): boolean {
	if (!navigator.onLine) return false;
	try {
		const reloadedAt = Number(sessionStorage.getItem(RELOADED_AT_KEY));
		if (Date.now() - reloadedAt < RELOAD_RETRY_WINDOW_MS) return false;
		sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
	} catch {
		return false;
	}
	location.reload();
	return true;
}

// A component whose code loads when it is first shown.
//
// NOTE: A deploy removes the code that a page loaded before it would load next, so the load fails, and reloading
// the page gets the current code.
export function lazyComponent<Props>(
	load: () => Promise<ComponentType<Props>>,
): LazyExoticComponent<ComponentType<Props>> {
	return lazy(async () => {
		try {
			return { default: await load() };
		} catch (cause) {
			if (reloadOnce()) return new Promise<never>(() => {});
			throw new CodeLoadError(cause);
		}
	});
}
