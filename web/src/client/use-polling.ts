import { useEffect, useEffectEvent } from "react";

// Calls `refresh` every `intervalMs` while the page is visible, and as soon as it becomes visible again, such as to
// keep a time that the page shows current. The hooks of api.ts read their data again by themselves.
export function usePolling(refresh: () => unknown, intervalMs: number): void {
	const run = useEffectEvent(refresh);
	useEffect(() => {
		const runWhenVisible = () => {
			if (document.visibilityState === "visible") run();
		};
		const timer = setInterval(runWhenVisible, intervalMs);
		document.addEventListener("visibilitychange", runWhenVisible);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", runWhenVisible);
		};
	}, [intervalMs]);
}
