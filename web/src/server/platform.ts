import type { AgentKind } from "../../shared/agent-server-protocol.ts";

// What the server needs from where it runs: Cloudflare Workers, or Node.js with SQLite on one computer.
// src/server/cloudflare/ and src/server/node/ each make a Platform, and the rest of the server uses only these.

// A statement of SQLite, as D1 has it, which the Node.js server gives the same shape.
export interface SqlStatement {
	bind(...values: unknown[]): SqlStatement;
	first<Row = Record<string, unknown>>(): Promise<Row | null>;
	all<Row = Record<string, unknown>>(): Promise<{ results: Row[] }>;
	run(): Promise<{ meta: { changes: number } }>;
}

export interface SqlDatabase {
	prepare(query: string): SqlStatement;
	// Runs the statements in one transaction.
	batch(statements: SqlStatement[]): Promise<{ results: unknown[]; meta: { changes: number } }[]>;
}

// A version of the agent's Linux image, which unkernel in the browser reads with Range requests.
export interface LinuxImage {
	// The first 16 hexadecimal digits of the image's SHA-256.
	version: string;
	size: number;
}

export interface LinuxImageStore {
	// The version that new pages boot, or null when there is none.
	current(): Promise<LinuxImage | null>;
	// The version, with a reader of the bytes from `start` to `end` of it, both included.
	find(version: string): Promise<(LinuxImage & { read(start: number, end: number): ReadableStream }) | null>;
}

// The images of the firmware releases, by release and by name.
export interface FirmwareStore {
	put(releaseId: string, name: string, bytes: Uint8Array): Promise<void>;
	// The image with a reader of its bytes, or null when there is none.
	get(releaseId: string, name: string): Promise<{ size: number; body: ReadableStream } | null>;
	// Removes the images of the release, which are the ones named.
	delete(releaseId: string, names: readonly string[]): Promise<void>;
}

// A TCP connection, with the shape of the sockets of Cloudflare Workers.
export interface TcpConnection {
	readable: ReadableStream<Uint8Array>;
	writable: WritableStream<Uint8Array>;
	// Settles when the connection opens or fails.
	opened: Promise<unknown>;
	close(): Promise<void>;
}

// The server's end of a WebSocket.
export interface ServerSocket {
	send(data: string | Uint8Array<ArrayBuffer>): void;
	close(code?: number, reason?: string): void;
}

// What the server does with what comes from a WebSocket.
export interface ServerSocketHandlers {
	message(data: string | Uint8Array): void;
	// The socket closed or failed.
	close(): void;
}

// The agents of the widgets, one for each widget and kind of agent, which keep their conversations.
export interface AgentDirectory {
	// Answers a page's WebSocket upgrade with the conversation of the widget with the agent.
	connect(request: Request, widgetId: string, kind: AgentKind): Promise<Response>;
	// Closes the pages of the widget's agents and removes everything that they keep.
	forget(widgetId: string): Promise<void>;
}

// The name of the conversation of the widget with the agent.
export function agentName(widgetId: string, kind: AgentKind): string {
	return `${widgetId}:${kind}`;
}

export interface Platform {
	database: SqlDatabase;
	linuxImages: LinuxImageStore;
	firmware: FirmwareStore;
	connectTcp(hostname: string, port: number): TcpConnection;
	// Answers a WebSocket upgrade, and calls `open` with the server's end of it.
	acceptWebSocket(request: Request, open: (socket: ServerSocket) => ServerSocketHandlers): Response;
	agents: AgentDirectory;
	// The origins that the widget data proxy may fetch, or any HTTP or HTTPS origin.
	widgetDataProxy: { origins: readonly string[]; allowAnyOrigin: boolean };
}

export type ServerEnv = { Bindings: Platform };
