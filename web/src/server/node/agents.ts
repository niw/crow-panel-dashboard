// The widgets' agents in this process, which keep their conversations in the server's SQLite file.

import { AGENT_KINDS, type AgentKind, type ChatItem } from "../../../shared/agent-server-protocol.ts";
import { AgentConversation, type AgentStore, type SocketRole } from "../agent-conversation.ts";
import { type AgentDirectory, agentName, type Platform, type ServerSocket } from "../platform.ts";
import type { SqliteDatabase } from "./sqlite.ts";

function createTables(database: SqliteDatabase): void {
	database.connection.exec(`
		CREATE TABLE IF NOT EXISTS agent_items (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			agent TEXT NOT NULL,
			id TEXT NOT NULL,
			json TEXT NOT NULL,
			UNIQUE (agent, id)
		);
		CREATE TABLE IF NOT EXISTS agent_transcripts (agent TEXT PRIMARY KEY, data TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS agent_values (
			agent TEXT NOT NULL,
			key TEXT NOT NULL,
			json TEXT NOT NULL,
			PRIMARY KEY (agent, key)
		);
	`);
}

function sqliteStore(database: SqliteDatabase, agent: string): AgentStore {
	const connection = database.connection;
	const clearConversation = () => {
		connection.prepare("DELETE FROM agent_items WHERE agent = ?").run(agent);
		connection.prepare("DELETE FROM agent_transcripts WHERE agent = ?").run(agent);
	};
	return {
		items: () =>
			(
				connection.prepare("SELECT json FROM agent_items WHERE agent = ? ORDER BY sequence").all(agent) as {
					json: string;
				}[]
			).map((row) => JSON.parse(row.json) as ChatItem),
		putItem: (item) => {
			connection
				.prepare(
					"INSERT INTO agent_items (agent, id, json) VALUES (?, ?, ?) ON CONFLICT (agent, id) DO UPDATE SET json = excluded.json",
				)
				.run(agent, item.id, JSON.stringify(item));
		},
		transcript: () => {
			const row = connection.prepare("SELECT data FROM agent_transcripts WHERE agent = ?").get(agent) as
				| { data: string }
				| undefined;
			return row?.data ?? null;
		},
		saveTranscript: (text) => {
			connection
				.prepare(
					"INSERT INTO agent_transcripts (agent, data) VALUES (?, ?) ON CONFLICT (agent) DO UPDATE SET data = excluded.data",
				)
				.run(agent, text);
		},
		clearConversation,
		get: <Value>(key: string) => {
			const row = connection.prepare("SELECT json FROM agent_values WHERE agent = ? AND key = ?").get(agent, key) as
				| { json: string }
				| undefined;
			return row === undefined ? undefined : (JSON.parse(row.json) as Value);
		},
		put: (key, value) => {
			connection
				.prepare(
					"INSERT INTO agent_values (agent, key, json) VALUES (?, ?, ?) ON CONFLICT (agent, key) DO UPDATE SET json = excluded.json",
				)
				.run(agent, key, JSON.stringify(value));
		},
		deleteAll: async () => {
			database.transaction(() => {
				clearConversation();
				connection.prepare("DELETE FROM agent_values WHERE agent = ?").run(agent);
			});
		},
	};
}

interface Agent {
	conversation: AgentConversation<ServerSocket>;
	roles: Map<ServerSocket, SocketRole>;
}

export function sqliteAgents(database: SqliteDatabase, acceptWebSocket: Platform["acceptWebSocket"]): AgentDirectory {
	createTables(database);
	const agents = new Map<string, Agent>();
	const agentOf = (widgetId: string, kind: AgentKind): Agent => {
		const name = agentName(widgetId, kind);
		let agent = agents.get(name);
		if (agent === undefined) {
			const roles = new Map<ServerSocket, SocketRole>();
			const conversation = new AgentConversation<ServerSocket>(
				sqliteStore(database, name),
				{
					all: () => [...roles.keys()],
					role: (socket) => roles.get(socket) ?? { isRunner: false, isReady: false },
					setRole: (socket, role) => roles.set(socket, role),
					send: (socket, text) => socket.send(text),
					close: (socket, code, reason) => {
						roles.delete(socket);
						socket.close(code, reason);
					},
				},
				database,
			);
			conversation.setWidgetId(widgetId);
			// NOTE: The page that ran the agent went away with the last run of the server.
			conversation.recover();
			agent = { conversation, roles };
			agents.set(name, agent);
		}
		return agent;
	};
	return {
		async connect(request, widgetId, kind) {
			const { conversation, roles } = agentOf(widgetId, kind);
			return acceptWebSocket(request, (socket) => {
				conversation.connected(socket);
				return {
					message: (data) => {
						void conversation.message(socket, data);
					},
					close: () => {
						if (!roles.has(socket)) return;
						conversation.closed(socket);
						roles.delete(socket);
					},
				};
			});
		},
		async forget(widgetId) {
			for (const kind of AGENT_KINDS) {
				await agentOf(widgetId, kind).conversation.forget();
				agents.delete(agentName(widgetId, kind));
			}
		},
	};
}
