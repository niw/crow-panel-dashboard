// The server on Cloudflare Workers: D1 for the database, R2 for the agent's Linux images and the firmware's, and a
// Durable Object for each widget's agent.

import { connect } from "cloudflare:sockets";
import { app } from "../app.ts";
import type { Platform, ServerSocket, ServerSocketHandlers } from "../platform.ts";
import { r2Firmware } from "./r2-firmware.ts";
import { r2LinuxImages } from "./r2-linux-images.ts";
import { durableAgents, type WidgetAgent } from "./widget-agent.ts";

export { WidgetAgent } from "./widget-agent.ts";

function acceptWebSocket(_request: Request, open: (socket: ServerSocket) => ServerSocketHandlers): Response {
	const pair = new WebSocketPair();
	const server = pair[1];
	// NOTE: A Worker's WebSocket gives binary messages as Blobs by default, as browsers do.
	server.binaryType = "arraybuffer";
	server.accept();
	const handlers = open({
		send: (data) => server.send(data),
		close: (code, reason) => server.close(code, reason),
	});
	server.addEventListener("message", (event) => {
		handlers.message(typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer));
	});
	server.addEventListener("close", () => handlers.close());
	server.addEventListener("error", () => handlers.close());
	return new Response(null, { status: 101, webSocket: pair[0] });
}

export function cloudflarePlatform(env: Env): Platform {
	return {
		database: env.DB,
		linuxImages: r2LinuxImages(env.AGENT_LINUX),
		firmware: r2Firmware(env.FIRMWARE),
		connectTcp: (hostname, port) => connect({ hostname, port }),
		acceptWebSocket,
		// NOTE: The binding is not typed with the class because the config names it by export name.
		agents: durableAgents(env.WIDGET_AGENT as DurableObjectNamespace<WidgetAgent>),
		widgetDataProxy: {
			origins: env.WIDGET_DATA_PROXY_ORIGINS.split(",").map((origin) => origin.trim()),
			allowAnyOrigin: env.WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN,
		},
	};
}

export default {
	fetch: (request, env, ctx) => app.fetch(request, cloudflarePlatform(env), ctx),
} satisfies ExportedHandler<Env>;
