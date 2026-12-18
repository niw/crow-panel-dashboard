// A Wisp relay, which opens the TCP connections of the agent's Linux in the browser, since a browser cannot open TCP
// connections itself. Wisp carries many streams over one WebSocket: the guest names a host and a port for each
// stream, and the relay connects to it with the platform's TCP connections.
// NOTE: This speaks Wisp v1, which the guest's client takes: the relay sends no INFO packet, and the first packet it
// sends is the CONTINUE of stream 0 with the size of every stream's buffer.

import type { Platform, ServerSocket, ServerSocketHandlers, TcpConnection } from "./platform.ts";

const PACKET_CONNECT = 0x01;
const PACKET_DATA = 0x02;
const PACKET_CONTINUE = 0x03;
const PACKET_CLOSE = 0x04;
const STREAM_TCP = 0x01;

const CLOSE_VOLUNTARY = 0x02;
const CLOSE_NETWORK_ERROR = 0x03;
const CLOSE_INVALID_INFO = 0x41;
const CLOSE_UNREACHABLE_HOST = 0x42;
const CLOSE_HOST_BLOCKED = 0x48;
const CLOSE_THROTTLED = 0x49;

const HEADER_LENGTH = 5;
// How many DATA packets the guest may send on a stream before the relay says that it wrote them.
const BUFFER_PACKETS = 128;
// NOTE: A WebSocket message of a Worker is at most 1 MiB, so long reads go in several packets.
const MAX_DATA_LENGTH = 64 * 1024;
const MAX_HOSTNAME_LENGTH = 253;

interface Stream {
	socket: TcpConnection;
	writer: WritableStreamDefaultWriter<Uint8Array>;
	// The writes to the socket, one after another.
	writes: Promise<void>;
	// The DATA packets that came and are not written yet, and those written since the last CONTINUE.
	pending: number;
	written: number;
}

function packet(type: number, streamId: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(HEADER_LENGTH + payload.length);
	const view = new DataView(bytes.buffer);
	view.setUint8(0, type);
	view.setUint32(1, streamId, true);
	bytes.set(payload, HEADER_LENGTH);
	return bytes;
}

function continuePacket(streamId: number, bufferRemaining: number): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(4);
	new DataView(payload.buffer).setUint32(0, bufferRemaining, true);
	return packet(PACKET_CONTINUE, streamId, payload);
}

// Whether the host is one that the relay must not reach: this machine, or a private network, by name or by address.
// NOTE: The sockets of Workers reach neither, but those of Node.js do, so the relay refuses them up front.
export function isBlockedHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
		return true;
	}
	const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
	if (ipv4 !== null) {
		const [a = 0, b = 0] = ipv4.slice(1, 3).map(Number);
		return (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 100 && b >= 64 && b < 128) ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b < 32) ||
			(a === 192 && b === 168) ||
			a >= 224
		);
	}
	if (host.includes(":")) {
		return (
			host === "::" || host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith("::ffff:")
		);
	}
	return false;
}

class WispRelay {
	readonly #webSocket: ServerSocket;
	readonly #connectTcp: Platform["connectTcp"];
	readonly #streams = new Map<number, Stream>();

	constructor(webSocket: ServerSocket, connectTcp: Platform["connectTcp"]) {
		this.#webSocket = webSocket;
		this.#connectTcp = connectTcp;
	}

	start(): ServerSocketHandlers {
		this.#send(continuePacket(0, BUFFER_PACKETS));
		return {
			message: (data) => {
				if (typeof data !== "string") this.#receive(data);
			},
			close: () => this.#closeAll(),
		};
	}

	#send(bytes: Uint8Array<ArrayBuffer>): void {
		try {
			this.#webSocket.send(bytes);
		} catch {
			// NOTE: A guest that went away closes the relay by itself.
		}
	}

	#receive(bytes: Uint8Array): void {
		if (bytes.length < HEADER_LENGTH) return;
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const type = view.getUint8(0);
		const streamId = view.getUint32(1, true);
		const payload = bytes.subarray(HEADER_LENGTH);
		switch (type) {
			case PACKET_CONNECT:
				this.#open(streamId, payload);
				return;
			case PACKET_DATA:
				this.#write(streamId, payload);
				return;
			case PACKET_CLOSE:
				this.#close(streamId);
				return;
		}
	}

	#open(streamId: number, payload: Uint8Array): void {
		if (this.#streams.has(streamId) || payload.length < 3) return;
		const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
		const streamType = view.getUint8(0);
		const port = view.getUint16(1, true);
		const hostname = new TextDecoder().decode(payload.subarray(3)).trim();
		if (streamType !== STREAM_TCP || port === 0 || hostname === "" || hostname.length > MAX_HOSTNAME_LENGTH) {
			this.#sendClose(streamId, CLOSE_INVALID_INFO);
			return;
		}
		if (isBlockedHost(hostname)) {
			this.#sendClose(streamId, CLOSE_HOST_BLOCKED);
			return;
		}
		let socket: TcpConnection;
		try {
			socket = this.#connectTcp(hostname, port);
		} catch {
			this.#sendClose(streamId, CLOSE_UNREACHABLE_HOST);
			return;
		}
		const stream: Stream = {
			socket,
			writer: socket.writable.getWriter(),
			writes: Promise.resolve(),
			pending: 0,
			written: 0,
		};
		this.#streams.set(streamId, stream);
		socket.opened.then(
			() => void this.#read(streamId, stream),
			() => this.#end(streamId, stream, CLOSE_UNREACHABLE_HOST),
		);
	}

	#write(streamId: number, data: Uint8Array): void {
		const stream = this.#streams.get(streamId);
		if (stream === undefined) return;
		if (stream.pending >= BUFFER_PACKETS) {
			// NOTE: The guest sent more than its buffer, which its CONTINUE packets allow.
			this.#end(streamId, stream, CLOSE_THROTTLED);
			return;
		}
		stream.pending += 1;
		const copy = data.slice();
		stream.writes = stream.writes
			.then(async () => {
				await stream.writer.write(copy);
				stream.pending -= 1;
				stream.written += 1;
				if (stream.written >= BUFFER_PACKETS / 2) {
					stream.written = 0;
					this.#send(continuePacket(streamId, BUFFER_PACKETS - stream.pending));
				}
			})
			.catch(() => this.#end(streamId, stream, CLOSE_NETWORK_ERROR));
	}

	async #read(streamId: number, stream: Stream): Promise<void> {
		const reader = stream.socket.readable.getReader();
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				for (let start = 0; start < value.length; start += MAX_DATA_LENGTH) {
					this.#send(packet(PACKET_DATA, streamId, value.subarray(start, start + MAX_DATA_LENGTH)));
				}
			}
			this.#end(streamId, stream, CLOSE_VOLUNTARY);
		} catch {
			this.#end(streamId, stream, CLOSE_NETWORK_ERROR);
		}
	}

	#sendClose(streamId: number, reason: number): void {
		this.#send(packet(PACKET_CLOSE, streamId, Uint8Array.of(reason)));
	}

	// Closes a stream that the relay ends, and tells the guest why.
	#end(streamId: number, stream: Stream, reason: number): void {
		if (this.#streams.get(streamId) !== stream) return;
		this.#streams.delete(streamId);
		void stream.socket.close().catch(() => undefined);
		this.#sendClose(streamId, reason);
	}

	// Closes a stream that the guest closed.
	#close(streamId: number): void {
		const stream = this.#streams.get(streamId);
		if (stream === undefined) return;
		this.#streams.delete(streamId);
		void stream.socket.close().catch(() => undefined);
	}

	#closeAll(): void {
		for (const stream of this.#streams.values()) void stream.socket.close().catch(() => undefined);
		this.#streams.clear();
	}
}

// Answers a WebSocket upgrade with a relay. Only the web app's own pages may open one, since a WebSocket carries the
// cookies of any page that opens it, such as those of Cloudflare Access.
export function openWispRelay(request: Request, platform: Platform): Response {
	if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
		return Response.json({ error: "Expected a WebSocket" }, { status: 426 });
	}
	const origin = URL.parse(request.headers.get("Origin") ?? "");
	if (origin === null || origin.host !== new URL(request.url).host) {
		return Response.json({ error: "Only the web app may open the relay" }, { status: 403 });
	}
	return platform.acceptWebSocket(request, (socket) => new WispRelay(socket, platform.connectTcp).start());
}
