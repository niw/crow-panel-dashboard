import { Hono } from "hono";
import { DEVICE_ID_PATTERN, DEVICE_SORTS, DEVICE_STATUS_FILTERS, MAX_DEVICE_NAME_LENGTH } from "../../../shared/api.ts";
import { normalizeDeviceConfig } from "../../../shared/config.ts";
import { PAIRING_CODE_PATTERN } from "../../../shared/pairing.ts";
import {
	claimDevice,
	findPairedDevice,
	listPairedDevices,
	pairDevice,
	unpairDevice,
	updatePairedDevice,
} from "../database.ts";
import { parseListQuery } from "../list-query.ts";
import type { ServerEnv } from "../platform.ts";

// A code is accepted only while the device is showing it, which it does while it keeps fetching its frame.
const PAIRING_CODE_LIFETIME_MS = 10 * 60 * 1000;

// Endpoints called by the web app. Only paired devices are visible.
export const devices = new Hono<ServerEnv>()
	// A page of paired devices. `status` filters them by whether they are online, `sort` orders them, `q` searches
	// their names and IDs, and `page` picks the page.
	.get("/", async (context) => {
		const query = parseListQuery(context.req.query(), "status", DEVICE_STATUS_FILTERS, DEVICE_SORTS);
		return context.json(await listPairedDevices(context.env.database, query, Date.now()));
	})
	.post("/pair", async (context) => {
		const body = (await context.req.json().catch(() => null)) as { code?: unknown } | null;
		const code = typeof body?.code === "string" ? body.code.replace(/\s/g, "") : "";
		if (!PAIRING_CODE_PATTERN.test(code)) {
			return context.json({ error: "Enter the 6-digit code shown on the device" }, 400);
		}
		const now = Date.now();
		const device = await pairDevice(context.env.database, code, now - PAIRING_CODE_LIFETIME_MS, now);
		return device === null ? context.json({ error: "No device is showing this code" }, 404) : context.json(device, 201);
	})
	// Pairs a device whose ID was read over BLE. Being within BLE range stands in for the pairing code.
	// The device may not have fetched a frame yet because it restarts after the setup.
	.post("/claim", async (context) => {
		const body = (await context.req.json().catch(() => null)) as { deviceId?: unknown; name?: unknown } | null;
		const deviceId = typeof body?.deviceId === "string" ? body.deviceId : "";
		const name = typeof body?.name === "string" ? body.name.trim().slice(0, MAX_DEVICE_NAME_LENGTH) : "";
		if (!DEVICE_ID_PATTERN.test(deviceId) || name === "") {
			return context.json({ error: "Invalid device" }, 400);
		}
		return context.json(await claimDevice(context.env.database, deviceId, name, Date.now()), 201);
	})
	.get("/:id", async (context) => {
		const device = await findPairedDevice(context.env.database, context.req.param("id"));
		return device === null ? context.json({ error: "Device not found" }, 404) : context.json(device);
	})
	.patch("/:id", async (context) => {
		const body = (await context.req.json().catch(() => null)) as { name?: unknown; config?: unknown } | null;
		if (body === null) {
			return context.json({ error: "Invalid request body" }, 400);
		}
		let name: string | undefined;
		if (body.name !== undefined) {
			name = typeof body.name === "string" ? body.name.trim() : "";
			if (name === "" || name.length > MAX_DEVICE_NAME_LENGTH) {
				return context.json({ error: `Name must be 1 to ${MAX_DEVICE_NAME_LENGTH} characters` }, 400);
			}
		}
		const config = body.config === undefined ? undefined : normalizeDeviceConfig(body.config);
		const device = await updatePairedDevice(context.env.database, context.req.param("id"), { name, config });
		return device === null ? context.json({ error: "Device not found" }, 404) : context.json(device);
	})
	// Unpairs the device, which then shows a new pairing code.
	.delete("/:id", async (context) => {
		const isUnpaired = await unpairDevice(context.env.database, context.req.param("id"));
		return isUnpaired ? context.body(null, 204) : context.json({ error: "Device not found" }, 404);
	});
