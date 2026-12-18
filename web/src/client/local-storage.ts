// The format of a localStorage key, and the only code that touches localStorage.
//
// A key is `<subsystem>:<name>`, optionally followed by parts naming one of many, such as a session's id.
//
// localStorage is missing outside a page, and reaching it throws in private mode or a sandboxed iframe, as a
// write does once the quota is spent. Every caller wants the same in each case: nothing was stored, or the write
// is lost.
//
// NOTE: A key is the only way back to what a user stored under it, and nothing migrates a stored value. Renaming
// one resets it for every user.

// Every key name in use, as `"<subsystem>:<name>": true`. Empty here: the code that keeps a value declares its
// key beside it, by augmenting this interface from `declare module "./local-storage.ts"`.
// biome-ignore lint/suspicious/noEmptyInterface: filled in by module augmentation.
export interface LocalStorageKeys {}

export type LocalStorageKeyName = Extract<keyof LocalStorageKeys, `${string}:${string}`>;

// A key built by `localStorageKey`, which is the only thing the accessors take.
export type LocalStorageKey = string & { readonly __brand: "LocalStorageKey" };

const PART = /^[a-z0-9-]+$/;
const NAME = /^[a-z0-9-]+:[a-z0-9-]+$/;

export function localStorageKey(name: LocalStorageKeyName, ...parts: readonly string[]): LocalStorageKey {
	if (!NAME.test(name)) throw new Error(`Not a local storage key name: "${name}"`);
	for (const part of parts) {
		if (!PART.test(part)) throw new Error(`Not a local storage key part: "${part}"`);
	}
	return [name, ...parts].join(":") as LocalStorageKey;
}

// The part of `Storage` used here, so this module needs no DOM types.
interface KeyValueStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

function localStorageOrUndefined(): KeyValueStorage | undefined {
	return (globalThis as { readonly localStorage?: KeyValueStorage }).localStorage;
}

export function readLocalStorage(key: LocalStorageKey): string | undefined {
	try {
		return localStorageOrUndefined()?.getItem(key) ?? undefined;
	} catch {
		return undefined;
	}
}

export function writeLocalStorage(key: LocalStorageKey, value: string): void {
	try {
		localStorageOrUndefined()?.setItem(key, value);
	} catch {
		// Lost. What was stored before stays.
	}
}

export function removeLocalStorage(key: LocalStorageKey): void {
	try {
		localStorageOrUndefined()?.removeItem(key);
	} catch {
		// Nothing to recover: the value was never readable either.
	}
}

// The parsed value, or `undefined` when nothing is stored or it is not JSON.
export function readLocalStorageJson(key: LocalStorageKey): unknown {
	const raw = readLocalStorage(key);
	if (raw === undefined) return undefined;
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return undefined;
	}
}

export function writeLocalStorageJson(key: LocalStorageKey, value: unknown): void {
	writeLocalStorage(key, JSON.stringify(value));
}
