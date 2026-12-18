import { type Context, Hono } from "hono";
import {
	MAX_SCRIPT_LENGTH,
	MAX_WIDGET_NAME_LENGTH,
	WIDGET_IMAGE_NAME_PATTERN,
	WIDGET_SORTS,
} from "../../../shared/api.ts";
import { bitmapSize, encodeBase64 } from "../../../shared/bitmap.ts";
import { EMPTY_DEFINITION, normalizeDefinition, type WidgetDefinition } from "../../../shared/widget-definition.ts";
import { TEMPLATE_DEFINITION, TEMPLATE_SCRIPT } from "../../../shared/widget-template.ts";
import { createWidgetImage, deleteWidgetImage, updateWidgetImage } from "../images.ts";
import { parseListQuery } from "../list-query.ts";
import type { ServerEnv } from "../platform.ts";
import { createWidget, deleteWidget, findWidget, listWidgets, updateWidget } from "../widgets.ts";
import { type ImageBody, parseImageBody } from "./images.ts";

const DEFAULT_IMAGE_SIZE = 16;

interface WidgetBody {
	name?: string;
	script?: string;
	definition?: WidgetDefinition;
}

// Reads the fields of a request body, or returns why they are invalid.
function parseWidgetBody(body: unknown): WidgetBody | string {
	if (typeof body !== "object" || body === null) {
		return "Invalid request body";
	}
	const record = body as Record<string, unknown>;
	const result: WidgetBody = {};
	if (record.name !== undefined) {
		const name = typeof record.name === "string" ? record.name.trim() : "";
		if (name === "" || name.length > MAX_WIDGET_NAME_LENGTH) {
			return `Name must be 1 to ${MAX_WIDGET_NAME_LENGTH} characters`;
		}
		result.name = name;
	}
	if (record.script !== undefined) {
		if (typeof record.script !== "string" || record.script.length > MAX_SCRIPT_LENGTH) {
			return `Script must be at most ${MAX_SCRIPT_LENGTH} characters`;
		}
		result.script = record.script;
	}
	if (record.definition !== undefined) {
		const { definition, errors } = normalizeDefinition(record.definition);
		if (errors.length > 0) {
			return `Invalid definition: ${errors.join("; ")}`;
		}
		result.definition = definition;
	}
	return result;
}

// Reads the fields of a request body for an image of a widget, whose name is a key of the script's `images`, or returns
// why they are invalid.
function parseWidgetImageBody(body: unknown): ImageBody | string {
	const result = parseImageBody(body);
	if (typeof result !== "string" && result.name !== undefined && !WIDGET_IMAGE_NAME_PATTERN.test(result.name)) {
		return "Name must start with a lowercase letter, followed by lowercase letters, digits, or underscores";
	}
	return result;
}

// The ID of the widget in the path, or a response that says it does not exist.
async function existingWidgetId(context: Context<ServerEnv>): Promise<string | Response> {
	const widgetId = context.req.param("id") ?? "";
	return (await findWidget(context.env.database, widgetId)) === null
		? context.json({ error: "Widget not found" }, 404)
		: widgetId;
}

export const widgets = new Hono<ServerEnv>()
	// A page of widgets. `sort` orders them, `q` searches their names, and `page` picks the page.
	.get("/", async (context) => {
		const query = parseListQuery(context.req.query(), "filter", ["all"] as const, WIDGET_SORTS);
		return context.json(await listWidgets(context.env.database, query));
	})
	.post("/", async (context) => {
		const body = parseWidgetBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		if (body.name === undefined) {
			return context.json({ error: "Name is required" }, 400);
		}
		const widget = await createWidget(
			context.env.database,
			{
				name: body.name,
				script: body.script ?? TEMPLATE_SCRIPT,
				definition: body.definition ?? (body.script === undefined ? TEMPLATE_DEFINITION : EMPTY_DEFINITION),
			},
			Date.now(),
		);
		return context.json(widget, 201);
	})
	.get("/:id", async (context) => {
		const widget = await findWidget(context.env.database, context.req.param("id"));
		return widget === null ? context.json({ error: "Widget not found" }, 404) : context.json(widget);
	})
	.patch("/:id", async (context) => {
		const body = parseWidgetBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		const widget = await updateWidget(context.env.database, context.req.param("id"), body, Date.now());
		return widget === null ? context.json({ error: "Widget not found" }, 404) : context.json(widget);
	})
	// Adds an image to the widget, with the pixels or blank.
	.post("/:id/images", async (context) => {
		const widgetId = await existingWidgetId(context);
		if (widgetId instanceof Response) {
			return widgetId;
		}
		const body = parseWidgetImageBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		if (body.name === undefined) {
			return context.json({ error: "Name is required" }, 400);
		}
		const pixels = body.pixels ?? {
			width: DEFAULT_IMAGE_SIZE,
			height: DEFAULT_IMAGE_SIZE,
			data: encodeBase64(new Uint8Array(bitmapSize(DEFAULT_IMAGE_SIZE, DEFAULT_IMAGE_SIZE))),
		};
		const now = Date.now();
		const image = await createWidgetImage(context.env.database, widgetId, { name: body.name, ...pixels }, now);
		if (typeof image === "string") {
			return context.json({ error: image }, 400);
		}
		await updateWidget(context.env.database, widgetId, {}, now);
		return context.json(image, 201);
	})
	.patch("/:id/images/:imageId", async (context) => {
		const widgetId = await existingWidgetId(context);
		if (widgetId instanceof Response) {
			return widgetId;
		}
		const body = parseWidgetImageBody(await context.req.json().catch(() => null));
		if (typeof body === "string") {
			return context.json({ error: body }, 400);
		}
		const now = Date.now();
		const image = await updateWidgetImage(context.env.database, widgetId, context.req.param("imageId"), body, now);
		if (typeof image === "string") {
			return context.json({ error: image }, 400);
		}
		if (image === null) {
			return context.json({ error: "Image not found" }, 404);
		}
		await updateWidget(context.env.database, widgetId, {}, now);
		return context.json(image);
	})
	// The script gets nil for the image's name instead.
	.delete("/:id/images/:imageId", async (context) => {
		const widgetId = await existingWidgetId(context);
		if (widgetId instanceof Response) {
			return widgetId;
		}
		const isDeleted = await deleteWidgetImage(context.env.database, widgetId, context.req.param("imageId"));
		if (!isDeleted) {
			return context.json({ error: "Image not found" }, 404);
		}
		await updateWidget(context.env.database, widgetId, {}, Date.now());
		return context.body(null, 204);
	})
	// Devices that show the widget show an error in its slot instead.
	.delete("/:id", async (context) => {
		const widgetId = context.req.param("id");
		const isDeleted = await deleteWidget(context.env.database, widgetId);
		if (!isDeleted) return context.json({ error: "Widget not found" }, 404);
		// NOTE: The agent's conversation goes with the widget.
		await context.env.agents
			.forget(widgetId)
			.catch((error: unknown) => console.error(`Could not remove the agent of widget ${widgetId}`, error));
		return context.body(null, 204);
	});
