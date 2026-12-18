// Draws a screen with its Lua scripts as the device does, for the preview in the web app and for tests.
// It follows main/script.c and main/screen_render.c in the firmware: the same libraries, drawing functions, limits,
// dividers, and error messages.

import { type LuaEngine, LuaFactory } from "wasmoon";
import type { BitmapLookup } from "./bitmap.ts";
import { Canvas, type Color, measureText, type TextAlign } from "./canvas.ts";
import { capHeight, lineHeight } from "./fonts/font.ts";
import { type Font, fontClock, fontLarge, fontMedium, fontSmall, fontTiny } from "./fonts/index.ts";
import type { DashboardScreen, ScreenSlot, ScriptValue } from "./screen.ts";
import { localTime, utcOffsetAt } from "./time-zone.ts";
import {
	dataUrlError,
	EMPTY_DEFINITION,
	isDataUrl,
	normalizeDefinition,
	type WidgetDefinition,
} from "./widget-definition.ts";

const FONTS: Readonly<Record<string, Font>> = {
	tiny: fontTiny,
	small: fontSmall,
	medium: fontMedium,
	large: fontLarge,
	clock: fontClock,
};
const ALIGNS: readonly TextAlign[] = ["left", "center", "right"];
const COLORS: readonly Color[] = ["black", "white"];
const INSTRUCTION_LIMIT = 2_000_000;
const DIVIDER_MARGIN = 20;
const ERROR_INSET = 8;

// Runs in each slot's Lua state before its script. It keeps what the firmware opens, and returns the functions that
// load the script, call its render, and call the function that makes a data's URL, with the limit on instructions,
// each returning {ok, message, value}.
// NOTE: wasmoon returns only the first value of a Lua function to JavaScript, so the results are in a table.
const RUNNER = `
local sethook, load_chunk, pcall, error, tostring, type = debug.sethook, load, pcall, error, tostring, type
local function limited(function_to_run, ...)
  sethook(function() error("script ran too long", 2) end, "", ${INSTRUCTION_LIMIT})
  local ok, result = pcall(function_to_run, ...)
  sethook()
  if not ok then
    return { ok = false, message = tostring(result) }
  end
  return { ok = true, value = result }
end
io, os, package, require, debug, coroutine = nil, nil, nil, nil, nil, nil
dofile, loadfile, load, collectgarbage = nil, nil, nil, nil
return {
  load = function(source, name)
    local chunk, message = load_chunk(source, name, "t")
    if chunk == nil then
      return { ok = false, message = message }
    end
    return limited(chunk)
  end,
  render = function(slot, time, settings, data)
    if type(render) ~= "function" then
      return { ok = false, message = "the script does not define render" }
    end
    return limited(render, slot, time, settings, data)
  end,
  -- As call_data_url in firmware/main/script.c.
  url = function(name, settings)
    return limited(function()
      local entry = type(widget) == "table" and type(widget.data) == "table" and widget.data[name]
      local make_url = type(entry) == "table" and entry.url
      if type(make_url) ~= "function" then
        error("data '" .. name .. "' needs an http or https URL", 0)
      end
      return make_url(settings)
    end)
  end,
}
`;

interface RunResult {
	ok: boolean;
	message?: string;
	value?: unknown;
}

interface Runner {
	load: (source: string, name: string) => RunResult;
	render: (...arguments_: unknown[]) => RunResult;
	url: (name: string, settings: { [key: string]: ScriptValue }) => RunResult;
}

// The URL that the script's function makes for the data from the settings, as script_data_url in the firmware does.
function makeDataUrl(runner: Runner, name: string, settings: { [key: string]: ScriptValue }): RunResult {
	const result = runner.url(name, settings);
	if (!result.ok || isDataUrl(result.value)) {
		return result;
	}
	return { ok: false, message: dataUrlError(name) };
}

function checkFont(name: unknown): Font {
	const font = typeof name === "string" ? FONTS[name] : undefined;
	if (font === undefined) {
		throw new Error(`invalid font '${String(name)}'`);
	}
	return font;
}

function checkOption<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
	if (value === undefined || value === null) {
		return fallback;
	}
	if (typeof value !== "string" || !(options as readonly string[]).includes(value)) {
		throw new Error(`invalid option '${String(value)}'`);
	}
	return value as T;
}

function checkInteger(value: unknown): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < -10000 || value > 10000) {
		throw new Error("number has no integer representation or is out of range");
	}
	return value;
}

function checkColor(color: unknown): Color {
	return checkOption(color, COLORS, "black");
}

// NOTE: An image that does not exist draws nothing, such as an image parameter that is not set.
function drawFunctions(canvas: Canvas, bitmaps: BitmapLookup) {
	const bitmapOf = (image: unknown) => (typeof image === "string" ? bitmaps(image) : undefined);
	return {
		image: (image: unknown, x: unknown, y: unknown, color: unknown) => {
			const bitmap = bitmapOf(image);
			const left = checkInteger(x);
			const top = checkInteger(y);
			const checkedColor = checkColor(color);
			if (bitmap !== undefined) {
				canvas.drawBitmap(bitmap, left, top, checkedColor);
			}
		},
		image_size: (image: unknown) => {
			const bitmap = bitmapOf(image);
			return bitmap === undefined ? undefined : { width: bitmap.width, height: bitmap.height };
		},
		text: (font: unknown, x: unknown, y: unknown, text: unknown, align: unknown, color: unknown) =>
			canvas.drawText(
				checkFont(font),
				checkInteger(x),
				checkInteger(y),
				String(text),
				checkOption(align, ALIGNS, "left"),
				checkColor(color),
			),
		measure: (font: unknown, text: unknown) => measureText(checkFont(font), String(text)),
		rect: (x: unknown, y: unknown, width: unknown, height: unknown, color: unknown) =>
			canvas.fillRect(checkInteger(x), checkInteger(y), checkInteger(width), checkInteger(height), checkColor(color)),
		line: (x0: unknown, y0: unknown, x1: unknown, y1: unknown, thickness: unknown, color: unknown) =>
			canvas.drawLine(
				checkInteger(x0),
				checkInteger(y0),
				checkInteger(x1),
				checkInteger(y1),
				thickness === undefined || thickness === null ? 1 : checkInteger(thickness),
				checkColor(color),
			),
		circle: (x: unknown, y: unknown, radius: unknown, color: unknown) =>
			canvas.fillCircle(checkInteger(x), checkInteger(y), checkInteger(radius), checkColor(color)),
		cap_height: (font: unknown) => capHeight(checkFont(font)),
		line_height: (font: unknown) => lineHeight(checkFont(font)),
	};
}

// Lines between the slots, with margins at the edges of the canvas only, so that stacked slots share one line.
export function drawDividers(canvas: Canvas, slots: readonly ScreenSlot[]): void {
	const isPortrait = canvas.height > canvas.width;
	for (const slot of slots) {
		const right = slot.x + slot.width;
		const bottom = slot.y + slot.height;
		if (slot.x > 0) {
			const start = slot.y + (isPortrait || slot.y === 0 ? DIVIDER_MARGIN : 0);
			const end = bottom - (isPortrait || bottom === canvas.height ? DIVIDER_MARGIN : 0);
			canvas.fillRect(slot.x - 1, start, 2, end - start, "black");
		}
		if (slot.y > 0) {
			const start = slot.x + (!isPortrait || slot.x === 0 ? DIVIDER_MARGIN : 0);
			const end = right - (!isPortrait || right === canvas.width ? DIVIDER_MARGIN : 0);
			canvas.fillRect(start, slot.y - 1, end - start, 2, "black");
		}
	}
}

// Shows what went wrong in the slot in place of the widget.
export function drawScriptError(canvas: Canvas, slot: ScreenSlot, message: string): void {
	canvas.fillRect(slot.x, slot.y, slot.width, slot.height, "white");
	canvas.drawText(
		fontSmall,
		slot.x + ERROR_INSET,
		slot.y + ERROR_INSET + capHeight(fontSmall),
		`Error: ${message}`,
		"left",
		"black",
	);
}

export interface RenderedScreen {
	canvas: Canvas;
	// What went wrong in each slot that shows an error, by the slot's index.
	errors: Map<number, string>;
}

// The data of each slot by its index, which the device fetches itself. A slot with data sources gets an empty table
// until its data loads, and a slot without them gets nil.
export type SlotData = ReadonlyMap<number, { [key: string]: ScriptValue }>;

// What the scripts of a screen get besides the screen: the data of each slot, and the images that they draw.
export interface ScreenInputs {
	data?: SlotData;
	bitmaps?: BitmapLookup;
}

const NO_BITMAPS: BitmapLookup = () => undefined;

// A Lua state with the drawing functions, and the IDs of the widget's own images by their names as `images`.
async function createSandbox(
	factory: LuaFactory,
	canvas: Canvas,
	bitmaps: BitmapLookup,
	widgetImages: { readonly [name: string]: string } = {},
): Promise<{ engine: LuaEngine; runner: Runner }> {
	const engine = await factory.createEngine({ injectObjects: false, enableProxy: false });
	engine.global.set("draw", drawFunctions(canvas, bitmaps));
	engine.global.set("images", { ...widgetImages });
	const runner = (await engine.doString(RUNNER)) as Runner;
	return { engine, runner };
}

// Reads the definition that the script declares in its `widget` table, as the web app does when it saves a custom
// widget. Returns what went wrong when the script fails to run or the definition has errors.
export async function readWidgetDefinition(
	script: string,
	factory: LuaFactory = new LuaFactory(),
): Promise<{ definition: WidgetDefinition; errors: string[] }> {
	const { engine, runner } = await createSandbox(factory, new Canvas(), NO_BITMAPS);
	try {
		const result = runner.load(script, "widget");
		if (!result.ok) {
			return { definition: EMPTY_DEFINITION, errors: [result.message ?? "unknown error"] };
		}
		return normalizeDefinition(engine.global.get("widget"));
	} finally {
		engine.global.close();
	}
}

// The slot with the URLs that its script makes for its data from its settings, as the device does, to load the data
// for the preview. A data whose URL the script fails to make stays without one, and renderScreen shows why.
export async function resolveSlotUrls(slot: ScreenSlot, factory: LuaFactory = new LuaFactory()): Promise<ScreenSlot> {
	const { script, sources } = slot;
	if (script === undefined || sources === undefined || sources.every((source) => source.url !== undefined)) {
		return slot;
	}
	const { engine, runner } = await createSandbox(factory, new Canvas(), NO_BITMAPS, slot.widgetImages);
	try {
		if (!runner.load(script, "widget").ok) {
			return slot;
		}
		return {
			...slot,
			sources: sources.map((source) => {
				if (source.url !== undefined) {
					return source;
				}
				const result = makeDataUrl(runner, source.name, slot.settings ?? {});
				return result.ok ? { ...source, url: result.value as string } : source;
			}),
		};
	} finally {
		engine.global.close();
	}
}

function renderSettings(slot: ScreenSlot, now: Date): Record<string, ScriptValue> {
	if (!slot.locationUtcOffsets) return slot.settings ?? {};
	const settings = { ...slot.settings };
	for (const [name, offsets] of Object.entries(slot.locationUtcOffsets)) {
		const place = settings[name];
		if (typeof place === "object" && !Array.isArray(place)) {
			settings[name] = { ...place, utc_offset: utcOffsetAt(offsets, now) };
		}
	}
	return settings;
}

// Draws the screen at `now`. The factory loads wasmoon's WebAssembly, from its package unless it is told where.
export async function renderScreen(
	screen: DashboardScreen,
	now: Date,
	{ data = new Map(), bitmaps = NO_BITMAPS }: ScreenInputs = {},
	factory: LuaFactory = new LuaFactory(),
): Promise<RenderedScreen> {
	const canvas = new Canvas(screen.orientation);
	const errors = new Map<number, string>();
	const fullClip = canvas.clip;
	drawDividers(canvas, screen.slots);
	for (const [index, slot] of screen.slots.entries()) {
		if (slot.error !== undefined) {
			canvas.clip = { x: slot.x, y: slot.y, width: slot.width, height: slot.height };
			drawScriptError(canvas, slot, slot.error);
			errors.set(index, slot.error);
			canvas.clip = fullClip;
			continue;
		}
		if (slot.script === undefined) {
			continue;
		}
		const { engine, runner } = await createSandbox(factory, canvas, bitmaps, slot.widgetImages);
		try {
			let result = runner.load(slot.script, `slot ${index + 1}`);
			// NOTE: The device fails to load a slot whose script fails to make a URL, before it draws.
			for (const source of slot.sources ?? []) {
				if (result.ok && source.url === undefined) {
					result = makeDataUrl(runner, source.name, slot.settings ?? {});
				}
			}
			if (result.ok) {
				canvas.clip = { x: slot.x, y: slot.y, width: slot.width, height: slot.height };
				const rect = { x: slot.x, y: slot.y, width: slot.width, height: slot.height };
				// NOTE: wasmoon passes a missing argument as nil only when it is undefined.
				const time =
					slot.utcOffsets === undefined
						? localTime(screen.utcOffsets, screen.timeZone, now)
						: localTime(slot.utcOffsets, slot.timeZone ?? "", now);
				const slotData = slot.sources === undefined ? undefined : (data.get(index) ?? {});
				result = runner.render(rect, time, renderSettings(slot, now), slotData);
			}
			if (!result.ok) {
				canvas.clip = { x: slot.x, y: slot.y, width: slot.width, height: slot.height };
				const message = result.message ?? "unknown error";
				drawScriptError(canvas, slot, message);
				errors.set(index, message);
			}
		} finally {
			canvas.clip = fullClip;
			engine.global.close();
		}
	}
	return { canvas, errors };
}
