// The agent's files of a conversation, which the server of the web app keeps while the agent sleeps, so that a later
// run resumes the same conversation.

import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { Transcript } from "../shared/agent-server-protocol.ts";
import type { Agent } from "./agent.ts";

export async function filesBelow(path: string): Promise<string[]> {
	const info = await stat(path).catch(() => null);
	if (info === null) return [];
	if (info.isFile()) return [path];
	if (!info.isDirectory()) return [];
	const entries = await readdir(path);
	return (await Promise.all(entries.map((entry) => filesBelow(join(path, entry))))).flat();
}

export async function readTranscript(agent: Agent, sessionId: string): Promise<Transcript> {
	const files = await agent.transcriptFiles(sessionId);
	return {
		sessionId,
		files: await Promise.all(
			files.map(async (file) => ({
				path: relative(agent.configDir, file),
				data: (await readFile(file)).toString("base64"),
			})),
		),
	};
}

// Puts the files back under the agent's directory. A path that leads out of it is left out.
export async function writeTranscript(agent: Agent, transcript: Transcript): Promise<void> {
	for (const file of transcript.files) {
		const path = resolve(agent.configDir, file.path);
		if (!path.startsWith(`${agent.configDir}/`)) continue;
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, Buffer.from(file.data, "base64"));
	}
}

// Removes the agent's files of the session, for a conversation that starts over.
export async function removeTranscript(agent: Agent, sessionId: string): Promise<void> {
	const files = await agent.transcriptFiles(sessionId);
	await Promise.all(files.map((file) => rm(file, { force: true })));
}

export function isTranscript(body: unknown): body is Transcript {
	if (typeof body !== "object" || body === null) return false;
	const transcript = body as Partial<Transcript>;
	return (
		typeof transcript.sessionId === "string" &&
		Array.isArray(transcript.files) &&
		transcript.files.every(
			(file: unknown) =>
				typeof file === "object" &&
				file !== null &&
				typeof (file as { path?: unknown }).path === "string" &&
				typeof (file as { data?: unknown }).data === "string",
		)
	);
}
