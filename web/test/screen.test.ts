import { describe, expect, it, vi } from "vitest";
import {
	createBitmap,
	decodeBase64,
	encodeBase64,
	fitBitmapSize,
	isInk,
	resizeBitmap,
	setInk,
} from "../shared/bitmap.ts";
import {
	CANVAS_HEIGHT,
	CANVAS_WIDTH,
	Canvas,
	DISPLAY_ORIENTATIONS,
	FRAME_SIZE,
	measureText,
	wrapText,
} from "../shared/canvas.ts";
import { type DeviceConfig, normalizeDeviceConfig } from "../shared/config.ts";
import { findGlyph } from "../shared/fonts/font.ts";
import { fontClock, fontLarge, fontMedium, fontSmall, fontTiny } from "../shared/fonts/index.ts";
import { LAYOUT_IDS, layoutSlotRects } from "../shared/layouts.ts";
import { readWidgetDefinition, renderScreen, resolveSlotUrls } from "../shared/lua-screen.ts";
import {
	buildScreen,
	buildSlot,
	type DashboardScreen,
	loadSlotData,
	MAX_DATA_SIZE,
	type WidgetLookup,
} from "../shared/screen.ts";
import { localTime, timeZoneNames, utcOffsetSchedule } from "../shared/time-zone.ts";
import { EMPTY_DEFINITION, normalizeDefinition, resolveSettings, resolveUrl } from "../shared/widget-definition.ts";
import { TEMPLATE_DEFINITION, TEMPLATE_SCRIPT } from "../shared/widget-template.ts";
import { findWidgetTemplate, WIDGET_TEMPLATES } from "../shared/widget-templates.ts";
import { parseXml } from "../shared/xml.ts";
import { weatherResponse } from "./fixtures.ts";

const NOW = new Date("2026-11-14T03:04:05Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function blackPixelCount(canvas: Canvas, x = 0, y = 0, width = CANVAS_WIDTH, height = CANVAS_HEIGHT): number {
	let count = 0;
	for (let row = y; row < y + height; row++) {
		for (let column = x; column < x + width; column++) {
			if (!canvas.isWhite(column, row)) {
				count++;
			}
		}
	}
	return count;
}

function screenWithScript(script: string): DashboardScreen {
	return {
		kind: "dashboard",
		slots: [{ x: 0, y: 0, width: CANVAS_WIDTH, height: CANVAS_HEIGHT, script, settings: {} }],
		timeZone: "UTC",
		utcOffsets: [[0, 0]],
	};
}

describe("canvas", () => {
	it("stores pixels with the leftmost pixel in the most significant bit", () => {
		const canvas = new Canvas();
		canvas.setPixel(0, 0, "black");
		canvas.setPixel(9, 1, "black");
		expect(canvas.buffer.length).toBe(FRAME_SIZE);
		expect(canvas.buffer[0]).toBe(0x7f);
		expect(canvas.buffer[CANVAS_WIDTH / 8 + 1]).toBe(0xbf);
	});

	it("does not draw outside the clip rectangle", () => {
		const canvas = new Canvas();
		canvas.clip = { x: 10, y: 10, width: 5, height: 5 };
		canvas.fillRect(0, 0, 100, 100, "black");
		expect(blackPixelCount(canvas)).toBe(25);
	});

	it("can draw to the bottom right of a portrait canvas", () => {
		const canvas = new Canvas("portrait");
		canvas.setPixel(271, 791, "black");
		canvas.setPixel(272, 791, "black");
		canvas.setPixel(271, 792, "black");
		expect(canvas.buffer.length).toBe(FRAME_SIZE);
		expect(canvas.buffer.at(-1)).toBe(0xfe);
		expect(canvas.isWhite(271, 791)).toBe(false);
		expect(canvas.isWhite(270, 791)).toBe(true);
		expect(canvas.isWhite(272, 791)).toBe(true);
		expect(canvas.isWhite(271, 792)).toBe(true);
	});

	it("fits images at full panel size in either orientation", () => {
		expect(fitBitmapSize(544, 1584)).toEqual({ width: 272, height: 792 });
		expect(fitBitmapSize(1584, 544)).toEqual({ width: 792, height: 272 });
	});

	it("wraps text at spaces", () => {
		const lines = wrapText(fontSmall, "one two three four five six", 80);
		expect(lines.length).toBeGreaterThan(1);
		expect(lines.join(" ")).toBe("one two three four five six");
	});

	it.each([
		[fontTiny, 16],
		[fontSmall, 22],
		[fontMedium, 30],
		[fontLarge, 90],
		[fontClock, 150],
	] as const)("draws Noto Sans JP Latin and Japanese glyphs at the requested size", (font, size) => {
		const canvas = new Canvas();
		const latinWidth = measureText(font, "0");
		expect(latinWidth).toBeGreaterThan(0);
		const text = "0日本語ｶ𠮷";
		const width = measureText(font, text);
		expect(width).toBe(latinWidth + (size * 9) / 2);
		expect(canvas.drawText(font, 0, font.ascent, text, "left", "black")).toBe(width);
		expect(blackPixelCount(canvas, 0, 0, latinWidth, CANVAS_HEIGHT)).toBeGreaterThan(0);
		expect(blackPixelCount(canvas, latinWidth, 0, size, CANVAS_HEIGHT)).toBeGreaterThan(0);
		expect(blackPixelCount(canvas, width - size, 0, size, CANVAS_HEIGHT)).toBeGreaterThan(0);
		expect(blackPixelCount(canvas, width, 0, 10, CANVAS_HEIGHT)).toBe(0);
	});

	it("scales Japanese bitmaps to large with whole pixels", () => {
		const base = new Canvas();
		const large = new Canvas();
		base.drawText(fontMedium, 0, 30, "漢", "left", "black");
		large.drawText(fontLarge, 0, 90, "漢", "left", "black");
		for (let y = 0; y < 90; y++) {
			for (let x = 0; x < 90; x++) {
				expect(large.isWhite(x, y)).toBe(base.isWhite(Math.floor(x / 3), Math.floor(y / 3)));
			}
		}
	});

	it("renders clock digits from their full-size bitmaps with equal advances", () => {
		for (const font of [fontLarge, fontClock]) {
			const zero = findGlyph(font, 0x30);
			const one = findGlyph(font, 0x31);
			expect(zero?.scale).toBe(1);
			expect(zero?.height).toBeGreaterThan(fontMedium.capHeight * 2);
			expect(one?.advance).toBe(zero?.advance);
		}
	});
});

describe("layouts", () => {
	it.each(LAYOUT_IDS)("covers the whole canvas with %s", (layoutId) => {
		const area = layoutSlotRects(layoutId).reduce((sum, rect) => sum + rect.width * rect.height, 0);
		expect(area).toBe(CANVAS_WIDTH * CANVAS_HEIGHT);
	});

	it.each(LAYOUT_IDS)("stacks the slots of %s at full width in both portrait orientations", (layoutId) => {
		const rows = layoutSlotRects(layoutId, "portrait");
		expect(rows).toHaveLength(layoutSlotRects(layoutId).length);
		expect(layoutSlotRects(layoutId, "portrait-inverted")).toEqual(rows);
		expect(layoutSlotRects(layoutId, "landscape-inverted")).toEqual(layoutSlotRects(layoutId));
		let y = 0;
		for (const row of rows) {
			expect(row).toMatchObject({ x: 0, y, width: CANVAS_HEIGHT });
			expect(row.height).toBeGreaterThan(0);
			y += row.height;
		}
		expect(y).toBe(CANVAS_WIDTH);
	});

	it("keeps row proportions for the grid and mixed-size portrait layouts", () => {
		const heights = (layout: "grid-four" | "grid-six" | "main-stack" | "stack-main") =>
			layoutSlotRects(layout, "portrait").map((slot) => slot.height);
		expect(heights("grid-four")).toEqual([198, 198, 198, 198]);
		expect(heights("grid-six")).toEqual([132, 132, 132, 132, 132, 132]);
		expect(heights("main-stack")).toEqual([528, 132, 132]);
		expect(heights("stack-main")).toEqual([132, 132, 528]);
	});
});

describe("config", () => {
	it("fills invalid fields with the defaults", () => {
		const config = normalizeDeviceConfig({
			timeZone: "Not/AZone",
			orientation: "auto",
			layout: "thirds",
			widgets: [{ widgetId: "clock", settings: { hour12: true } }, { widgetId: "Not An ID" }, "text"],
		});
		expect(config).toEqual({
			timeZone: "UTC",
			orientation: "landscape",
			layout: "thirds",
			widgets: [
				{ widgetId: "clock", settings: { hour12: true } },
				{ widgetId: "", settings: {} },
				{ widgetId: "", settings: {} },
			],
		});
	});

	it("matches the number of widgets to the slots of the layout", () => {
		const config = normalizeDeviceConfig({
			layout: "single",
			widgets: [{ widgetId: "clock" }, { widgetId: "text" }],
		});
		expect(config.widgets).toHaveLength(1);
	});
});

describe("definitions", () => {
	it.each(WIDGET_TEMPLATES.map(({ id, file }) => [id, file] as const))(
		"reads the definition of the %s template from its script",
		async (_, file) => {
			expect(await readWidgetDefinition(file.script)).toEqual({ definition: file.definition, errors: [] });
		},
	);

	it.each(WIDGET_TEMPLATES.map(({ id, file }) => [id, file] as const))(
		"reads the stored definition of the %s template as it is",
		(_, file) => {
			expect(normalizeDefinition(file.definition)).toEqual({ definition: file.definition, errors: [] });
		},
	);

	it("reads the definition of the template from its script", async () => {
		expect(await readWidgetDefinition(TEMPLATE_SCRIPT)).toEqual({ definition: TEMPLATE_DEFINITION, errors: [] });
	});

	it("tells what is wrong with a definition, and keeps the rest", async () => {
		const script = `widget = {
            update = 3,
            parameters = {
                { name = "size", type = "choice", options = { "small", "large" }, default = "large" },
                { name = "size", type = "boolean" },
                { name = "when", type = "date" },
            },
            data = { feed = { url = "ftp://example.com" } },
        }`;
		const { definition, errors } = await readWidgetDefinition(script);
		expect(definition).toEqual({
			update: 0,
			parameters: [
				{
					name: "size",
					label: "size",
					type: "choice",
					default: "large",
					options: [
						{ value: "small", label: "small" },
						{ value: "large", label: "large" },
					],
				},
			],
			data: [],
		});
		expect(errors).toEqual([
			"parameter 'size' is declared twice",
			"parameter 'when' has an unknown type 'date'",
			"data 'feed' needs an http or https URL",
			"update must be whole seconds from 5 to 86400",
		]);
	});

	it("tells when the script fails to run", async () => {
		const { definition, errors } = await readWidgetDefinition("widget = {");
		expect(definition).toEqual(EMPTY_DEFINITION);
		expect(errors).toHaveLength(1);
	});

	it("gives each parameter its value from the settings when it is valid, or its default", () => {
		const { definition } = normalizeDefinition({
			parameters: [
				{ name: "count", type: "number", minimum: 1, maximum: 9, default: 3 },
				{ name: "zone", type: "time_zone" },
				{ name: "place", type: "location" },
			],
		});
		expect(resolveSettings(definition, { count: 42, zone: "Not/AZone", place: { latitude: 1, longitude: 2 } })).toEqual(
			{
				count: 9,
				zone: "",
				place: { name: "", latitude: 1, longitude: 2 },
			},
		);
	});

	it("reads a function that makes the URL of a data as a data without a URL", async () => {
		const script = `widget = {
            data = {
                area = { url = function(settings) return "https://example.com/" end, refresh = 600 },
                missing = { refresh = 600 },
            },
        }`;
		const { definition, errors } = await readWidgetDefinition(script);
		expect(definition.data).toEqual([{ name: "area", refresh: 600 }]);
		expect(errors).toEqual(["data 'missing' needs an http or https URL"]);
		expect(normalizeDefinition(definition)).toEqual({ definition, errors: [] });
	});

	it("puts the settings in the URL of a data", () => {
		const url = "https://example.com/?lat={place.latitude}&q={query}&missing={nothing}";
		expect(resolveUrl(url, { place: { latitude: 35.5 }, query: "a b&c" })).toBe(
			"https://example.com/?lat=35.5&q=a%20b%26c&missing=",
		);
	});
});

describe("time zones", () => {
	it("updates the offsets of locations across daylight saving changes without fetching a new screen", async () => {
		const script = `
			widget = { parameters = {
				{ name = "east", type = "location" },
				{ name = "west", type = "location", default = {
					name = "New York", latitude = 40.71, longitude = -74.01, time_zone = "America/New_York"
				} },
			} }
			function render(slot, time, settings)
				assert(time.time_zone == "UTC" and time.utc_offset == 0)
				assert(settings.east.time_zone == "Asia/Tokyo" and settings.east.utc_offset == 32400)
				assert(settings.west.time_zone == "America/New_York")
				local summer = time.month == 3 and time.hour >= 7 or time.month == 11 and time.hour < 6
				assert(settings.west.utc_offset == (summer and -14400 or -18000))
			end
		`;
		const { definition, errors } = await readWidgetDefinition(script);
		expect(errors).toEqual([]);
		const east = { name: "Osaka", latitude: 34.69, longitude: 135.5, time_zone: "Asia/Tokyo", utc_offset: 1 };
		const config = normalizeDeviceConfig({
			timeZone: "UTC",
			layout: "single",
			widgets: [{ widgetId: "world", settings: { east } }],
		});
		const screen = buildScreen(config, new Date("2026-01-01T00:00:00Z"), () => ({ script, definition }));
		const initial = JSON.stringify(screen);
		expect(screen.slots[0]?.settings).toMatchObject({ east: { utc_offset: 32400 }, west: { utc_offset: -18000 } });
		for (const instant of [
			"2026-03-08T06:59:59Z",
			"2026-03-08T07:00:00Z",
			"2026-11-01T05:59:59Z",
			"2026-11-01T06:00:00Z",
		]) {
			const result = await renderScreen(screen, new Date(instant));
			expect([...result.errors]).toEqual([]);
		}
		expect(JSON.stringify(screen)).toBe(initial);
	});

	it("leaves a location without a known zone usable without guessing an offset", () => {
		const { definition } = normalizeDefinition({ parameters: [{ name: "place", type: "location" }] });
		const coordinates = { name: "Place", latitude: 15, longitude: 3 };
		for (const place of [
			coordinates,
			{ ...coordinates, time_zone: "Unknown/City", utc_offset: 99 },
			{ ...coordinates, time_zone: "" },
		]) {
			const config = { widgetId: "map", settings: { place } };
			const slot = buildSlot({ x: 0, y: 0, width: 1, height: 1 }, config, () => ({ definition, script: "" }), NOW);
			expect(slot.settings?.place).toEqual(coordinates);
			expect(slot.locationUtcOffsets).toBeUndefined();
		}
	});

	it("keeps the device date for a world clock with searchable city zones", async () => {
		const script = `
			widget = { parameters = {
				{ name = "east", type = "time_zone", sets_time = false },
				{ name = "west", type = "time_zone", sets_time = false },
			} }
			function render(slot, time, settings)
				assert(time.time_zone == "America/Los_Angeles" and time.day == 13)
				assert(settings.east == "Asia/Tokyo" and settings.west == "Europe/London")
			end
		`;
		const { definition, errors } = await readWidgetDefinition(script);
		expect(errors).toEqual([]);
		expect(normalizeDefinition(definition)).toEqual({ definition, errors: [] });
		const config = normalizeDeviceConfig({
			timeZone: "America/Los_Angeles",
			layout: "single",
			widgets: [{ widgetId: "world", settings: { east: "Asia/Tokyo", west: "Europe/London" } }],
		});
		const screen = buildScreen(config, NOW, () => ({ script, definition }));
		expect(screen.slots[0]?.timeZone).toBeUndefined();
		expect((await renderScreen(screen, NOW)).errors.size).toBe(0);
	});

	it("takes the first time zone that sets the slot's time", () => {
		const { definition } = normalizeDefinition({
			parameters: [
				{ name: "city", type: "time_zone", default: "Asia/Tokyo", sets_time: false },
				{ name: "base", type: "time_zone", default: "UTC" },
			],
		});
		const config = normalizeDeviceConfig({ layout: "single", widgets: [{ widgetId: "clock" }] });
		const screen = buildScreen(config, NOW, () => ({ script: "", definition }));
		expect(screen.slots[0]?.timeZone).toBe("UTC");
	});

	it("tells the local time from the schedule", () => {
		const schedule = utcOffsetSchedule("Asia/Tokyo", NOW, DAY_MS);
		expect(schedule).toEqual([[0, 9 * 60 * 60]]);
		expect(localTime(schedule, "Asia/Tokyo", NOW)).toEqual({
			year: 2026,
			month: 11,
			day: 14,
			hour: 12,
			minute: 4,
			second: 5,
			weekday: 7,
			utc_offset: 9 * 60 * 60,
			time_zone: "Asia/Tokyo",
		});
	});

	it("offers UTC with the IANA time zones", () => {
		const names = timeZoneNames();
		expect(names[0]).toBe("UTC");
		expect(names).toContain("Asia/Tokyo");
		expect(names.filter((name) => name === "UTC")).toHaveLength(1);
	});

	it("finds a change of the offset to the minute", () => {
		// Daylight saving time in New York ends at 2026-11-01 06:00 UTC.
		const now = new Date("2026-10-31T12:00:00Z");
		const schedule = utcOffsetSchedule("America/New_York", now, 2 * DAY_MS);
		expect(schedule).toEqual([
			[0, -4 * 60 * 60],
			[Date.parse("2026-11-01T06:00:00Z") / 1000, -5 * 60 * 60],
		]);
		expect(localTime(schedule, "America/New_York", new Date("2026-11-01T05:59:00Z")).hour).toBe(1);
		expect(localTime(schedule, "America/New_York", new Date("2026-11-01T06:00:00Z")).hour).toBe(1);
	});
});

describe("screens", () => {
	const CUSTOM_SCRIPT = "function render(slot) draw.rect(slot.x, slot.y, 10, 10) end";
	// NOTE: The widgets made from the templates have the templates' IDs here.
	const lookup: WidgetLookup = (widgetId) =>
		findWidgetTemplate(widgetId)?.file ??
		(widgetId === "1234" ? { script: CUSTOM_SCRIPT, definition: EMPTY_DEFINITION } : undefined);

	async function renderWithWeather(screen: DashboardScreen, now = NOW) {
		const data = new Map(
			await Promise.all(
				screen.slots.flatMap((slot, index) =>
					slot.sources === undefined
						? []
						: [loadSlotData(slot, async () => weatherResponse()).then((loaded) => [index, loaded] as const)],
				),
			),
		);
		return renderScreen(screen, now, { data });
	}

	it("puts each widget's script, settings, and data URLs in its slot", () => {
		const config = normalizeDeviceConfig({
			timeZone: "Asia/Tokyo",
			layout: "thirds",
			widgets: [{ widgetId: "clock" }, { widgetId: "weather" }, { widgetId: "" }],
		});
		const screen = buildScreen(config, NOW, lookup);
		expect(screen.slots).toHaveLength(3);
		expect(screen.slots[0]?.settings).toEqual({
			show_date: true,
			hour12: false,
			show_time_zone: false,
			time_zone: "",
		});
		expect(screen.slots[0]?.sources).toBeUndefined();
		expect(screen.slots[0]?.update).toBe(60);
		expect(screen.slots[1]?.update).toBeUndefined();
		expect(screen.slots[1]?.sources).toEqual([
			expect.objectContaining({
				name: "weather",
				url: expect.stringContaining("latitude=35.6812&longitude=139.7671"),
				refresh: 900,
			}),
		]);
		expect(screen.slots[2]?.script).toBeUndefined();
	});

	it("loads the data of a slot as the device does", async () => {
		const slot = buildSlot({ x: 0, y: 0, width: 10, height: 10 }, { widgetId: "weather", settings: {} }, lookup, NOW);
		const data = await loadSlotData(slot, async () => Response.json({ value: 1, missing: null, list: [1, null, 2] }));
		expect(data).toEqual({ weather: { value: 1, list: [1, 2] } });
		const failed = await loadSlotData(slot, async () => new Response("", { status: 500 }));
		expect(failed).toEqual({});
		const large = await loadSlotData(slot, async () => Response.json({ text: "x".repeat(MAX_DATA_SIZE) }));
		expect(large).toEqual({});
	});

	it("passes ordered RSS items, text, and attributes to Lua alongside JSON data", async () => {
		const script = `
			widget = {
				data = {
					feed = { url = "https://example.org/{section}.xml", format = "xml", refresh = 900 },
					weather = { url = "https://example.org/weather" },
				},
				parameters = { { name = "section", type = "string", default = "news" } },
			}
			function render(slot, time, settings, data)
				assert(data.weather.value == 12)
				assert(data.feed.name == "rss" and data.feed.attributes.version == "2.0")
				local items = data.feed.children[1].children
				assert(#items == 2 and items[1].name == "item" and items[2].name == "item")
				assert(items[1].children[1].text == "東京 & <速報>")
				local thumbnail = items[1].children[2]
				assert(thumbnail.name == "media:thumbnail" and thumbnail.attributes.url == "https://example.org/1.jpg")
				assert(items[2].children[1].text == "New entry")
				draw.rect(slot.x, slot.y, 10, 10)
			end
		`;
		const { definition, errors: definitionErrors } = await readWidgetDefinition(script);
		expect(definitionErrors).toEqual([]);
		const config = normalizeDeviceConfig({ layout: "single", widgets: [{ widgetId: "1234" }] });
		const screen = buildScreen(config, NOW, () => ({ script, definition: normalizeDefinition(definition).definition }));
		const slot = screen.slots[0];
		expect(slot?.sources).toContainEqual({
			name: "feed",
			url: "https://example.org/news.xml",
			refresh: 900,
			format: "xml",
		});
		if (slot === undefined) {
			throw new Error("Missing RSS slot");
		}
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
			<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
				<channel>
					<item><title> 東京 &amp; <![CDATA[<速報>]]> </title><media:thumbnail url="https://example.org/1.jpg"/></item>
					<item><title>New &#101;ntry</title></item>
				</channel>
			</rss>`;
		const data = await loadSlotData(slot, async (url) =>
			url.endsWith(".xml") ? new Response(xml) : Response.json({ value: 12 }),
		);
		const { canvas, errors } = await renderScreen(screen, NOW, { data: new Map([[0, data]]) });
		expect(errors.size).toBe(0);
		expect(blackPixelCount(canvas)).toBe(100);
	});

	describe("data URLs that the script makes", () => {
		const script = `
			widget = {
				parameters = {
					{ name = "place", type = "location", label = "Place" },
					{ name = "radius", type = "number", label = "Radius", default = 50 },
				},
				data = {
					rain = {
						url = function(settings)
							local delta = settings.radius / 100
							return string.format("https://example.org/?south=%.2f&north=%.2f",
								settings.place.latitude - delta, settings.place.latitude + delta)
						end,
					},
				},
			}
			function render(slot, time, settings, data)
				if data.rain ~= nil and data.rain.value == 1 then
					draw.rect(slot.x, slot.y, 10, 10)
				end
			end
		`;

		async function slotOf(source: string, settings: { [key: string]: unknown } = {}) {
			const { definition } = await readWidgetDefinition(source);
			const config = normalizeDeviceConfig({ layout: "single", widgets: [{ widgetId: "1234", settings }] });
			const screen = buildScreen(config, NOW, () => ({ script: source, definition }));
			const slot = screen.slots[0];
			if (slot === undefined) {
				throw new Error("Missing slot");
			}
			return { screen, slot };
		}

		it("leaves the URL to the device, and makes it from the settings for the preview", async () => {
			const settings = { place: { name: "Tokyo", latitude: 35.5, longitude: 139.7 }, radius: 100 };
			const { screen, slot } = await slotOf(script, settings);
			expect(slot.sources).toEqual([{ name: "rain", refresh: 900 }]);
			expect(await loadSlotData(slot, async () => Response.json({ value: 1 }))).toEqual({});

			const resolved = await resolveSlotUrls(slot);
			expect(resolved.sources).toEqual([
				{ name: "rain", url: "https://example.org/?south=34.50&north=36.50", refresh: 900 },
			]);
			const data = await loadSlotData(resolved, async () => Response.json({ value: 1 }));
			const { canvas, errors } = await renderScreen(screen, NOW, { data: new Map([[0, data]]) });
			expect(errors.size).toBe(0);
			expect(blackPixelCount(canvas)).toBe(100);
		});

		it.each([
			["fails", 'error("no place")', /no place/],
			["returns no URL", "return 42", /^data 'rain' needs an http or https URL$/],
			["returns another scheme", 'return "ftp://example.org/"', /^data 'rain' needs an http or https URL$/],
			["runs too long", "while true do end", /script ran too long/],
		])("shows an error when the function %s", async (_, body, message) => {
			const source = `
				widget = { data = { rain = { url = function(settings) ${body} end } } }
				function render(slot) draw.rect(slot.x, slot.y, 10, 10) end
			`;
			const { screen, slot } = await slotOf(source);
			expect((await resolveSlotUrls(slot)).sources).toEqual([{ name: "rain", refresh: 900 }]);
			const { errors } = await renderScreen(screen, NOW);
			expect(errors.get(0)).toMatch(message);
		});
	});

	it("omits a malformed XML source while keeping the others", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const slot = {
				x: 0,
				y: 0,
				width: 10,
				height: 10,
				sources: [
					{ name: "broken", url: "https://example.org/broken", refresh: 900, format: "xml" as const },
					{ name: "working", url: "https://example.org/working", refresh: 900, format: "json" as const },
				],
			};
			const data = await loadSlotData(slot, async (url) =>
				url.endsWith("broken") ? new Response("<feed><entry></feed>") : Response.json({ value: 1 }),
			);
			expect(data).toEqual({ working: { value: 1 } });
		} finally {
			log.mockRestore();
		}
	});

	it("draws the weather before its data loads", async () => {
		const config = normalizeDeviceConfig({ layout: "single", widgets: [{ widgetId: "weather" }] });
		const { canvas, errors } = await renderScreen(buildScreen(config, NOW, lookup), NOW);
		expect(errors.size).toBe(0);
		expect(blackPixelCount(canvas)).toBeGreaterThan(0);
	});

	it.each(DISPLAY_ORIENTATIONS)("draws widgets in every %s layout", async (orientation) => {
		const widgets = [
			{ widgetId: "clock", settings: { hour12: true } },
			{ widgetId: "weather", settings: { location: { name: "Tokyo", latitude: 35.68, longitude: 139.77 } } },
			{ widgetId: "text", settings: { text: "Hello, world" } },
		];
		for (const layout of LAYOUT_IDS) {
			const config: DeviceConfig = normalizeDeviceConfig({ timeZone: "Asia/Tokyo", orientation, layout, widgets });
			const screen = buildScreen(config, NOW, lookup);
			const { canvas, errors } = await renderWithWeather(screen);
			expect(errors.size).toBe(0);
			for (const slot of screen.slots) {
				if (slot.script !== undefined) {
					expect(blackPixelCount(canvas, slot.x, slot.y, slot.width, slot.height)).toBeGreaterThan(200);
				}
			}
		}
	});

	it("draws the weather from the data", async () => {
		const config = normalizeDeviceConfig({ layout: "single", widgets: [{ widgetId: "weather" }] });
		const screen = buildScreen(config, NOW, lookup);
		const { canvas: empty } = await renderScreen(screen, NOW);
		const { canvas: loaded } = await renderWithWeather(screen);
		expect(blackPixelCount(loaded)).toBeGreaterThan(blackPixelCount(empty));
	});

	it("gives a clock with its own time zone the offsets of that zone", async () => {
		const config = normalizeDeviceConfig({
			timeZone: "Asia/Tokyo",
			layout: "halves",
			widgets: [{ widgetId: "clock" }, { widgetId: "clock", settings: { time_zone: "UTC" } }],
		});
		const screen = buildScreen(config, NOW, lookup);
		expect(screen.utcOffsets).toEqual([[0, 9 * 60 * 60]]);
		expect(screen.slots[0]?.utcOffsets).toBeUndefined();
		expect(screen.timeZone).toBe("Asia/Tokyo");
		expect(screen.slots[1]?.utcOffsets).toEqual([[0, 0]]);
		expect(screen.slots[1]?.timeZone).toBe("UTC");
		const { canvas } = await renderScreen(screen, NOW);
		const left = blackPixelCount(canvas, 0, 0, 394, CANVAS_HEIGHT);
		const right = blackPixelCount(canvas, 398, 0, 394, CANVAS_HEIGHT);
		// 12:04 in Tokyo and 03:04 in UTC draw different digits.
		expect(left).not.toBe(right);
	});

	it("draws the time zone below a clock when it is shown", async () => {
		const config = (showTimeZone: boolean) =>
			normalizeDeviceConfig({
				timeZone: "Asia/Tokyo",
				layout: "single",
				widgets: [{ widgetId: "clock", settings: { show_time_zone: showTimeZone } }],
			});
		const { canvas: hidden, errors } = await renderScreen(buildScreen(config(false), NOW, lookup), NOW);
		const { canvas: shown } = await renderScreen(buildScreen(config(true), NOW, lookup), NOW);
		expect(errors.size).toBe(0);
		expect(shown.buffer).not.toEqual(hidden.buffer);
	});

	it("draws the time in the time zone", async () => {
		const config = normalizeDeviceConfig({
			timeZone: "Asia/Tokyo",
			layout: "single",
			widgets: [{ widgetId: "clock" }],
		});
		const screen = buildScreen(config, NOW, lookup);
		const { canvas: tokyo } = await renderScreen(screen, NOW);
		const { canvas: later } = await renderScreen(screen, new Date(NOW.getTime() + 60 * 1000));
		expect(later.buffer).not.toEqual(tokyo.buffer);
	});

	it("gives a script its widget's images by name", async () => {
		const script = `
widget = {}
function render(slot)
  local size = draw.image_size(images.dot)
  draw.image(images.dot, slot.x, slot.y)
  if images.missing ~= nil or size.width ~= 2 then error("wrong images") end
end`;
		const widgetLookup: WidgetLookup = () => ({
			script,
			definition: EMPTY_DEFINITION,
			imageIds: { dot: "dot-id" },
		});
		const config = normalizeDeviceConfig({ timeZone: "UTC", layout: "single", widgets: [{ widgetId: "1234" }] });
		const screen = buildScreen(config, NOW, widgetLookup, () => ({ width: 2, height: 1, version: 1 }));
		expect(screen.slots[0]?.widgetImages).toEqual({ dot: "dot-id" });
		expect(screen.images).toEqual({ "dot-id": { width: 2, height: 1, version: 1 } });
		const dot = { width: 2, height: 1, pixels: new Uint8Array([0xc0]) };
		const { canvas, errors } = await renderScreen(screen, NOW, {
			bitmaps: (id) => (id === "dot-id" ? dot : undefined),
		});
		expect(errors.size).toBe(0);
		expect(blackPixelCount(canvas, 0, 0, 2, 1)).toBe(2);
	});

	it("draws a custom widget with its script, and an error when it is missing", async () => {
		const config = normalizeDeviceConfig({
			layout: "halves",
			widgets: [{ widgetId: "1234" }, { widgetId: "5678" }],
		});
		const screen = buildScreen(config, NOW, lookup);
		expect(screen.slots[1]?.error).toBe("the widget no longer exists");
		const { canvas, errors } = await renderScreen(screen, NOW);
		expect(blackPixelCount(canvas, 0, 0, 394, CANVAS_HEIGHT)).toBe(100);
		expect(errors).toEqual(new Map([[1, "the widget no longer exists"]]));
	});

	it("draws the ink of an image, and nothing for an image that is not set", async () => {
		const bitmap = createBitmap(10, 3);
		for (let x = 0; x < 10; x++) {
			setInk(bitmap, x, 1, true);
		}
		const id = "00000000-0000-4000-8000-000000000001";
		const config = normalizeDeviceConfig({
			layout: "halves",
			widgets: [
				{ widgetId: "image", settings: { picture: id } },
				{ widgetId: "image", settings: { picture: "" } },
			],
		});
		const screen = buildScreen(config, NOW, lookup, () => ({ width: 10, height: 3, version: 1 }));
		expect(screen.images).toEqual({ [id]: { width: 10, height: 3, version: 1 } });
		const { canvas, errors } = await renderScreen(screen, NOW, {
			bitmaps: (key) => (key === id ? bitmap : undefined),
		});
		expect(errors.size).toBe(0);
		// The slot is 396 wide, so the image's middle row is at x 193 to 202 and y 135.
		expect(blackPixelCount(canvas, 0, 0, 394, CANVAS_HEIGHT)).toBe(10);
		expect(blackPixelCount(canvas, 193, 135, 10, 1)).toBe(10);
		expect(blackPixelCount(canvas, 398, 0, 394, CANVAS_HEIGHT)).toBeGreaterThan(0);
	});

	it("keeps the pixels of a bitmap through base64 and resizing", () => {
		const bitmap = createBitmap(9, 2);
		setInk(bitmap, 8, 1, true);
		const decoded = decodeBase64(encodeBase64(bitmap.pixels));
		expect(decoded).toEqual(bitmap.pixels);
		const resized = resizeBitmap(bitmap, 16, 4);
		expect(isInk(resized, 8, 1)).toBe(true);
		expect(resized.pixels.filter((byte) => byte !== 0)).toHaveLength(1);
	});

	it("shows the error of a script in its slot", async () => {
		const { canvas } = await renderScreen(screenWithScript("function render() error('broken') end"), NOW);
		expect(blackPixelCount(canvas)).toBeGreaterThan(100);
		const { canvas: missing } = await renderScreen(screenWithScript("local x = 1"), NOW);
		expect(blackPixelCount(missing)).toBeGreaterThan(100);
	});

	it("stops a script that runs too long", async () => {
		const { canvas } = await renderScreen(screenWithScript("function render() while true do end end"), NOW);
		expect(blackPixelCount(canvas)).toBeGreaterThan(100);
	});

	it("gives scripts no access to files or the system", async () => {
		const script = `function render(slot)
            if io == nil and os == nil and load == nil and require == nil then
                draw.rect(slot.x, slot.y, 10, 10)
            end
        end`;
		const { canvas } = await renderScreen(screenWithScript(script), NOW);
		expect(blackPixelCount(canvas)).toBe(100);
	});
});

describe("XML data", () => {
	it("preserves Atom links and reads DOCTYPE-like text inside CDATA", () => {
		expect(
			parseXml(
				'<feed xmlns="http://www.w3.org/2005/Atom"><entry><link href="https://example.org/"/><content><![CDATA[<!DOCTYPE html>]]></content></entry></feed>',
			),
		).toEqual({
			name: "feed",
			attributes: { xmlns: "http://www.w3.org/2005/Atom" },
			children: [
				{
					name: "entry",
					children: [
						{ name: "link", attributes: { href: "https://example.org/" } },
						{ name: "content", text: "<!DOCTYPE html>" },
					],
				},
			],
		});
	});

	it.each([
		["a DOCTYPE", '<!DOCTYPE feed [<!ENTITY title "text">]><feed>&title;</feed>'],
		["a non-UTF-8 declaration", '<?xml version="1.0" encoding="Shift_JIS"?><feed/>'],
		["a document nested too deeply", "<item>".repeat(17) + "</item>".repeat(17)],
		["too many elements", `<feed>${"<item/>".repeat(4096)}</feed>`],
	])("rejects %s", (_name, xml) => {
		expect(() => parseXml(xml)).toThrow();
	});
});
