// The agent's sign-in, which the page keeps in the browser and gives back to later runs.

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MAX_CREDENTIALS_LENGTH = 64 * 1024;

export async function readCredentials(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

// Saves the credentials when they are a JSON object, and tells whether it did.
export async function writeCredentials(path: string, text: string): Promise<boolean> {
	if (text.length > MAX_CREDENTIALS_LENGTH) {
		return false;
	}
	try {
		const value: unknown = JSON.parse(text);
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return false;
		}
	} catch {
		return false;
	}
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	await writeFile(path, text, { mode: 0o600 });
	await chmod(path, 0o600);
	return true;
}
