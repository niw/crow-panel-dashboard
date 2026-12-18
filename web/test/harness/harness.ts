// What the API tests need from the platform that they run on, which vitest.config.ts picks as #harness.

import type { Platform } from "../../src/server/platform.ts";

export interface TestSocket {
	// The binary messages that came, in order.
	readonly messages: Uint8Array[];
	send(bytes: Uint8Array): void;
	close(): void;
}

export interface Harness {
	platform: Platform;
	// Makes the bytes the agent's Linux image that new pages boot, and returns its version.
	installLinuxImage(bytes: Uint8Array): Promise<string>;
	// Opens a WebSocket to the API from a page of the web app, or returns the status that refused it.
	openWebSocket(path: string): Promise<{ status: number; socket?: TestSocket }>;
}

export async function linuxImageVersion(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice()));
	return Array.from(digest.slice(0, 8), (value) => value.toString(16).padStart(2, "0")).join("");
}
