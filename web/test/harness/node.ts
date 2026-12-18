// The API tests on Node.js, with an in-memory SQLite and a server on a free port for the WebSockets.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { nodePlatform } from "../../src/server/node/platform.ts";
import { serveSite } from "../../src/server/node/server.ts";
import { type Harness, linuxImageVersion, type TestSocket } from "./harness.ts";

const temporaryDirectory = mkdtempSync(join(tmpdir(), "crow-panel-test-"));
const linuxImagePath = join(temporaryDirectory, "linux.erofs");

const platform = nodePlatform({
	databasePath: ":memory:",
	linuxImagePath,
	firmwareDirectory: join(temporaryDirectory, "firmware"),
	widgetDataProxy: { origins: [], allowAnyOrigin: false },
});

let serving: Promise<string> | null = null;

// The origin of the server, which starts with the first WebSocket.
export function origin(): Promise<string> {
	serving ??= serveSite(platform, { hostname: "127.0.0.1", port: 0 }).then(({ server, port }) => {
		server.unref();
		return `http://127.0.0.1:${port}`;
	});
	return serving;
}

export const harness: Harness = {
	platform,
	async installLinuxImage(bytes) {
		writeFileSync(linuxImagePath, bytes);
		return await linuxImageVersion(bytes);
	},
	async openWebSocket(path) {
		const base = await origin();
		const webSocket = new WebSocket(new URL(path, base.replace(/^http/, "ws")).href, { origin: base });
		return await new Promise((resolve, reject) => {
			webSocket.once("unexpected-response", (_request, response) => {
				resolve({ status: response.statusCode ?? 0 });
				response.resume();
			});
			webSocket.once("error", reject);
			webSocket.once("open", () => {
				const messages: Uint8Array[] = [];
				webSocket.on("message", (data, isBinary) => {
					if (isBinary) messages.push(new Uint8Array(data as Buffer));
				});
				const socket: TestSocket = {
					messages,
					send: (bytes) => webSocket.send(bytes),
					close: () => webSocket.close(),
				};
				resolve({ status: 101, socket });
			});
		});
	},
};
