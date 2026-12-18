import { Hono } from "hono";
import { isAgentKind } from "../../../shared/agent-server-protocol.ts";
import { serveLinuxImage } from "../linux-image.ts";
import type { ServerEnv } from "../platform.ts";
import { findWidget } from "../widgets.ts";
import { openWispRelay } from "../wisp-relay.ts";

// What the agent's Linux boots, and what it reaches the Internet through.
export const agent = new Hono<ServerEnv>()
	// The version of the agent's Linux image that pages boot.
	.get("/linux", async (context) => {
		const image = await context.env.linuxImages.current();
		if (image === null) return context.json({ error: "The agent's Linux image is missing" }, 404);
		context.header("Cache-Control", "no-store");
		return context.json({ version: image.version, size: image.size });
	})
	// The agent's Linux image of a version, which the Linux reads with Range requests.
	.get("/linux/:version", (context) =>
		serveLinuxImage(context.req.raw, context.env.linuxImages, context.req.param("version")),
	)
	// The Wisp relay that opens the TCP connections of the agent's Linux.
	.get("/wisp/*", (context) => openWispRelay(context.req.raw, context.env));

// The agents of a widget, under /api/widgets/:id/agents/:kind.
export const widgetAgent = new Hono<ServerEnv>()
	// A WebSocket with the conversation, which also takes the page's messages to the agent.
	.get("/:id/agents/:kind", async (context) => {
		const kind = context.req.param("kind");
		if (!isAgentKind(kind)) return context.json({ error: "No such agent" }, 404);
		if (context.req.header("Upgrade")?.toLowerCase() !== "websocket") {
			return context.json({ error: "Expected a WebSocket" }, 426);
		}
		const widget = await findWidget(context.env.database, context.req.param("id"));
		if (widget === null) return context.json({ error: "Widget not found" }, 404);
		return await context.env.agents.connect(context.req.raw, widget.id, kind);
	});
