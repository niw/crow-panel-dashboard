// What a device shows, which it draws itself: the slots of the layout, each with the Lua script of its widget, the
// widget's settings, and the data that the widget needs from the network.

import type { DisplayOrientation, Rect } from "./canvas.ts";
import type { DeviceConfig, WidgetConfig } from "./config.ts";
import { layoutSlotRects } from "./layouts.ts";
import type { ScriptValue } from "./script-value.ts";
import { utcOffsetAt, utcOffsetSchedule } from "./time-zone.ts";
import {
	type DataDefinition,
	resolveSettings,
	resolveUrl,
	settingsBitmapIds,
	slotTimeZone,
	type WidgetDefinition,
} from "./widget-definition.ts";

export type { ScriptValue } from "./script-value.ts";

export interface ScreenSlot {
	x: number;
	y: number;
	width: number;
	height: number;
	// The Lua source, or none for an empty slot.
	script?: string;
	settings?: { [key: string]: ScriptValue };
	// The UTC offsets of each location parameter, keyed by the parameter's name.
	locationUtcOffsets?: Record<string, [number, number][]>;
	// The IDs of the widget's own images by their names, which the script gets as `images`.
	widgetImages?: { [name: string]: string };
	// The data that the device fetches itself for the script, every `refresh` seconds, from the URL with the settings,
	// or from the one that the script's function makes when it has none.
	sources?: DataDefinition[];
	// Why the slot has no script, such as a custom widget that was deleted, which the slot shows.
	error?: string;
	// The IANA name and the UTC offsets of the slot's own time zone, such as a clock's, in place of the screen's.
	timeZone?: string;
	utcOffsets?: [number, number][];
	// Seconds between the times that the device draws the slot again, at the boundaries of its local time, or none
	// to draw it again only when its settings or data change.
	update?: number;
}

export interface DashboardScreen {
	kind: "dashboard";
	// Older screens without this field are landscape.
	orientation?: DisplayOrientation;
	slots: ScreenSlot[];
	// The IANA name of the device's time zone.
	timeZone: string;
	// [UTC seconds from which the offset applies, offset seconds], in order. The first one applies from 0.
	utcOffsets: [number, number][];
	// The images that the slots draw, which their settings choose or their widgets have, by their IDs, which the device
	// fetches from /api/images/:id/bitmap when their version changes.
	images?: { [id: string]: ScreenImage };
}

export interface ScreenImage {
	width: number;
	height: number;
	// Changes whenever the image does.
	version: number;
}

// Finds an image by its ID, or returns undefined when there is none.
export type ScreenImageLookup = (id: string) => ScreenImage | undefined;

export interface PairingScreen {
	kind: "pairing";
	// The code to enter in the web app.
	pairingCode: string;
}

export type Screen = DashboardScreen | PairingScreen;

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

// The IDs of the images by their names, as a widget's images are for its script.
export function imageIdsByName(images: readonly { name: string; id: string }[]): { [name: string]: string } {
	return Object.fromEntries(images.map((image) => [image.name, image.id]));
}

// The script, the definition, and the images of a widget.
export interface WidgetSource {
	script: string;
	definition: WidgetDefinition;
	// The IDs of the widget's own images by their names.
	imageIds?: { readonly [name: string]: string };
}

// Finds a widget by its ID, or returns undefined when there is none.
export type WidgetLookup = (widgetId: string) => WidgetSource | undefined;

// How far ahead the UTC offsets go, so that a device that cannot reach the server keeps the right time for a year.
const UTC_OFFSET_HORIZON_MS = 400 * 24 * 60 * 60 * 1000;
// The data is left out when it takes longer than this, as the device does.
const LOAD_TIMEOUT_MS = 10000;
// The largest response body that the device reads for a data source.
export const MAX_DATA_SIZE = 256 * 1024;
// A device fetches its screen this often, which is how soon it shows changes and new weather.
export const SCREEN_REFRESH_SECONDS = 15 * 60;

// Drops null, which a Lua table cannot hold, from JSON as the device does.
function withoutNull(value: unknown): ScriptValue | undefined {
	if (value === null || value === undefined) {
		return undefined;
	}
	if (Array.isArray(value)) {
		return value.map(withoutNull).filter((item): item is ScriptValue => item !== undefined);
	}
	if (typeof value === "object") {
		const result: { [key: string]: ScriptValue } = {};
		for (const [key, item] of Object.entries(value)) {
			const kept = withoutNull(item);
			if (kept !== undefined) {
				result[key] = kept;
			}
		}
		return result;
	}
	return value as ScriptValue;
}

// Reads a response within the same byte limit as the device, including on servers without Content-Length.
export async function readDataBody(response: Response): Promise<Uint8Array<ArrayBuffer>> {
	if (response.body === null) {
		return new Uint8Array(0);
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) {
				break;
			}
			length += value.byteLength;
			if (length > MAX_DATA_SIZE) {
				await reader.cancel();
				throw new Error(`Widget data exceeds ${MAX_DATA_SIZE} bytes`);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const body = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.length;
	}
	return body;
}

// Fetches the slot's data as the device does, for the preview: the document from each URL by its name, without the
// data that could not be loaded. A data without a URL is left out, so the URLs that the script makes have to be in the
// slot, as resolveSlotUrls in lua-screen.ts puts them.
export async function loadSlotData(slot: ScreenSlot, fetcher: Fetcher): Promise<{ [key: string]: ScriptValue }> {
	const data: { [key: string]: ScriptValue } = {};
	await Promise.all(
		(slot.sources ?? []).map(async (source) => {
			if (source.url === undefined) {
				return;
			}
			try {
				const response = await fetcher(source.url, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
				if (!response.ok) {
					return;
				}
				const bytes = await readDataBody(response);
				const isXml = source.format === "xml";
				const body = new TextDecoder("utf-8", { fatal: isXml, ignoreBOM: isXml }).decode(bytes);
				const value = isXml ? (await import("./xml.ts")).parseXml(body) : withoutNull(JSON.parse(body));
				if (value !== undefined) {
					data[source.name] = value;
				}
			} catch (error) {
				console.error(error);
			}
		}),
	);
	return data;
}

// Builds a slot at `rect` that shows the widget with the slot's settings.
export function buildSlot(rect: Rect, config: WidgetConfig, lookup: WidgetLookup, now: Date): ScreenSlot {
	if (config.widgetId === "") {
		return { ...rect };
	}
	const widget = lookup(config.widgetId);
	if (widget === undefined) {
		return { ...rect, error: "the widget no longer exists" };
	}
	const settings = resolveSettings(widget.definition, config.settings);
	const locationUtcOffsets: Record<string, [number, number][]> = {};
	for (const parameter of widget.definition.parameters) {
		if (parameter.type !== "location") continue;
		const place = settings[parameter.name];
		if (typeof place !== "object" || Array.isArray(place) || typeof place.time_zone !== "string") continue;
		const offsets = utcOffsetSchedule(place.time_zone, now, UTC_OFFSET_HORIZON_MS);
		locationUtcOffsets[parameter.name] = offsets;
		// The fetch-time value also serves firmware that only reads settings.
		place.utc_offset = utcOffsetAt(offsets, now);
	}
	const sources = widget.definition.data.map((entry) =>
		entry.url === undefined ? { ...entry } : { ...entry, url: resolveUrl(entry.url, settings) },
	);
	const timeZone = slotTimeZone(widget.definition, settings);
	return {
		...rect,
		script: widget.script,
		settings,
		...(Object.keys(locationUtcOffsets).length === 0 ? {} : { locationUtcOffsets }),
		...(widget.imageIds === undefined || Object.keys(widget.imageIds).length === 0
			? {}
			: { widgetImages: { ...widget.imageIds } }),
		...(sources.length === 0 ? {} : { sources }),
		...(widget.definition.update === 0 ? {} : { update: widget.definition.update }),
		...(timeZone === "" ? {} : { timeZone, utcOffsets: utcOffsetSchedule(timeZone, now, UTC_OFFSET_HORIZON_MS) }),
	};
}

// The IDs of the images that the slots draw, which their settings choose or their widgets have, to look up before the
// screen is built.
export function usedBitmapIds(config: DeviceConfig, lookup: WidgetLookup): string[] {
	const ids = new Set<string>();
	for (const widgetConfig of config.widgets) {
		const widget = widgetConfig.widgetId === "" ? undefined : lookup(widgetConfig.widgetId);
		if (widget !== undefined) {
			const settings = resolveSettings(widget.definition, widgetConfig.settings);
			for (const id of settingsBitmapIds(widget.definition, settings)) {
				ids.add(id);
			}
			for (const id of Object.values(widget.imageIds ?? {})) {
				ids.add(id);
			}
		}
	}
	return [...ids];
}

export function buildScreen(
	config: DeviceConfig,
	now: Date,
	lookup: WidgetLookup,
	images: ScreenImageLookup = () => undefined,
): DashboardScreen {
	const rects = layoutSlotRects(config.layout, config.orientation);
	const slots = rects.map((rect, index) =>
		buildSlot(rect, config.widgets[index] ?? { widgetId: "", settings: {} }, lookup, now),
	);
	const screenImages: { [id: string]: ScreenImage } = {};
	for (const id of usedBitmapIds(config, lookup)) {
		const image = images(id);
		if (image !== undefined) {
			screenImages[id] = image;
		}
	}
	return {
		kind: "dashboard",
		...(config.orientation === "landscape" ? {} : { orientation: config.orientation }),
		slots,
		timeZone: config.timeZone,
		utcOffsets: utcOffsetSchedule(config.timeZone, now, UTC_OFFSET_HORIZON_MS),
		...(Object.keys(screenImages).length === 0 ? {} : { images: screenImages }),
	};
}
