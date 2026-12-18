// The HTTP server on Node.js: the API, and the web app's files when there are some.

import { type ServerType, serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { app } from "../app.ts";
import type { NodePlatform } from "./platform.ts";

export interface ServeOptions {
	hostname: string;
	// 0 picks a free port.
	port: number;
	// The web app that `vite build` made, or undefined for the API alone.
	clientDirectory?: string;
}

export function serveSite(
	platform: NodePlatform,
	options: ServeOptions,
): Promise<{ server: ServerType; port: number }> {
	const api = async (request: Request) => await app.fetch(request, platform);
	const site = new Hono().all("/api/*", (context) => api(context.req.raw));
	if (options.clientDirectory !== undefined) {
		site.use("/*", serveStatic({ root: options.clientDirectory }));
		// NOTE: The web app routes its own pages, so every other path is the web app.
		site.get("*", serveStatic({ root: options.clientDirectory, path: "index.html" }));
	}
	return new Promise((resolve) => {
		const server = serve({ fetch: site.fetch, hostname: options.hostname, port: options.port }, (address) =>
			resolve({ server, port: address.port }),
		);
		server.on("upgrade", (incoming, socket, head) => void platform.upgrade(api, incoming, socket, head));
	});
}
