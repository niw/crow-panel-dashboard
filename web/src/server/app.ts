import { Hono } from "hono";
import type { ServerEnv } from "./platform.ts";
import { agent, widgetAgent } from "./routes/agent.ts";
import { deviceProtocol } from "./routes/device-protocol.ts";
import { devices } from "./routes/devices.ts";
import { firmware } from "./routes/firmware.ts";
import { images } from "./routes/images.ts";
import { widgetData } from "./routes/widget-data.ts";
import { widgets } from "./routes/widgets.ts";

// The API, which each platform runs with its own Platform as the bindings.
export const app = new Hono<ServerEnv>()
	.basePath("/api")
	.route("/device", deviceProtocol)
	.route("/devices", devices)
	.route("/widgets", widgets)
	.route("/widgets", widgetAgent)
	.route("/widget-data", widgetData)
	.route("/agent", agent)
	.route("/images", images)
	.route("/firmware", firmware)
	.notFound((context) => context.json({ error: "Not found" }, 404))
	.onError((error, context) => {
		console.error(error);
		return context.json({ error: "Internal server error" }, 500);
	});
