import { Hono } from "hono";
import {
	DEVICE_ID_PATTERN,
	DEVICE_NAME_HEADER,
	type DeviceFirmware,
	FIRMWARE_SHA256_HEADER,
	FIRMWARE_SHA256_PATTERN,
	FIRMWARE_VERSION_HEADER,
	MAX_DEVICE_NAME_LENGTH,
	MAX_FIRMWARE_VERSION_LENGTH,
	REFRESH_AFTER_HEADER,
} from "../../../shared/api.ts";
import { PAIRING_REFRESH_SECONDS } from "../../../shared/pairing.ts";
import {
	buildScreen,
	SCREEN_REFRESH_SECONDS,
	type Screen,
	usedBitmapIds,
	type WidgetLookup,
} from "../../../shared/screen.ts";
import { assignPairingCode, recordNextFetch, touchDevice } from "../database.ts";
import { findScreenImages } from "../images.ts";
import type { ServerEnv } from "../platform.ts";
import { findWidgetSources } from "../widgets.ts";

async function entityTag(text: string): Promise<string> {
	// NOTE: slice() gives the ArrayBuffer that digest() takes, which the types of Node.js do not promise for encode().
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text).slice()));
	const hex = Array.from(digest.slice(0, 16), (value) => value.toString(16).padStart(2, "0")).join("");
	return `"${hex}"`;
}

// The firmware that the device tells that it runs, or null when it does not.
function firmwareOf(version: string | undefined, appSha256: string | undefined): DeviceFirmware | null {
	const trimmed = version?.trim().slice(0, MAX_FIRMWARE_VERSION_LENGTH);
	return trimmed && appSha256 !== undefined && FIRMWARE_SHA256_PATTERN.test(appSha256)
		? { version: trimmed, appSha256 }
		: null;
}

// Endpoints called by the device.
export const deviceProtocol = new Hono<ServerEnv>()
	// Returns what the device shows, as a Screen in JSON, which the device draws with the scripts in it.
	.get("/:id/screen", async (context) => {
		const id = context.req.param("id");
		if (!DEVICE_ID_PATTERN.test(id)) {
			return context.json({ error: "Invalid device ID" }, 400);
		}
		const requestedName = context.req.header(DEVICE_NAME_HEADER)?.trim().slice(0, MAX_DEVICE_NAME_LENGTH);
		const name = requestedName || `CrowPanel-${id.slice(-4).toUpperCase()}`;

		// NOTE: The device fetches this path under the server URL that it was set up with, so the URL tells it.
		const url = new URL(context.req.url);
		const serverUrl = `${url.origin}${url.pathname.replace(/\/api\/device\/[^/]+\/screen$/, "")}`;
		const now = new Date();
		const firmware = firmwareOf(
			context.req.header(FIRMWARE_VERSION_HEADER),
			context.req.header(FIRMWARE_SHA256_HEADER),
		);
		const record = await touchDevice(context.env.database, id, name, serverUrl, firmware, now.getTime());
		let screen: Screen;
		let refreshAfter: number;
		if (record.isPaired) {
			const { config } = record.device;
			const sources = await findWidgetSources(
				context.env.database,
				config.widgets.map((widget) => widget.widgetId).filter((widgetId) => widgetId !== ""),
			);
			const lookup: WidgetLookup = (widgetId) => sources.get(widgetId);
			const screenImages = await findScreenImages(context.env.database, usedBitmapIds(config, lookup));
			screen = buildScreen(config, now, lookup, (id) => screenImages.get(id));
			refreshAfter = SCREEN_REFRESH_SECONDS;
		} else {
			screen = {
				kind: "pairing",
				pairingCode: record.pairingCode ?? (await assignPairingCode(context.env.database, id)),
			};
			refreshAfter = PAIRING_REFRESH_SECONDS;
		}
		await recordNextFetch(context.env.database, id, now.getTime() + refreshAfter * 1000);

		const body = JSON.stringify(screen);
		const tag = await entityTag(body);
		context.header("ETag", tag);
		context.header(REFRESH_AFTER_HEADER, String(refreshAfter));
		context.header("Cache-Control", "no-store");
		if (context.req.header("If-None-Match") === tag) {
			return context.body(null, 304);
		}
		context.header("Content-Type", "application/json");
		return context.body(body);
	});
