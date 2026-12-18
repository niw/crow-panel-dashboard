import { Hono } from "hono";
import { BITMAP_SORTS, MAX_BITMAP_NAME_LENGTH } from "../../../shared/api.ts";
import { bitmapSize, decodeBase64, encodeBase64, isValidBitmapSize } from "../../../shared/bitmap.ts";
import { createImage, deleteImage, findAnyImage, findImage, listImages, updateImage } from "../images.ts";
import { parseListQuery } from "../list-query.ts";
import type { ServerEnv } from "../platform.ts";

const DEFAULT_SIZE = 32;

export interface ImageBody {
	name?: string;
	pixels?: { width: number; height: number; data: string };
}

// Reads the fields of a request body, or returns why they are invalid.
export function parseImageBody(body: unknown): ImageBody | string {
	if (typeof body !== "object" || body === null) {
		return "Invalid request body";
	}
	const record = body as Record<string, unknown>;
	const result: ImageBody = {};
	if (record.name !== undefined) {
		const name = typeof record.name === "string" ? record.name.trim() : "";
		if (name === "" || name.length > MAX_BITMAP_NAME_LENGTH) {
			return `Name must be 1 to ${MAX_BITMAP_NAME_LENGTH} characters`;
		}
		result.name = name;
	}
	const { width, height, data } = record;
	if (width !== undefined || height !== undefined || data !== undefined) {
		if (typeof width !== "number" || typeof height !== "number" || !isValidBitmapSize(width, height)) {
			return "Invalid size";
		}
		const pixels = typeof data === "string" ? decodeBase64(data) : null;
		if (pixels === null || pixels.length !== bitmapSize(width, height)) {
			return "Data must be the pixels of the size in base64";
		}
		result.pixels = { width, height, data: encodeBase64(pixels) };
	}
	return result;
}

export const images = new Hono<ServerEnv>()
	// A page of images. `sort` orders them, `q` searches their names, and `page` picks the page.
	.get("/", async (context) => {
		const query = parseListQuery(context.req.query(), "filter", ["all"] as const, BITMAP_SORTS);
		return context.json(await listImages(context.env.database, query));
	})
	// Creates an image with the pixels, or a blank one.
	.post("/", async (context) => {
		const body = parseImageBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		if (body.name === undefined) {
			return context.json({ error: "Name is required" }, 400);
		}
		const pixels = body.pixels ?? {
			width: DEFAULT_SIZE,
			height: DEFAULT_SIZE,
			data: encodeBase64(new Uint8Array(bitmapSize(DEFAULT_SIZE, DEFAULT_SIZE))),
		};
		const image = await createImage(context.env.database, { name: body.name, ...pixels }, Date.now());
		return context.json(image, 201);
	})
	.get("/:id", async (context) => {
		const image = await findImage(context.env.database, context.req.param("id"));
		return image === null ? context.json({ error: "Image not found" }, 404) : context.json(image);
	})
	// The pixels alone, which devices fetch for the screens that show the image, or an image of a widget.
	.get("/:id/bitmap", async (context) => {
		const image = await findAnyImage(context.env.database, context.req.param("id"));
		const pixels = image === null ? null : decodeBase64(image.data);
		if (image === null || pixels === null) {
			return context.json({ error: "Image not found" }, 404);
		}
		return context.body(pixels, 200, {
			"Content-Type": "application/octet-stream",
			"X-Image-Width": String(image.width),
			"X-Image-Height": String(image.height),
		});
	})
	.patch("/:id", async (context) => {
		const body = parseImageBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		const image = await updateImage(context.env.database, context.req.param("id"), body, Date.now());
		return image === null ? context.json({ error: "Image not found" }, 404) : context.json(image);
	})
	// Widgets that draw the image draw nothing in its place instead.
	.delete("/:id", async (context) => {
		const isDeleted = await deleteImage(context.env.database, context.req.param("id"));
		return isDeleted ? context.body(null, 204) : context.json({ error: "Image not found" }, 404);
	});
