// The agents' sign-ins: the credentials that each agent saved in this browser's Linux as the user signed in, which this
// browser keeps in its IndexedDB, and nowhere else. Each browser signs in by itself.

import useSWR, { mutate } from "swr";
import { AGENT_KINDS, type AgentKind } from "../../shared/agent-server-protocol.ts";
import { fetchAgentServer, readLinuxFile } from "./agent-linux.ts";
import { AGENTS } from "./agents.ts";

const DATABASE_NAME = "crow-panel-dashboard";
const STORE_NAME = "credentials";
const STATE_KEY = "agent-sign-ins";

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE_NAME, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function withStore<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const database = await openDatabase();
	try {
		return await new Promise<T>((resolve, reject) => {
			const request = use(database.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	} finally {
		database.close();
	}
}

async function readCredentials(kind: AgentKind): Promise<string | null> {
	const value: unknown = await withStore("readonly", (store) => store.get(kind));
	return typeof value === "string" ? value : null;
}

async function writeCredentials(kind: AgentKind, credentials: string): Promise<void> {
	await withStore("readwrite", (store) => store.put(credentials, kind));
	await mutate(STATE_KEY);
}

export async function forgetSignIn(kind: AgentKind): Promise<void> {
	await withStore("readwrite", (store) => store.delete(kind));
	await mutate(STATE_KEY);
}

async function readSignedInKinds(): Promise<AgentKind[]> {
	const signedIn = await Promise.all(AGENT_KINDS.map(async (kind) => (await readCredentials(kind)) !== null));
	return AGENT_KINDS.filter((_, index) => signedIn[index]);
}

// The agents that this browser has signed in, or undefined while they are read.
export function useSignedInAgents(): AgentKind[] | undefined {
	return useSWR(STATE_KEY, readSignedInKinds).data;
}

export function useAgentSignIn(kind: AgentKind) {
	return { isSignedIn: useSignedInAgents()?.includes(kind) === true };
}

// Keeps the credentials that the agent saved in the Linux as the user signed in. Tells whether it is signed in.
export async function saveSignIn(kind: AgentKind): Promise<boolean> {
	const bytes = await readLinuxFile(AGENTS[kind].credentialsPath);
	const credentials = bytes === null ? "" : new TextDecoder().decode(bytes);
	if (credentials.trim() === "") return false;
	await writeCredentials(kind, credentials);
	return true;
}

// Gives the running agent server the credentials that this browser keeps, unless it has newer ones. Without them, the
// agent reports that it needs to sign in when it does.
export async function loadSignInIntoAgent(kind: AgentKind): Promise<void> {
	const credentials = await readCredentials(kind);
	if (credentials === null) return;
	const { freshnessOf } = AGENTS[kind];
	const current = await fetchAgentServer("/credentials");
	if (current.ok && freshnessOf(await current.text()) >= freshnessOf(credentials)) return;
	const saved = await fetchAgentServer("/credentials", { method: "PUT", body: credentials });
	if (!saved.ok) throw new Error("The saved credentials are invalid. Sign in again from Settings.");
}

// Keeps the credentials that the agent may have refreshed, for the next start. When they no longer sign in, forgets
// them instead, unless they were replaced since, so that the user signs in again.
export async function saveAgentSignInState(kind: AgentKind, isRejected: boolean): Promise<void> {
	const current = await fetchAgentServer("/credentials");
	if (!current.ok) return;
	const credentials = await current.text();
	const { freshnessOf } = AGENTS[kind];
	const stored = await readCredentials(kind);
	// The user can forget the sign-in in Settings while the agent finishes a turn.
	if (stored === null) return;
	const storedFreshness = freshnessOf(stored);
	if (isRejected) {
		if (storedFreshness <= freshnessOf(credentials)) await forgetSignIn(kind);
		return;
	}
	if (freshnessOf(credentials) > storedFreshness) await writeCredentials(kind, credentials);
}
