import { Hono } from "hono";
import { FIRMWARE_SORTS } from "../../../shared/api.ts";
import {
	createFirmwareRelease,
	deleteFirmwareRelease,
	findFirmwareRelease,
	listFirmwareReleases,
	parseFirmwareManifest,
} from "../firmware.ts";
import { parseListQuery } from "../list-query.ts";
import type { ServerEnv } from "../platform.ts";

export const firmware = new Hono<ServerEnv>()
	// A page of releases. `sort` orders them, `q` searches their versions and notes, and `page` picks the page.
	.get("/", async (context) => {
		const query = parseListQuery(context.req.query(), "filter", ["all"] as const, FIRMWARE_SORTS);
		return context.json(await listFirmwareReleases(context.env.database, query));
	})
	// Publishes a release from a form with the manifest as JSON in "manifest", and each image as a file of its name.
	.post("/", async (context) => {
		const form = await context.req.formData().catch(() => null);
		const manifestField = form?.get("manifest");
		if (form === null || typeof manifestField !== "string") {
			return context.json({ error: "Send the release's manifest as the manifest field of a form" }, 400);
		}
		let manifestValue: unknown;
		try {
			manifestValue = JSON.parse(manifestField);
		} catch {
			return context.json({ error: "The manifest is not JSON" }, 400);
		}
		const manifest = parseFirmwareManifest(manifestValue);
		if (typeof manifest === "string") {
			return context.json({ error: manifest }, 400);
		}
		const files = new Map<string, Uint8Array>();
		for (const { name } of manifest.parts) {
			const file = form.get(name);
			if (file instanceof File) files.set(name, new Uint8Array(await file.arrayBuffer()));
		}
		const result = await createFirmwareRelease(context.env.database, context.env.firmware, manifest, files, Date.now());
		if ("release" in result) {
			return context.json(result.release, 201);
		}
		return result.error === "duplicate"
			? context.json({ error: "A release of this build is already published" }, 409)
			: context.json({ error: result.message }, 400);
	})
	.get("/:id", async (context) => {
		const release = await findFirmwareRelease(context.env.database, context.req.param("id"));
		return release === null ? context.json({ error: "Release not found" }, 404) : context.json(release);
	})
	.delete("/:id", async (context) => {
		const isDeleted = await deleteFirmwareRelease(context.env.database, context.env.firmware, context.req.param("id"));
		return isDeleted ? context.body(null, 204) : context.json({ error: "Release not found" }, 404);
	})
	// An image of the release, which the web app writes to devices.
	.get("/:id/parts/:name", async (context) => {
		const id = context.req.param("id");
		const name = context.req.param("name");
		const release = await findFirmwareRelease(context.env.database, id);
		const image =
			release?.parts.some((part) => part.name === name) === true ? await context.env.firmware.get(id, name) : null;
		if (image === null) {
			return context.json({ error: "Image not found" }, 404);
		}
		return new Response(image.body, {
			headers: {
				"Content-Type": "application/octet-stream",
				"Content-Length": String(image.size),
				// NOTE: The images of a release never change.
				"Cache-Control": "public, max-age=31536000, immutable",
			},
		});
	});
