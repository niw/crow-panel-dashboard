// The Durable Object of a widget's agent, which keeps the conversation in its SQLite and the pages' WebSockets with
// hibernation.

import { DurableObject } from "cloudflare:workers";
import { AGENT_KINDS, type ChatItem } from "../../../shared/agent-server-protocol.ts";
import { AgentConversation, type AgentStore, type SocketRole } from "../agent-conversation.ts";
import { type AgentDirectory, agentName } from "../platform.ts";

// The header that tells an agent which widget it is for.
const WIDGET_ID_HEADER = "x-widget-id";
// NOTE: A value of the object's storage is at most 2 MB, so the transcript is kept in parts.
const TRANSCRIPT_PART_LENGTH = 1024 * 1024;

function durableStore(storage: DurableObjectStorage): AgentStore {
	storage.sql.exec(
		"CREATE TABLE IF NOT EXISTS items (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, json TEXT NOT NULL)",
	);
	storage.sql.exec("CREATE TABLE IF NOT EXISTS transcript_parts (part INTEGER PRIMARY KEY, data TEXT NOT NULL)");
	return {
		items: () =>
			storage.sql
				.exec<{ json: string }>("SELECT json FROM items ORDER BY sequence")
				.toArray()
				.map((row) => JSON.parse(row.json) as ChatItem),
		putItem: (item) => {
			storage.sql.exec(
				"INSERT INTO items (id, json) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json",
				item.id,
				JSON.stringify(item),
			);
		},
		transcript: () => {
			const parts = storage.sql.exec<{ data: string }>("SELECT data FROM transcript_parts ORDER BY part").toArray();
			return parts.length === 0 ? null : parts.map((row) => row.data).join("");
		},
		saveTranscript: (text) => {
			storage.transactionSync(() => {
				storage.sql.exec("DELETE FROM transcript_parts");
				for (let part = 0; part * TRANSCRIPT_PART_LENGTH < text.length; part += 1) {
					const data = text.slice(part * TRANSCRIPT_PART_LENGTH, (part + 1) * TRANSCRIPT_PART_LENGTH);
					storage.sql.exec("INSERT INTO transcript_parts (part, data) VALUES (?, ?)", part, data);
				}
			});
		},
		clearConversation: () => {
			storage.sql.exec("DELETE FROM items");
			storage.sql.exec("DELETE FROM transcript_parts");
		},
		get: (key) => storage.kv.get(key),
		put: (key, value) => storage.kv.put(key, value),
		deleteAll: () => storage.deleteAll(),
	};
}

export class WidgetAgent extends DurableObject<Env> {
	readonly #conversation: AgentConversation<WebSocket>;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.#conversation = new AgentConversation<WebSocket>(
			durableStore(ctx.storage),
			{
				all: () => ctx.getWebSockets(),
				// NOTE: The role is the socket's attachment, which survives the object's hibernation.
				role: (socket) => (socket.deserializeAttachment() as SocketRole | null) ?? { isRunner: false, isReady: false },
				setRole: (socket, role) => socket.serializeAttachment(role),
				send: (socket, text) => socket.send(text),
				close: (socket, code, reason) => socket.close(code, reason),
			},
			env.DB,
		);
		void ctx.blockConcurrencyWhile(async () => this.#conversation.recover());
	}

	override async fetch(request: Request): Promise<Response> {
		const widgetId = request.headers.get(WIDGET_ID_HEADER);
		if (widgetId !== null) this.#conversation.setWidgetId(widgetId);
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return Response.json({ error: "Expected a WebSocket" }, { status: 426 });
		}
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1]);
		this.#conversation.connected(pair[1]);
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
		await this.#conversation.message(socket, typeof data === "string" ? data : new Uint8Array(data));
	}

	override async webSocketClose(socket: WebSocket, code: number): Promise<void> {
		socket.close(code);
		this.#conversation.closed(socket);
	}

	override async webSocketError(socket: WebSocket): Promise<void> {
		this.#conversation.closed(socket);
	}

	async forget(): Promise<void> {
		await this.#conversation.forget();
	}
}

export function durableAgents(namespace: DurableObjectNamespace<WidgetAgent>): AgentDirectory {
	return {
		async connect(request, widgetId, kind) {
			const forwarded = new Request("http://agent/ws", request);
			forwarded.headers.set(WIDGET_ID_HEADER, widgetId);
			return await namespace.getByName(agentName(widgetId, kind)).fetch(forwarded);
		},
		async forget(widgetId) {
			await Promise.all(AGENT_KINDS.map((kind) => namespace.getByName(agentName(widgetId, kind)).forget()));
		},
	};
}
