// The HTTP server in the agent's Linux, which keeps a conversation with an agent about one widget. AGENT_KIND names the
// agent: claude (Claude Code), or codex (Codex).
//
// GET  /health      Returns 200 once the server listens.
// GET  /events      Streams the events after `after` as NDJSON, and then each new one, under the run's ID.
// POST /messages    Sends a message to the agent, which starts a turn unless one is under way.
// POST /interrupt   Stops the turn that is under way.
// POST /reset       Ends the conversation, so that the next message starts a new one.
// GET  /transcript  Returns the agent's files of the conversation, or 404 when there is none yet.
// PUT  /transcript  Puts the files of an earlier run's conversation back, which the next message resumes.
// GET  /credentials Returns the agent's sign-in, or 404.
// PUT  /credentials Saves a sign-in that an earlier run saved, so that the agent is signed in.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
    type AgentKind,
    isAgentKind,
    type MessageRequest,
    MODEL_PATTERN,
    SERVER_ID_HEADER,
    type WidgetImageFile,
} from "../shared/agent-server-protocol.ts";
import type { AgentFactory } from "./agent.ts";
import { ClaudeAgent } from "./agents/claude.ts";
import { CodexAgent } from "./agents/codex.ts";
import { readCredentials, writeCredentials } from "./credentials.ts";
import { EventLog } from "./event-log.ts";
import { WidgetSession } from "./session.ts";
import { isTranscript, readTranscript, writeTranscript } from "./transcript.ts";

const PORT = Number(process.env.PORT ?? 8080);
// NOTE: A line now and then keeps the stream of events open while the agent is quiet.
const HEARTBEAT_INTERVAL_MS = 20_000;

const AGENTS: Record<AgentKind, AgentFactory> = {
    claude: (handlers) => new ClaudeAgent(handlers),
    codex: (handlers) => new CodexAgent(handlers),
};

const kind = process.env.AGENT_KIND;
if (!isAgentKind(kind)) throw new Error(`AGENT_KIND names no agent: ${kind}`);

const events = new EventLog();
const session = new WidgetSession(AGENTS[kind], (event) => events.append(event));
const agent = session.agent;

async function readText(request: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString("utf8");
}

async function readJson(request: IncomingMessage): Promise<unknown> {
    return readText(request)
        .then((text) => JSON.parse(text) as unknown)
        .catch(() => null);
}

function isWidgetImageFile(value: unknown): value is WidgetImageFile {
    if (typeof value !== "object" || value === null) {
        return false;
    }
    const image = value as Partial<WidgetImageFile>;
    return (
        typeof image.name === "string" &&
        typeof image.width === "number" &&
        typeof image.height === "number" &&
        typeof image.data === "string"
    );
}

function isMessageRequest(body: unknown): body is MessageRequest {
    if (typeof body !== "object" || body === null) {
        return false;
    }
    const request = body as Partial<MessageRequest>;
    return (
        typeof request.text === "string" &&
        request.text.trim() !== "" &&
        typeof request.script === "string" &&
        Array.isArray(request.images) &&
        request.images.every(isWidgetImageFile) &&
        (request.model === undefined || (typeof request.model === "string" && MODEL_PATTERN.test(request.model)))
    );
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}

async function handleEvents(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    // NOTE: Numbers of another run of the server mean nothing in this one, so its events are read from the start.
    const after = url.searchParams.get("server") === events.serverId ? Number(url.searchParams.get("after") ?? -1) : -1;
    response.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache",
        [SERVER_ID_HEADER]: events.serverId,
    });
    const abort = new AbortController();
    response.on("close", () => abort.abort());
    const heartbeat = setInterval(() => response.write("\n"), HEARTBEAT_INTERVAL_MS);
    try {
        for await (const event of events.read(Number.isFinite(after) ? after : -1, abort.signal)) {
            response.write(`${JSON.stringify(event)}\n`);
        }
    } finally {
        clearInterval(heartbeat);
        response.end();
    }
}

async function handleMessage(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readJson(request);
    if (!isMessageRequest(body)) {
        sendJson(response, 400, { error: "Invalid message" });
        return;
    }
    try {
        await session.send(body);
        sendJson(response, 202, { ok: true });
    } catch (error) {
        sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
}

async function handleTranscript(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === "PUT") {
        const body = await readJson(request);
        if (!isTranscript(body)) {
            sendJson(response, 400, { error: "Invalid transcript" });
            return;
        }
        await writeTranscript(agent, body);
        agent.resume(body.sessionId);
        sendJson(response, 200, { ok: true });
        return;
    }
    const sessionId = agent.sessionId;
    if (sessionId === undefined) {
        sendJson(response, 404, { error: "No conversation yet" });
        return;
    }
    sendJson(response, 200, await readTranscript(agent, sessionId));
}

async function handleCredentials(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === "PUT") {
        const isSaved = await writeCredentials(agent.credentialsPath, await readText(request));
        sendJson(response, isSaved ? 200 : 400, isSaved ? { ok: true } : { error: "Invalid credentials" });
        return;
    }
    const credentials = await readCredentials(agent.credentialsPath);
    if (credentials === null) {
        sendJson(response, 404, { error: "The agent is not signed in" });
        return;
    }
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(credentials);
}

const server = createServer((request, response) => {
    const route = `${request.method} ${new URL(request.url ?? "/", "http://localhost").pathname}`;
    const handlers: Record<string, () => Promise<void> | void> = {
        "GET /health": () => {
            response.writeHead(200).end("ok");
        },
        "GET /events": () => handleEvents(request, response),
        "POST /messages": () => handleMessage(request, response),
        "POST /interrupt": async () => {
            await session.interrupt();
            sendJson(response, 200, { ok: true });
        },
        "POST /reset": async () => {
            await session.reset();
            sendJson(response, 200, { ok: true });
        },
        "GET /transcript": () => handleTranscript(request, response),
        "PUT /transcript": () => handleTranscript(request, response),
        "GET /credentials": () => handleCredentials(request, response),
        "PUT /credentials": () => handleCredentials(request, response),
    };
    const handler = handlers[route];
    if (handler === undefined) {
        response.writeHead(404).end();
        return;
    }
    Promise.resolve(handler()).catch((error: unknown) => {
        console.error(error);
        if (!response.headersSent) {
            response.writeHead(500);
        }
        response.end();
    });
});

server.listen(PORT, () => {
    console.log(`Agent server listening on ${PORT}`);
});
