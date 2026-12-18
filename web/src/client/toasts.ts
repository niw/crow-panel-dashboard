import { useSyncExternalStore } from "react";

// Messages about what an action did, such as that it saved or failed, which float in a corner of the window for a
// while. What stays true, such as a list that did not load, shows where it applies instead.

export type ToastKind = "success" | "error";

export interface Toast {
	id: number;
	kind: ToastKind;
	message: string;
}

// How long a toast stays. An error stays until it is closed, since it may need reading.
const SUCCESS_LIFETIME_MS = 4_000;
const MAX_TOASTS = 5;

let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function publish(next: readonly Toast[]): void {
	toasts = next;
	for (const listener of listeners) listener();
}

export function closeToast(id: number): void {
	clearTimeout(timers.get(id));
	timers.delete(id);
	publish(toasts.filter((toast) => toast.id !== id));
}

// Shows a toast. The same message already shown is shown once, from now on.
export function showToast(kind: ToastKind, message: string): void {
	const same = toasts.find((toast) => toast.kind === kind && toast.message === message);
	if (same !== undefined) closeToast(same.id);
	const toast: Toast = { id: nextId++, kind, message };
	const kept = toasts.slice(-(MAX_TOASTS - 1));
	for (const dropped of toasts.slice(0, toasts.length - kept.length)) closeToast(dropped.id);
	publish([...toasts, toast]);
	if (kind === "success")
		timers.set(
			toast.id,
			setTimeout(() => closeToast(toast.id), SUCCESS_LIFETIME_MS),
		);
}

// Shows what went wrong with an action, for the components that take an `onError`.
export function showError(message: string): void {
	showToast("error", message);
}

// useSyncExternalStore subscribes again whenever it gets another function, so this one is made once.
function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function readToasts(): readonly Toast[] {
	return toasts;
}

export function useToasts(): readonly Toast[] {
	return useSyncExternalStore(subscribe, readToasts);
}
