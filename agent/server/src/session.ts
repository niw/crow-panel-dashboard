// The conversation with the agent about the widget. A turn starts with a message and ends with the agent's result,
// when the server checks the script and the images and hands them to the web app's server to save.

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentEvent, MessageRequest, TurnStatus, WidgetImageFile } from "../shared/agent-server-protocol.ts";
import type { Agent, AgentFactory } from "./agent.ts";
import { checkWidget } from "./check.ts";
import { readCredentials } from "./credentials.ts";
import { imagesSignature, readWorkspaceImages, writeWorkspaceImages } from "./images.ts";
import { IMAGES_DIR, SCRIPT_FILE, WORKSPACE_DIR, WORKSPACE_TEMPLATE_DIR } from "./paths.ts";
import { removeTranscript } from "./transcript.ts";

const NOT_SIGNED_IN = "The agent is not signed in";

export class WidgetSession {
	readonly agent: Agent;
	readonly #emit: (event: AgentEvent) => void;
	// The script that the app has saved, which the workspace has unless the agent changed it since. Undefined until
	// the workspace is made.
	#savedScript: string | undefined;
	// The signature of the images that the app has saved, as the app sends them, and as the workspace's files read
	// back, which tells whether the agent changed them.
	#appImages: string | undefined;
	#savedImages: string | undefined;
	#inTurn = false;
	#interrupted = false;
	// The end of the last turn, which checks the script, and which a new message waits for.
	#ending: Promise<void> = Promise.resolve();

	constructor(createAgent: AgentFactory, emit: (event: AgentEvent) => void) {
		this.#emit = emit;
		this.agent = createAgent({
			event: (event) => {
				if (!this.#inTurn) this.#startTurn();
				this.#emit(event);
			},
			result: (failure) => {
				if (!this.#inTurn) this.#startTurn();
				this.#endTurn(this.#interrupted ? "interrupted" : failure === undefined ? "completed" : "failed", failure);
			},
			stopped: (failure) => {
				if (this.#inTurn) this.#endTurn(this.#interrupted ? "interrupted" : "failed", failure);
			},
		});
	}

	async send(request: MessageRequest): Promise<void> {
		await this.#ending;
		const startsTurn = !this.#inTurn;
		if (startsTurn) {
			await this.#prepareWorkspace(request.script, request.images);
			this.#startTurn();
		}
		try {
			if ((await readCredentials(this.agent.credentialsPath)) === null) {
				throw new Error(NOT_SIGNED_IN);
			}
			await this.agent.send(request.text, request.model);
		} catch (cause) {
			const error = cause instanceof Error ? cause.message : String(cause);
			if (startsTurn) {
				this.#inTurn = false;
				this.#emit({
					type: "turn_end",
					status: "failed",
					error,
					needsLogin: error === NOT_SIGNED_IN || this.agent.loginPattern.test(error),
				});
			}
			throw cause;
		}
	}

	async interrupt(): Promise<void> {
		if (!this.#inTurn) return;
		this.#interrupted = true;
		await this.agent.interrupt();
	}

	// Ends the conversation and forgets it, so that the next message starts a new one in a new workspace.
	async reset(): Promise<void> {
		const sessionId = this.agent.sessionId;
		await this.agent.close();
		if (sessionId !== undefined) await removeTranscript(this.agent, sessionId);
		this.#savedScript = undefined;
		this.#appImages = undefined;
		this.#savedImages = undefined;
		this.#inTurn = false;
		this.#interrupted = false;
	}

	// Makes the workspace with the saved script and images, or takes the ones that the user saved since.
	async #prepareWorkspace(script: string, images: readonly WidgetImageFile[]): Promise<void> {
		const imagesDir = join(WORKSPACE_DIR, IMAGES_DIR);
		const appImages = imagesSignature(images);
		if (this.#savedScript === undefined) {
			await rm(WORKSPACE_DIR, { recursive: true, force: true });
			await mkdir(WORKSPACE_DIR, { recursive: true });
			await cp(WORKSPACE_TEMPLATE_DIR, WORKSPACE_DIR, { recursive: true });
			await writeFile(join(WORKSPACE_DIR, SCRIPT_FILE), script);
		} else if (script !== this.#savedScript) {
			await writeFile(join(WORKSPACE_DIR, SCRIPT_FILE), script);
		}
		this.#savedScript = script;
		if (appImages !== this.#appImages) {
			await writeWorkspaceImages(imagesDir, images);
			this.#appImages = appImages;
			this.#savedImages = imagesSignature((await readWorkspaceImages(imagesDir)).images);
		}
	}

	#startTurn(): void {
		this.#inTurn = true;
		this.#interrupted = false;
		this.#emit({ type: "turn_start" });
	}

	#endTurn(status: TurnStatus, error?: string): void {
		this.#inTurn = false;
		this.#interrupted = false;
		this.#ending = this.#checkScript().then(
			(saved) => {
				this.#emit({
					type: "turn_end",
					status,
					...(status === "failed" && { error, needsLogin: this.agent.loginPattern.test(error ?? "") }),
					...saved,
				});
			},
			(cause: unknown) => {
				const message = cause instanceof Error ? cause.message : String(cause);
				this.#emit({ type: "turn_end", status: "failed", error: `Could not check the widget: ${message}` });
			},
		);
	}

	// The script, its definition, and the images to save, when the turn changed the script or the images and
	// check-widget finds no problems.
	async #checkScript(): Promise<{ script?: string; definition?: unknown; images?: WidgetImageFile[] }> {
		if (this.#savedScript === undefined) return {};
		const script = await readFile(join(WORKSPACE_DIR, SCRIPT_FILE), "utf8");
		const workspaceImages = await readWorkspaceImages(join(WORKSPACE_DIR, IMAGES_DIR));
		const images = imagesSignature(workspaceImages.images);
		if (script === this.#savedScript && images === this.#savedImages && workspaceImages.errors.length === 0) {
			return {};
		}
		// NOTE: The script that check-widget reads is the one read here, since the agent is not running.
		const check = await checkWidget(WORKSPACE_DIR, SCRIPT_FILE);
		if (check.problems.length > 0) {
			const problems = check.problems;
			this.#emit({
				type: "item",
				item: {
					id: `check:${Date.now()}`,
					type: "error",
					text: `The widget was not saved, since it has problems:\n${problems.join("\n")}`,
					createdAt: Date.now(),
				},
			});
			return {};
		}
		this.#savedScript = script;
		this.#savedImages = images;
		// NOTE: The app saves the images as they are here, which it sends back with the next message.
		this.#appImages = images;
		return { script, definition: check.definition, images: workspaceImages.images };
	}
}
