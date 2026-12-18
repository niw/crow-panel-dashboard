import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readDataBody } from "../../../shared/screen.ts";
import type { ServerEnv } from "../platform.ts";

// Recheck every redirect before following it.
function canFetch(url: URL, origins: Set<string>, allowAnyOrigin: boolean): boolean {
	if (url.username !== "" || url.password !== "") {
		return false;
	}
	return allowAnyOrigin
		? url.protocol === "http:" || url.protocol === "https:"
		: url.protocol === "https:" && origins.has(url.origin);
}

export const widgetData = new Hono<ServerEnv>().post("/", bodyLimit({ maxSize: 8192 }), async (context) => {
	if (context.req.header("Content-Type")?.split(";", 1)[0] !== "application/json") {
		return context.json({ error: "Expected a JSON request" }, 415);
	}
	const body = await context.req.json<{ url?: unknown }>().catch(() => null);
	const url = typeof body?.url === "string" ? URL.parse(body.url) : null;
	if (url === null) {
		return context.json({ error: "Expected a data source URL" }, 400);
	}
	const origins = new Set(context.env.widgetDataProxy.origins);
	const allowAnyOrigin = context.env.widgetDataProxy.allowAnyOrigin;
	if (!canFetch(url, origins, allowAnyOrigin)) {
		return context.json({ error: "This data source origin is not configured for the proxy" }, 403);
	}
	try {
		const signal = AbortSignal.timeout(8000);
		let target = url;
		for (let redirects = 0; redirects <= 3; redirects++) {
			const response = await fetch(target, { method: "GET", redirect: "manual", signal });
			if (response.ok) {
				return context.body(await readDataBody(response), 200, {
					"Content-Type": "application/octet-stream",
					"X-Content-Type-Options": "nosniff",
					"Cache-Control": "no-store",
				});
			}
			const location = response.headers.get("Location");
			await response.body?.cancel();
			if (![301, 302, 303, 307, 308].includes(response.status) || location === null) {
				break;
			}
			const next = URL.parse(location, target);
			if (next === null || !canFetch(next, origins, allowAnyOrigin)) {
				return context.json({ error: "This redirect is not configured for the proxy" }, 403);
			}
			target = next;
		}
	} catch {
		// A timeout or oversized response is reported as an upstream failure.
	}
	return context.json({ error: "Could not fetch the widget data source" }, 502);
});
