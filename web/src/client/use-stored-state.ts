import { type SetStateAction, useEffect, useState } from "react";
import { type LocalStorageKey, readLocalStorageJson, writeLocalStorageJson } from "./local-storage.ts";

// A value remembered in this browser as JSON: read once, when the component mounts, through `parse`, which turns
// whatever is stored, or nothing, into a valid value, and written once the value that it is set to shows. The setter
// is React's own, so it takes the next value or a function of the current one.
// NOTE: The key stays the same while the component is mounted. A component that needs another key mounts afresh.
export function useStoredState<Value>(
	key: LocalStorageKey,
	parse: (stored: unknown) => Value,
): [Value, (next: SetStateAction<Value>) => void] {
	const [value, setValue] = useState(() => parse(readLocalStorageJson(key)));
	// NOTE: Writing after the commit stores only what the page shows, not a value of a render that React dropped.
	useEffect(() => writeLocalStorageJson(key, value), [key, value]);
	return [value, setValue];
}
