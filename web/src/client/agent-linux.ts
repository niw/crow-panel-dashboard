// The Linux in this browser where the agent runs: unkernel, a Linux kernel compiled to WebAssembly, in a Web Worker.
// It boots the agent's image, which has Node.js, the agent server, Claude Code, and Codex, and reaches the Internet
// through the server's Wisp relay. The page serves check-widget there, as a command of the Linux. One Linux serves
// every agent of the page, and runs the agent server of one widget at a time.

import type { Pty, Subprocess, WorkerKernel } from "unkernel/web";
import type { AgentKind } from "../../shared/agent-server-protocol.ts";
import { ApiRequestError, requestJson } from "./api.ts";
import { checkWidgetCommand } from "./check-widget.ts";

const WISP_PATH = "/api/agent/wisp/";
const MEMORY_MIB = 3072;
const SERVER_SCRIPT = "/opt/agent-server/src/server.ts";
const SERVER_ORIGIN = "http://localhost:8080";
const SERVER_PATH = "/run/kw/bin:/usr/local/bin:/usr/bin:/bin";
const WORKSPACE_DIR = "/workspace";
const HEALTH_RETRY_MS = 300;
const SERVER_START_TIMEOUT_MS = 2 * 60 * 1000;

interface AgentServer {
	widgetId: string;
	kind: AgentKind;
	process: Subprocess;
	ready: Promise<void>;
}

let booting: Promise<WorkerKernel> | null = null;
let server: AgentServer | null = null;

// Boots the Linux, or returns the one that runs or boots.
export function bootAgentLinux(): Promise<WorkerKernel> {
	booting ??= (async () => {
		const { checkSupport, createKernel } = await import("unkernel/web");
		const support = await checkSupport();
		if (!support.ok) {
			throw new Error(`This browser cannot run the agent's Linux: ${support.problems.join(" ")}`);
		}
		const image = await requestJson<{ version: string }>("/agent/linux").catch((error: unknown) => {
			throw error instanceof ApiRequestError ? new Error(`Could not find the agent's Linux: ${error.message}`) : error;
		});
		const linux = await createKernel({
			worker: true,
			// NOTE: The image is an erofs file system that the guest reads with Range requests, only the parts it needs.
			distro: new URL(`/api/agent/linux/${image.version}`, location.origin).href,
			memoryMiB: MEMORY_MIB,
			net: {
				kind: "net",
				backend: {
					kind: "wisp",
					servers: new URL(WISP_PATH, location.origin.replace(/^http/, "ws")).href,
				},
			},
		});
		void linux.exited.then(() => {
			booting = null;
			server = null;
		});
		await linux.addCommand("check-widget", checkWidgetCommand);
		return linux;
	})().catch((error: unknown) => {
		booting = null;
		throw error;
	});
	return booting;
}

async function pipeToConsole(stream: ReadableStream<Uint8Array>, label: string): Promise<void> {
	const decoder = new TextDecoder();
	await stream.pipeTo(
		new WritableStream({
			write: (bytes) => console.debug(`[agent server ${label}]`, decoder.decode(bytes, { stream: true }).trimEnd()),
		}),
	);
}

async function waitForServer(linux: WorkerKernel, process: Subprocess): Promise<void> {
	const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
	while (Date.now() < deadline) {
		if (process.exitCode !== null) throw new Error(`The agent server exited with ${process.exitCode}`);
		const response = await linux.fetch(`${SERVER_ORIGIN}/health`).catch(() => null);
		if (response?.ok === true) return;
		await new Promise((resolve) => setTimeout(resolve, HEALTH_RETRY_MS));
	}
	throw new Error("The agent server did not start");
}

// Starts the agent server for the widget with the agent, in place of another's, and returns once it answers.
// NOTE: A new server starts with a new workspace, so that one conversation's files never reach another's.
export async function startAgentServer(widgetId: string, kind: AgentKind): Promise<WorkerKernel> {
	const linux = await bootAgentLinux();
	let current = server;
	if (current?.widgetId !== widgetId || current.kind !== kind) {
		await stopAgentServer();
		const process = await linux.spawn("node", [SERVER_SCRIPT], {
			pty: false,
			cwd: WORKSPACE_DIR,
			// NOTE: The commands that the page serves are in /run/kw/bin, which the agent's shell gets from the server.
			env: { PATH: SERVER_PATH, AGENT_KIND: kind },
		});
		void pipeToConsole(process.stdout, "out").catch(() => undefined);
		void pipeToConsole(process.stderr, "error").catch(() => undefined);
		const started: AgentServer = { widgetId, kind, process, ready: waitForServer(linux, process) };
		server = started;
		current = started;
		void process.ended.then(() => {
			if (server === started) server = null;
		});
	}
	try {
		await current.ready;
	} catch (error) {
		await stopAgentServer();
		throw error;
	}
	return linux;
}

export async function stopAgentServer(): Promise<void> {
	const stopping = server;
	server = null;
	if (stopping === null) return;
	stopping.process.kill("TERM");
	await stopping.process.ended.catch(() => undefined);
}

// Sends a request to the agent server, at a path such as /messages.
export async function fetchAgentServer(path: string, init?: RequestInit): Promise<Response> {
	const linux = await bootAgentLinux();
	return await linux.fetch(`${SERVER_ORIGIN}${path}`, init);
}

// Runs a command in the Linux, and returns what it printed, or null when it failed.
export async function runLinuxCommand(command: string, args: readonly string[]): Promise<string | null> {
	const linux = await bootAgentLinux();
	const result = await linux.exec(command, [...args]);
	return result.exitCode === 0 ? result.stdout : null;
}

// The bytes of a file in the Linux, or null when it cannot be read.
export async function readLinuxFile(path: string): Promise<Uint8Array | null> {
	const linux = await bootAgentLinux();
	const result = await linux.exec("cat", ["--", path], { encoding: "buffer" });
	return result.exitCode === 0 ? result.stdout : null;
}

// Writes a file in the Linux, with the directories that lead to it.
export async function writeLinuxFile(path: string, data: Uint8Array | string): Promise<void> {
	const linux = await bootAgentLinux();
	const result = await linux.exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && cat > "$1"', "sh", path], {
		input: data,
	});
	if (result.exitCode !== 0) throw new Error(`Could not write ${path}: ${result.stderr.trim()}`);
}

// The names of the files in a directory of the Linux, or none when it has no such directory.
export async function listLinuxFiles(directory: string): Promise<string[]> {
	const linux = await bootAgentLinux();
	const result = await linux.exec("find", [
		directory,
		"-mindepth",
		"1",
		"-maxdepth",
		"1",
		"-type",
		"f",
		"-printf",
		"%f\n",
	]);
	return result.exitCode === 0 ? result.stdout.split("\n").filter((name) => name !== "") : [];
}

// A login shell in the Linux, on a terminal of the size, where the user signs the agents in.
export async function openLinuxShell(cols: number, rows: number): Promise<Pty> {
	const linux = await bootAgentLinux();
	return await linux.spawn("bash", ["-l"], { cols, rows, cwd: WORKSPACE_DIR });
}
