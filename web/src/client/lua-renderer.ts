import type { Rect } from "../../shared/canvas.ts";
import type { RenderedScreen, ScreenInputs, SlotData } from "../../shared/lua-screen.ts";
import {
	type DashboardScreen,
	loadSlotData,
	readDataBody,
	type ScreenSlot,
	type ScriptValue,
} from "../../shared/screen.ts";
import type { WidgetDefinition } from "../../shared/widget-definition.ts";

// The code that runs the Lua scripts, with wasmoon, loads only when a preview is shown.
async function loadRenderer() {
	const [{ renderScreen, readWidgetDefinition, resolveSlotUrls }, { LuaFactory }, { default: wasmUrl }] =
		await Promise.all([import("../../shared/lua-screen.ts"), import("wasmoon"), import("wasmoon/dist/glue.wasm?url")]);
	const factory = new LuaFactory(wasmUrl);
	return {
		render: (screen: DashboardScreen, now: Date, inputs: ScreenInputs) => renderScreen(screen, now, inputs, factory),
		readDefinition: (script: string) => readWidgetDefinition(script, factory),
		resolveUrls: (slot: ScreenSlot) => resolveSlotUrls(slot, factory),
	};
}

let rendererPromise: ReturnType<typeof loadRenderer> | null = null;

function renderer(): ReturnType<typeof loadRenderer> {
	rendererPromise ??= loadRenderer();
	return rendererPromise;
}

// Draws the screen with its scripts, the data of its slots, and its images as the device does.
export async function renderWithLua(screen: DashboardScreen, now: Date, inputs: ScreenInputs): Promise<RenderedScreen> {
	return (await renderer()).render(screen, now, inputs);
}

// Reads the parameters and the data that the script declares in its `widget` table.
export async function readDefinitionWithLua(
	script: string,
): Promise<{ definition: WidgetDefinition; errors: string[] }> {
	return (await renderer()).readDefinition(script);
}

// The slot with the URLs that its script makes for its data, as the device makes them.
export async function resolveSlotUrlsWithLua(slot: ScreenSlot): Promise<ScreenSlot> {
	return (await renderer()).resolveUrls(slot);
}

// Paints the part of the rendered screen in `rect` onto the canvas element, which has the size of `rect`.
export function paintScreen(element: HTMLCanvasElement, rendered: RenderedScreen, rect: Rect): void {
	const context = element.getContext("2d");
	if (context === null) {
		return;
	}
	const image = context.createImageData(rect.width, rect.height);
	for (let y = 0; y < rect.height; y++) {
		for (let x = 0; x < rect.width; x++) {
			const value = rendered.canvas.isWhite(rect.x + x, rect.y + y) ? 0xf4 : 0x1c;
			const index = (y * rect.width + x) * 4;
			image.data[index] = value;
			image.data[index + 1] = value;
			image.data[index + 2] = value;
			image.data[index + 3] = 0xff;
		}
	}
	context.putImageData(image, 0, 0);
}

const RESPONSE_CACHE_MS = 10 * 60 * 1000;

// NOTE: Editing the widgets builds the screen again, so responses such as the weather are kept for a while.
const responseCache = new Map<string, { body: Promise<Uint8Array<ArrayBuffer>>; fetchedAt: number }>();

async function fetchData(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, init);
	} catch (error) {
		// Fetch reports a CORS rejection as a network error.
		const target = URL.parse(url);
		if (
			!(error instanceof TypeError) ||
			init.signal?.aborted ||
			(target?.protocol !== "http:" && target?.protocol !== "https:") ||
			target.origin === location.origin
		) {
			throw error;
		}
		return fetch("/api/widget-data", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ url }),
			signal: init.signal,
		});
	}
}

async function fetchWithCache(url: string, init: RequestInit): Promise<Response> {
	const cached = responseCache.get(url);
	if (cached !== undefined && Date.now() - cached.fetchedAt < RESPONSE_CACHE_MS) {
		return new Response(await cached.body);
	}
	const body = fetchData(url, init).then((response) => {
		if (!response.ok) {
			throw new Error(`Request failed with status ${response.status}`);
		}
		return readDataBody(response);
	});
	responseCache.set(url, { body, fetchedAt: Date.now() });
	try {
		return new Response(await body);
	} catch (error) {
		responseCache.delete(url);
		throw error;
	}
}

// Fetches the data of each slot from this browser, as the device fetches it.
export async function loadScreenData(screen: DashboardScreen): Promise<SlotData> {
	const entries = await Promise.all(
		screen.slots.map(
			async (slot, index): Promise<[number, { [key: string]: ScriptValue }] | null> =>
				slot.sources === undefined
					? null
					: [index, await loadSlotData(await resolveSlotUrlsWithLua(slot), fetchWithCache)],
		),
	);
	return new Map(entries.filter((entry) => entry !== null));
}
