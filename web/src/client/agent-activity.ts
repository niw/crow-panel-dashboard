import { useSyncExternalStore } from "react";
import { type AgentKind, isAgentKind } from "../../shared/agent-server-protocol.ts";
import { localStorageKey, readLocalStorageJson, removeLocalStorage, writeLocalStorageJson } from "./local-storage.ts";

export interface RunningAgent {
	widgetId: string;
	kind: AgentKind;
}

export function agentEditPath(widgetId: string): string {
	return `/widgets/${widgetId}/edit?tab=agent`;
}

declare module "./local-storage.ts" {
	interface LocalStorageKeys {
		"agent:running": true;
	}
}

const KEY = localStorageKey("agent:running");
// A crashed tab cannot remove its indicator. A background tab's timers may only run once a minute.
const ACTIVITY_LIFETIME_MS = 120_000;
const listeners = new Set<() => void>();
let local: RunningAgent | null = null;
let running: RunningAgent | null = null;
let reservation: ReturnType<typeof reserve> | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function storedAgent(): RunningAgent | null {
	clearTimeout(expiryTimer);
	const value = readLocalStorageJson(KEY) as Partial<RunningAgent & { expires: number }> | null;
	if (
		!value ||
		typeof value.widgetId !== "string" ||
		!/^[a-z0-9-]+$/.test(value.widgetId) ||
		!isAgentKind(value.kind) ||
		typeof value.expires !== "number" ||
		value.expires <= Date.now()
	)
		return null;
	expiryTimer = setTimeout(refresh, value.expires - Date.now());
	return { widgetId: value.widgetId, kind: value.kind };
}

function refresh(): void {
	const next = storedAgent() ?? local;
	if (running?.widgetId === next?.widgetId && running?.kind === next?.kind) return;
	running = next;
	for (const listener of listeners) listener();
}

// Only the tab running the Linux publishes the activity. Other tabs can follow the same conversation.
function reserve(agent: RunningAgent) {
	const acquired = Promise.withResolvers<boolean>();
	const finished = Promise.withResolvers<void>();
	let heartbeat: ReturnType<typeof setInterval> | undefined;
	let closed = false;
	const hold = async (available: boolean) => {
		if (!available || closed) {
			acquired.resolve(false);
			return;
		}
		const publish = () => writeLocalStorageJson(KEY, { ...agent, expires: Date.now() + ACTIVITY_LIFETIME_MS });
		publish();
		heartbeat = setInterval(publish, 30_000);
		acquired.resolve(true);
		refresh();
		await finished.promise;
	};
	if (navigator.locks) {
		void navigator.locks
			.request(KEY, { ifAvailable: true }, (lock) => hold(lock !== null))
			.catch(() => acquired.resolve(false));
	} else {
		// Web Locks are unavailable over plain HTTP on the LAN.
		void hold(storedAgent() === null);
	}
	return {
		agent,
		acquired: acquired.promise,
		release() {
			closed = true;
			if (heartbeat !== undefined) {
				clearInterval(heartbeat);
				removeLocalStorage(KEY);
			}
			finished.resolve();
		},
	};
}

export function setRunningAgent(agent: RunningAgent | null, isRunner: boolean): void {
	const owner = isRunner ? agent : null;
	if (local === agent && (reservation?.agent ?? null) === owner) return;
	local = agent;
	reservation?.release();
	reservation = owner === null ? null : reserve(owner);
	refresh();
}

export async function ownsAgent(agent: RunningAgent): Promise<boolean> {
	const current = reservation;
	return current?.agent === agent && (await current.acquired) && current === reservation;
}

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		if (event.key === KEY || event.key === null) refresh();
	});
	window.addEventListener("pagehide", () => setRunningAgent(null, false));
	window.addEventListener("pageshow", refresh);
	refresh();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function runningAgent(): RunningAgent | null {
	return running;
}

export function useRunningAgent(): RunningAgent | null {
	return useSyncExternalStore(subscribe, runningAgent);
}
