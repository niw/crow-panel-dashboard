// The server on Node.js: one SQLite file for everything, the agent's Linux image as a file that agent/linux/build.sh
// made, the firmware's images as files, and the agents in this process.

import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { Platform, ServerSocket, ServerSocketHandlers, TcpConnection } from "../platform.ts";
import { sqliteAgents } from "./agents.ts";
import { fileFirmware } from "./file-firmware.ts";
import { fileLinuxImages } from "./file-linux-images.ts";
import { SqliteDatabase } from "./sqlite.ts";

export interface NodePlatformOptions {
	// The SQLite file, or ":memory:".
	databasePath: string;
	// The agent's Linux image that agent/linux/build.sh made, which may not exist yet.
	linuxImagePath: string;
	// The directory of the firmware's images, which is made when a release is published.
	firmwareDirectory: string;
	widgetDataProxy: Platform["widgetDataProxy"];
}

function connectTcp(hostname: string, port: number): TcpConnection {
	const socket = connect({ host: hostname, port });
	const opened = new Promise<void>((resolve, reject) => {
		socket.once("connect", () => resolve());
		socket.once("error", reject);
	});
	// NOTE: A failure before the connection opens rejects `opened`, which the relay handles.
	opened.catch(() => undefined);
	const { readable, writable } = Duplex.toWeb(socket);
	return {
		readable: readable as ReadableStream<Uint8Array>,
		writable: writable as WritableStream<Uint8Array>,
		opened,
		close: async () => {
			socket.destroy();
		},
	};
}

// Answers a request with the API.
export type ApiFetch = (request: Request) => Promise<Response>;

// The WebSockets that the API accepts, which the HTTP server's upgrades open once the API answered them.
class NodeWebSockets {
	readonly #server = new WebSocketServer({ noServer: true });
	readonly #accepted = new WeakMap<Request, (socket: ServerSocket) => ServerSocketHandlers>();

	accept(request: Request, open: (socket: ServerSocket) => ServerSocketHandlers): Response {
		this.#accepted.set(request, open);
		// NOTE: A Response cannot have the status 101. The upgrade handler answers the request instead.
		return new Response(null, { status: 200 });
	}

	// Answers the upgrade with the API, and opens the WebSocket when the API accepted one.
	async upgrade(api: ApiFetch, incoming: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
		socket.on("error", () => socket.destroy());
		const headers = new Headers();
		for (const [name, value] of Object.entries(incoming.headers)) {
			if (typeof value === "string") headers.set(name, value);
		}
		const request = new Request(new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`), {
			headers,
		});
		let response: Response;
		try {
			response = await api(request);
		} catch {
			response = new Response(null, { status: 500 });
		}
		const open = this.#accepted.get(request);
		if (open === undefined) {
			socket.end(
				`HTTP/1.1 ${response.status} ${response.statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
			);
			return;
		}
		this.#server.handleUpgrade(incoming, socket, head, (webSocket) => {
			const handlers = open({
				send: (data) => webSocket.send(data),
				close: (code, reason) => webSocket.close(code, reason),
			});
			webSocket.on("message", (data, isBinary) => {
				const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
				handlers.message(isBinary ? new Uint8Array(buffer) : buffer.toString("utf8"));
			});
			webSocket.on("close", () => handlers.close());
			webSocket.on("error", () => handlers.close());
		});
	}
}

export interface NodePlatform extends Platform {
	database: SqliteDatabase;
	// Answers an HTTP server's upgrade with the API, and opens the WebSocket when the API accepted one.
	upgrade(api: ApiFetch, incoming: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
}

export function nodePlatform(options: NodePlatformOptions): NodePlatform {
	const database = new SqliteDatabase(options.databasePath);
	database.migrate();
	const webSockets = new NodeWebSockets();
	const acceptWebSocket: Platform["acceptWebSocket"] = (request, open) => webSockets.accept(request, open);
	const platform: NodePlatform = {
		database,
		linuxImages: fileLinuxImages(options.linuxImagePath),
		firmware: fileFirmware(options.firmwareDirectory),
		connectTcp,
		acceptWebSocket,
		agents: sqliteAgents(database, acceptWebSocket),
		widgetDataProxy: options.widgetDataProxy,
		upgrade: (api, incoming, socket, head) => webSockets.upgrade(api, incoming, socket, head),
	};
	return platform;
}
