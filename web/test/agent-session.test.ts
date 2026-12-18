import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AgentEvent, SERVER_ID_HEADER } from "../shared/agent-server-protocol.ts";
import { EMPTY_DEFINITION } from "../shared/widget-definition.ts";
import { agentEditPath, runningAgent } from "../src/client/agent-activity.ts";
import { fetchAgentServer, startAgentServer, stopAgentServer } from "../src/client/agent-linux.ts";
import * as api from "../src/client/api.ts";
import { agentSession } from "../src/client/use-agent-session.ts";
import { createWidget, findWidget } from "../src/server/widgets.ts";
import { harness, origin } from "./harness/node.ts";

vi.mock("../src/client/agent-linux.ts", () => ({
	startAgentServer: vi.fn(),
	stopAgentServer: vi.fn(),
	fetchAgentServer: vi.fn(),
}));
vi.mock("../src/client/agent-sign-in.ts", () => ({
	loadSignInIntoAgent: vi.fn(),
	saveAgentSignInState: vi.fn(),
}));

const database = harness.platform.database;

async function widgetId() {
	const widget = await createWidget(
		database,
		{ name: "Clock", script: "original", definition: EMPTY_DEFINITION },
		Date.now(),
	);
	return widget.id;
}

// The guest's event stream and HTTP responses. The WebSocket and the widget's storage use the Node.js server.
function guest() {
	const events = new TransformStream<Uint8Array, Uint8Array>();
	const writer = events.writable.getWriter();
	const transcript = Promise.withResolvers<Response>();
	let sequence = 0;
	vi.mocked(fetchAgentServer).mockImplementation(async (path, init) => {
		if (path === "/events") {
			return new Response(events.readable, { headers: { [SERVER_ID_HEADER]: crypto.randomUUID() } });
		}
		if (path === "/transcript" && init?.method === "GET") return transcript.promise;
		return new Response(null, { status: 202 });
	});
	return {
		transcript,
		emit(event: AgentEvent) {
			return writer.write(new TextEncoder().encode(`${JSON.stringify({ ...event, sequence: sequence++ })}\n`));
		},
	};
}

beforeEach(async () => {
	const stored = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
		removeItem: (key: string) => stored.delete(key),
	});
	vi.stubGlobal("window", { location: { href: await origin() } });
	vi.spyOn(api, "refreshWidgets").mockResolvedValue(undefined);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it("keeps a prompt sent just before leaving Edit and shows its progress and Stop on return", async () => {
	const { emit, transcript } = guest();
	const id = await widgetId();
	const editor = agentSession(id, "codex");
	const leave = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	expect(runningAgent()).toBeNull();
	expect(editor.send({ type: "prompt", text: "Add seconds" })).toBe(true);
	expect(runningAgent()).toEqual({ widgetId: id, kind: "codex" });
	leave();

	await expect.poll(() => fetchAgentServer).toHaveBeenCalledWith("/messages", expect.anything());
	expect(runningAgent()).toEqual({ widgetId: id, kind: "codex" });
	expect(agentEditPath(id)).toBe(`/widgets/${id}/edit?tab=agent`);
	expect(JSON.parse(localStorage.getItem("agent:running") ?? "null")).toMatchObject({ widgetId: id, kind: "codex" });
	await emit({ type: "text_delta", itemId: "reply", text: "Adding seconds" });
	const returned = agentSession(id, "codex");
	const close = returned.subscribe(vi.fn());
	await expect.poll(() => returned.getSnapshot().partials.get("reply")).toBe("Adding seconds");
	expect(returned.getSnapshot().state?.busy).toBe(true);
	expect(startAgentServer).toHaveBeenCalledTimes(1);
	expect(stopAgentServer).not.toHaveBeenCalled();
	expect(returned.send({ type: "stop" })).toBe(true);
	await expect.poll(() => fetchAgentServer).toHaveBeenCalledWith("/interrupt", expect.anything());
	transcript.resolve(new Response(null, { status: 404 }));
	await emit({ type: "turn_end", status: "interrupted" });
	await expect.poll(() => returned.getSnapshot().state?.busy).toBe(false);
	expect(runningAgent()).toBeNull();
	expect(localStorage.getItem("agent:running")).toBeNull();
	close();
	await expect.poll(() => stopAgentServer).toHaveBeenCalledTimes(1);
});

it("saves the widget and transcript in the background before letting another widget use the Linux", async () => {
	const { emit, transcript } = guest();
	const id = await widgetId();
	const editor = agentSession(id, "claude");
	const leave = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	editor.send({ type: "wake" });
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("running");
	expect(runningAgent()).toBeNull();
	editor.send({ type: "prompt", text: "Change the clock" });
	await expect.poll(() => editor.getSnapshot().state?.busy).toBe(true);
	leave();

	const other = agentSession(await widgetId(), "claude");
	const close = other.subscribe(vi.fn());
	expect(other.getSnapshot().blockedBy).toBe(id);
	expect(other.send({ type: "wake" })).toBe(false);
	expect(other.send({ type: "prompt", text: "Start another agent" })).toBe(false);
	await emit({ type: "turn_end", status: "completed", script: "updated", definition: EMPTY_DEFINITION });
	await expect.poll(() => fetchAgentServer).toHaveBeenCalledWith("/transcript", expect.anything());
	expect(api.refreshWidgets).toHaveBeenCalledOnce();
	expect((await findWidget(database, id))?.script).toBe("updated");
	expect(stopAgentServer).not.toHaveBeenCalled();
	expect(other.getSnapshot().blockedBy).toBe(id);
	expect(runningAgent()).toEqual({ widgetId: id, kind: "claude" });
	const saved = JSON.stringify({ sessionId: "clock", files: [] });
	transcript.resolve(new Response(saved));
	await expect.poll(() => other.getSnapshot().state?.phase).toBe("sleeping");
	expect(runningAgent()).toBeNull();
	expect(other.getSnapshot().items).toEqual([]);
	expect(stopAgentServer).toHaveBeenCalledOnce();
	close();

	guest();
	const closeReopened = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	editor.send({ type: "wake" });
	await expect
		.poll(() => fetchAgentServer)
		.toHaveBeenCalledWith("/transcript", expect.objectContaining({ method: "PUT", body: saved }));
	closeReopened();
	await expect.poll(() => stopAgentServer).toHaveBeenCalledTimes(2);
});

it("releases the workspace if the running widget is deleted while another editor waits", async () => {
	guest();
	const id = await widgetId();
	const editor = agentSession(id, "codex");
	const leave = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	editor.send({ type: "prompt", text: "Add the date" });
	await expect.poll(() => fetchAgentServer).toHaveBeenCalledWith("/messages", expect.anything());
	leave();

	const other = agentSession(await widgetId(), "claude");
	const close = other.subscribe(vi.fn());
	expect(other.getSnapshot().blockedBy).toBe(id);
	const stopped = Promise.withResolvers<void>();
	vi.mocked(stopAgentServer).mockReturnValueOnce(stopped.promise);
	await harness.platform.agents.forget(id);
	await expect.poll(() => other.getSnapshot().state?.phase).toBe("sleeping");
	expect(runningAgent()).toBeNull();
	guest();
	other.send({ type: "wake" });
	await expect.poll(() => other.getSnapshot().state?.phase).toBe("starting");
	expect(startAgentServer).toHaveBeenCalledOnce();
	stopped.resolve();
	await expect.poll(() => other.getSnapshot().state?.phase).toBe("running");
	expect(startAgentServer).toHaveBeenCalledTimes(2);
	close();
	await expect.poll(() => stopAgentServer).toHaveBeenCalledTimes(2);
});

it("keeps the selected Codex model for a follow-up sent while the previous transcript is being saved", async () => {
	const { emit, transcript } = guest();
	const messages = () =>
		vi
			.mocked(fetchAgentServer)
			.mock.calls.filter(([path]) => path === "/messages")
			.map(([, init]) => JSON.parse(String(init?.body)));
	const editor = agentSession(await widgetId(), "codex");
	const leave = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	editor.send({ type: "prompt", text: "Add seconds", model: "gpt-6.3-astra" });
	await expect.poll(messages).toMatchObject([{ text: "Add seconds", model: "gpt-6.3-astra" }]);
	expect(editor.getSnapshot().model).toBe("gpt-6.3-astra");
	await emit({ type: "turn_end", status: "completed", script: "updated", definition: EMPTY_DEFINITION });
	await expect.poll(() => fetchAgentServer).toHaveBeenCalledWith("/transcript", expect.anything());
	editor.send({ type: "prompt", text: "Make them larger" });
	leave();
	transcript.resolve(new Response(null, { status: 404 }));

	await expect.poll(messages).toMatchObject([
		{ text: "Add seconds", model: "gpt-6.3-astra" },
		{ text: "Make them larger", model: "gpt-6.3-astra" },
	]);
	expect(stopAgentServer).not.toHaveBeenCalled();
	await emit({ type: "turn_end", status: "completed" });
	await expect.poll(() => stopAgentServer).toHaveBeenCalledOnce();
});

it("rejects a simultaneous prompt when another tab has claimed the agent", async () => {
	guest();
	const editor = agentSession(await widgetId(), "claude");
	const leave = editor.subscribe(vi.fn());
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("sleeping");
	editor.send({ type: "wake" });
	await expect.poll(() => editor.getSnapshot().state?.phase).toBe("running");
	await navigator.locks.request("agent:running", async () => {
		editor.send({ type: "prompt", text: "Add a clock" });
		await expect
			.poll(() => editor.getSnapshot().items.at(-1))
			.toMatchObject({
				type: "error",
				text: expect.stringContaining("Another agent"),
			});
		expect(fetchAgentServer).not.toHaveBeenCalledWith("/messages", expect.anything());
		expect(runningAgent()).toBeNull();
	});
	leave();
	await expect.poll(() => stopAgentServer).toHaveBeenCalledOnce();
});
