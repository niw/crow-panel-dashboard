// The API tests in the Workers runtime, with D1, R2, and Durable Objects.

import { env } from "cloudflare:workers";
import { app } from "../../src/server/app.ts";
import { cloudflarePlatform } from "../../src/server/cloudflare/index.ts";
import { type Harness, linuxImageVersion, type TestSocket } from "./harness.ts";

// NOTE: Small parts make the tests read across them.
const PART_SIZE = 4;

const platform = cloudflarePlatform(env);

export const harness: Harness = {
	platform,
	async installLinuxImage(bytes) {
		const version = await linuxImageVersion(bytes);
		const parts = Math.ceil(bytes.length / PART_SIZE);
		for (let part = 0; part < parts; part += 1) {
			await env.AGENT_LINUX.put(`linux/${version}/${part}`, bytes.slice(part * PART_SIZE, (part + 1) * PART_SIZE));
		}
		const manifest = JSON.stringify({ version, size: bytes.length, partSize: PART_SIZE, parts });
		await env.AGENT_LINUX.put(`linux/${version}/manifest.json`, manifest);
		await env.AGENT_LINUX.put("linux/current.json", manifest);
		return version;
	},
	async openWebSocket(path) {
		const response = await app.request(
			path,
			{ headers: { Upgrade: "websocket", Origin: "http://localhost" } },
			platform,
		);
		const webSocket = response.webSocket;
		if (response.status !== 101 || webSocket === null) return { status: response.status };
		const messages: Uint8Array[] = [];
		webSocket.binaryType = "arraybuffer";
		webSocket.addEventListener("message", (event) => {
			if (event.data instanceof ArrayBuffer) messages.push(new Uint8Array(event.data));
		});
		webSocket.accept();
		const socket: TestSocket = {
			messages,
			send: (bytes) => webSocket.send(bytes),
			close: () => webSocket.close(),
		};
		return { status: 101, socket };
	},
};
