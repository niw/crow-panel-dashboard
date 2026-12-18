// The setup over USB, with the serial console of the firmware in its setup mode (see firmware/main/provisioning.h).
// Each command is a line, and each answer is a line that starts with "setup: ", between the lines of the log.

import type { SetupConnection, SetupSettings, SetupStatus } from "./device-setup.ts";

const BAUD_RATE = 115200;
const ANSWER_PREFIX = "setup: ";
const ANSWER_TIMEOUT_MS = 2000;
// NOTE: The firmware reports its status only when asked, so the page asks while the device connects to Wi-Fi. The
// device restarts 2 seconds after it connects, which leaves time for a few answers.
const STATUS_INTERVAL_MS = 500;
const APPLY_TIMEOUT_MS = 60_000;

// The device did not answer, since it is not in setup mode, or has no firmware that answers.
export class NoAnswerError extends Error {
	override readonly name = "NoAnswerError";
}

// The firmware build that the device runs.
export interface DeviceFirmware {
	version: string;
	appSha256: string;
}

export interface SerialSetupConnection extends SetupConnection {
	readonly firmware: DeviceFirmware;
}

interface ConsoleStatus extends SetupStatus, DeviceFirmware {
	name: string;
	ssid: string;
	serverUrl: string;
}

const encoder = new TextEncoder();

// The value in hexadecimal UTF-8, as the console takes values.
function hex(value: string): string {
	return Array.from(encoder.encode(value), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

class SetupConsole {
	readonly #port: SerialPort;
	readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
	readonly #writer: WritableStreamDefaultWriter<Uint8Array>;
	readonly #decoder = new TextDecoder();
	#buffer = "";
	// NOTE: A read that an answer stopped waiting for still gets the next bytes, so the next answer takes it over
	// rather than reading past them.
	#pendingRead: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;

	private constructor(
		port: SerialPort,
		reader: ReadableStreamDefaultReader<Uint8Array>,
		writer: WritableStreamDefaultWriter<Uint8Array>,
	) {
		this.#port = port;
		this.#reader = reader;
		this.#writer = writer;
	}

	static async open(port: SerialPort): Promise<SetupConsole> {
		await port.open({ baudRate: BAUD_RATE });
		const reader = port.readable?.getReader();
		const writer = port.writable?.getWriter();
		if (reader === undefined || writer === undefined) {
			await port.close().catch(() => undefined);
			throw new Error("The serial port cannot be used");
		}
		return new SetupConsole(port, reader, writer);
	}

	async close(): Promise<void> {
		await this.#reader.cancel().catch(() => undefined);
		this.#reader.releaseLock();
		this.#writer.releaseLock();
		await this.#port.close().catch(() => undefined);
	}

	// Sends the command and returns its answer, or throws the console's error.
	async command(line: string): Promise<string> {
		await this.#writer.write(encoder.encode(`${line}\n`));
		const answer = await this.#answer(Date.now() + ANSWER_TIMEOUT_MS);
		if (answer.startsWith("error")) {
			throw new Error(`The device refused it: ${answer.slice("error".length).trim()}`);
		}
		return answer;
	}

	async status(): Promise<ConsoleStatus> {
		const answer = await this.command("setup status");
		if (!answer.startsWith("status ")) {
			throw new Error(`The device answered: ${answer}`);
		}
		return JSON.parse(answer.slice("status ".length)) as ConsoleStatus;
	}

	// The next answer, skipping the lines of the log.
	async #answer(deadline: number): Promise<string> {
		for (;;) {
			const newline = this.#buffer.indexOf("\n");
			if (newline !== -1) {
				const line = this.#buffer.slice(0, newline).trim();
				this.#buffer = this.#buffer.slice(newline + 1);
				if (line.startsWith(ANSWER_PREFIX)) return line.slice(ANSWER_PREFIX.length);
				continue;
			}
			const remaining = deadline - Date.now();
			if (remaining <= 0) throw new NoAnswerError("The device did not answer");
			this.#pendingRead ??= this.#reader.read();
			const result = await Promise.race([this.#pendingRead, sleep(remaining).then(() => null)]);
			if (result === null) throw new NoAnswerError("The device did not answer");
			this.#pendingRead = null;
			if (result.done) throw new Error("The device went away");
			this.#buffer += this.#decoder.decode(result.value, { stream: true });
		}
	}
}

// Connects to the device in setup mode on the port, asking until it answers or `waitMs` passes, such as while it
// starts after its firmware was written. Throws NoAnswerError when it does not answer.
export async function openSerialSetup(port: SerialPort, waitMs = 0): Promise<SerialSetupConnection> {
	const setupConsole = await SetupConsole.open(port);
	const deadline = Date.now() + waitMs;
	let status: ConsoleStatus;
	try {
		for (;;) {
			try {
				status = await setupConsole.status();
				break;
			} catch (cause) {
				if (!(cause instanceof NoAnswerError) || Date.now() >= deadline) throw cause;
			}
		}
	} catch (cause) {
		await setupConsole.close();
		throw cause;
	}
	return {
		name: status.name,
		savedSsid: status.ssid,
		savedServerUrl: status.serverUrl,
		firmware: { version: status.version, appSha256: status.appSha256 },
		apply: (settings, onStatus) => apply(setupConsole, status.state, settings, onStatus),
		close: () => setupConsole.close(),
	};
}

async function apply(
	setupConsole: SetupConsole,
	stateBefore: SetupStatus["state"],
	settings: SetupSettings,
	onStatus: (status: SetupStatus) => void,
): Promise<SetupStatus> {
	await setupConsole.command(`setup ssid ${hex(settings.ssid)}`);
	if (settings.password !== undefined) {
		await setupConsole.command(`setup password ${hex(settings.password)}`.trimEnd());
	}
	await setupConsole.command(`setup server ${hex(settings.serverUrl)}`);
	await setupConsole.command("setup apply");
	// NOTE: The status of an earlier failure stays until the device starts connecting with these settings.
	let isStarted = stateBefore !== "failed";
	const deadline = Date.now() + APPLY_TIMEOUT_MS;
	while (Date.now() < deadline) {
		await sleep(STATUS_INTERVAL_MS);
		const status = await setupConsole.status();
		onStatus(status);
		if (status.state === "connecting") isStarted = true;
		if (isStarted && (status.state === "connected" || status.state === "failed")) return status;
	}
	throw new Error("Timed out waiting for the device to connect");
}
