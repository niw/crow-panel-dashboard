import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "#harness";
import {
	type Bitmap,
	type Device,
	type FirmwareRelease,
	MAX_SCRIPT_LENGTH,
	type Page,
	type Widget,
} from "../shared/api.ts";
import { PAIRING_REFRESH_SECONDS } from "../shared/pairing.ts";
import { type DashboardScreen, MAX_DATA_SIZE, SCREEN_REFRESH_SECONDS, type Screen } from "../shared/screen.ts";
import { TEMPLATE_DEFINITION, TEMPLATE_SCRIPT } from "../shared/widget-template.ts";
import { findWidgetTemplate } from "../shared/widget-templates.ts";
import { app } from "../src/server/app.ts";
import { isBlockedHost } from "../src/server/wisp-relay.ts";

const { platform } = harness;

function request(path: string, init?: RequestInit): Promise<Response> {
	return Promise.resolve(app.request(path, init, platform));
}

function sendJson(path: string, method: string, body: unknown): Promise<Response> {
	return request(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

function fetchScreen(deviceId: string, headers: Record<string, string> = {}): Promise<Response> {
	return request(`/api/device/${deviceId}/screen`, { headers: { "X-Device-Name": "CrowPanel-0001", ...headers } });
}

async function pairingCodeOf(deviceId: string): Promise<string> {
	const row = await platform.database
		.prepare("SELECT pairing_code FROM devices WHERE id = ?")
		.bind(deviceId)
		.first<{ pairing_code: string | null }>();
	if (row?.pairing_code == null) {
		throw new Error(`${deviceId} has no pairing code`);
	}
	return row.pairing_code;
}

async function listDevices(query = ""): Promise<Device[]> {
	const response = await request(`/api/devices${query}`);
	expect(response.status).toBe(200);
	return ((await response.json()) as Page<Device>).items;
}

// Registers the device by fetching its screen, and pairs it with the code that it shows.
async function pair(deviceId: string): Promise<Device> {
	await fetchScreen(deviceId);
	const response = await sendJson("/api/devices/pair", "POST", { code: await pairingCodeOf(deviceId) });
	expect(response.status).toBe(201);
	return (await response.json()) as Device;
}

// Creates a widget from the template, as the web app does, and returns its ID.
async function createWidgetFromTemplate(templateId: string): Promise<string> {
	const file = findWidgetTemplate(templateId)?.file;
	if (file === undefined) {
		throw new Error(`No template ${templateId}`);
	}
	const response = await sendJson("/api/widgets", "POST", {
		name: file.name,
		script: file.script,
		definition: file.definition,
	});
	expect(response.status).toBe(201);
	return ((await response.json()) as Widget).id;
}

// Devices fetch their own data. Only the browser proxy tests opt into outbound requests.
beforeEach(() => {
	vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("The server must not fetch");
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("widget data proxy", () => {
	function proxy(
		url: string,
		{
			origins = ["https://feeds.example.org", "https://cdn.example.org"],
			allowAnyOrigin = false,
		}: { origins?: string[]; allowAnyOrigin?: boolean } = {},
	): Promise<Response> {
		return Promise.resolve(
			app.request(
				"/api/widget-data",
				{
					method: "POST",
					headers: { "Content-Type": "application/json", Cookie: "session=example" },
					body: JSON.stringify({ url }),
				},
				{ ...platform, widgetDataProxy: { origins, allowAnyOrigin } },
			),
		);
	}

	it("fetches an allowed feed and follows a redirect to another allowed origin", async () => {
		const xml = "<rss><channel><title>東京</title></channel></rss>";
		vi.mocked(fetch)
			.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "https://cdn.example.org/feed" } }))
			.mockResolvedValueOnce(new Response(xml, { headers: { "Set-Cookie": "upstream=example" } }));
		const response = await proxy("https://feeds.example.org/rss");
		expect(response.status).toBe(200);
		expect(new TextDecoder().decode(await response.arrayBuffer())).toBe(xml);
		expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
		expect(response.headers.has("Set-Cookie")).toBe(false);
		expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
			"https://feeds.example.org/rss",
			"https://cdn.example.org/feed",
		]);
		expect(vi.mocked(fetch).mock.calls[0]?.[1]).toMatchObject({ method: "GET", redirect: "manual" });
		expect(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).toBeUndefined();
	});

	it.each([
		"http://feeds.example.org/rss",
		"https://feeds.example.org.evil.test/rss",
		"https://key@feeds.example.org/rss",
	])("blocks %s before fetching", async (url) => {
		expect((await proxy(url)).status).toBe(403);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("does not follow redirects to unconfigured origins", async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			new Response(null, { status: 302, headers: { Location: "http://127.0.0.1:5183/private" } }),
		);
		expect((await proxy("https://feeds.example.org/rss")).status).toBe(403);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("rejects responses larger than the widget data limit", async () => {
		vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(MAX_DATA_SIZE + 1)));
		expect((await proxy("https://feeds.example.org/rss")).status).toBe(502);
	});

	it("accepts HTTP and HTTPS origins in development", async () => {
		vi.mocked(fetch)
			.mockResolvedValueOnce(
				new Response(null, { status: 302, headers: { Location: "https://other.example.org/rss" } }),
			)
			.mockResolvedValueOnce(new Response("<rss/>"));
		const response = await proxy("http://feeds.example.org/rss", { allowAnyOrigin: true });
		expect(response.status).toBe(200);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it("blocks requests when neither development mode nor an allowlist is active", async () => {
		expect((await proxy("https://feeds.example.org/rss", { origins: [] })).status).toBe(403);
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe("pairing", () => {
	it("shows a pairing code on a new device and hides it from the web app", async () => {
		const response = await fetchScreen("aabbccdd0101");
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Refresh-After")).toBe(String(PAIRING_REFRESH_SECONDS));
		const screen = (await response.json()) as Screen;
		expect(screen).toEqual({ kind: "pairing", pairingCode: await pairingCodeOf("aabbccdd0101") });
		expect(await pairingCodeOf("aabbccdd0101")).toMatch(/^\d{6}$/);

		const devices = await listDevices();
		expect(devices.some((device) => device.id === "aabbccdd0101")).toBe(false);
		expect((await request("/api/devices/aabbccdd0101")).status).toBe(404);
	});

	it("keeps the same code while the device is not paired", async () => {
		await fetchScreen("aabbccdd0102");
		const code = await pairingCodeOf("aabbccdd0102");
		await fetchScreen("aabbccdd0102");
		expect(await pairingCodeOf("aabbccdd0102")).toBe(code);
	});

	it("pairs the device that shows the code", async () => {
		const device = await pair("aabbccdd0103");
		expect(device.id).toBe("aabbccdd0103");
		expect(device.name).toBe("CrowPanel-0001");

		const devices = await listDevices();
		expect(devices.some((listed) => listed.id === "aabbccdd0103")).toBe(true);
		const screen = (await (await fetchScreen("aabbccdd0103")).json()) as Screen;
		expect(screen.kind).toBe("dashboard");
	});

	it("records the firmware that the device tells with each fetch", async () => {
		const device = await pair("aabbccdd0109");
		expect(device.firmware).toBeNull();
		const appSha256 = "ab".repeat(32);
		await fetchScreen("aabbccdd0109", { "X-Firmware-Version": "6afbb5b", "X-Firmware-Sha256": appSha256 });
		const response = await request("/api/devices/aabbccdd0109");
		expect(((await response.json()) as Device).firmware).toEqual({ version: "6afbb5b", appSha256 });
		await fetchScreen("aabbccdd0109", { "X-Firmware-Version": "6afbb5b", "X-Firmware-Sha256": "not a SHA-256" });
		expect((await listDevices()).find((listed) => listed.id === "aabbccdd0109")?.firmware).toBeNull();
	});

	it("accepts the code with spaces", async () => {
		await fetchScreen("aabbccdd0104");
		const code = await pairingCodeOf("aabbccdd0104");
		const response = await sendJson("/api/devices/pair", "POST", { code: `${code.slice(0, 3)} ${code.slice(3)}` });
		expect(response.status).toBe(201);
	});

	it("rejects an unknown or malformed code", async () => {
		expect((await sendJson("/api/devices/pair", "POST", { code: "12345" })).status).toBe(400);
		await fetchScreen("aabbccdd0105");
		const code = await pairingCodeOf("aabbccdd0105");
		const wrongCode = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
		expect((await sendJson("/api/devices/pair", "POST", { code: wrongCode })).status).toBe(404);
	});

	it("rejects the code of a device that stopped showing it", async () => {
		await fetchScreen("aabbccdd0106");
		const code = await pairingCodeOf("aabbccdd0106");
		await platform.database.prepare("UPDATE devices SET last_seen_at = 0 WHERE id = ?").bind("aabbccdd0106").run();
		expect((await sendJson("/api/devices/pair", "POST", { code })).status).toBe(404);
	});

	it("claims a device that was set up over BLE before it fetches a screen", async () => {
		const response = await sendJson("/api/devices/claim", "POST", { deviceId: "aabbccdd0108", name: "Desk" });
		expect(response.status).toBe(201);
		expect(((await response.json()) as Device).name).toBe("Desk");
		const screen = await fetchScreen("aabbccdd0108");
		expect(Number(screen.headers.get("X-Refresh-After"))).not.toBe(PAIRING_REFRESH_SECONDS);
	});

	it("claims a device that shows a pairing code", async () => {
		await fetchScreen("aabbccdd0109");
		const response = await sendJson("/api/devices/claim", "POST", { deviceId: "aabbccdd0109", name: "Desk" });
		expect(response.status).toBe(201);
		expect((await request("/api/devices/aabbccdd0109")).status).toBe(200);
	});

	it("rejects a claim with an invalid device ID", async () => {
		expect((await sendJson("/api/devices/claim", "POST", { deviceId: "xyz", name: "Desk" })).status).toBe(400);
	});

	it("shows a new code after the device is unpaired", async () => {
		await pair("aabbccdd0107");
		expect((await request("/api/devices/aabbccdd0107", { method: "DELETE" })).status).toBe(204);
		expect((await request("/api/devices/aabbccdd0107")).status).toBe(404);
		const screen = await fetchScreen("aabbccdd0107");
		expect(screen.headers.get("X-Refresh-After")).toBe(String(PAIRING_REFRESH_SECONDS));
		expect(await pairingCodeOf("aabbccdd0107")).toMatch(/^\d{6}$/);
	});
});

describe("screen", () => {
	it("returns the screen of a paired device with the script of each widget", async () => {
		await pair("aabbccdd0001");
		const widgets = [
			{ widgetId: await createWidgetFromTemplate("clock"), settings: {} },
			{ widgetId: await createWidgetFromTemplate("weather"), settings: {} },
		];
		await sendJson("/api/devices/aabbccdd0001", "PATCH", { config: { layout: "main-side", widgets } });
		const response = await fetchScreen("aabbccdd0001");
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("application/json");
		expect(Number(response.headers.get("X-Refresh-After"))).toBe(SCREEN_REFRESH_SECONDS);
		const screen = (await response.json()) as DashboardScreen;
		expect(screen.kind).toBe("dashboard");
		expect(screen.slots).toHaveLength(2);
		expect(screen.slots[0]?.script).toContain("function render");
		expect(screen.slots[1]?.settings).toMatchObject({
			location: { name: "Tokyo", time_zone: "Asia/Tokyo", utc_offset: 32400 },
			show_forecast: true,
		});
		expect(screen.slots[1]?.locationUtcOffsets).toEqual({ location: [[0, 32400]] });
		expect(screen.slots[1]?.sources?.[0]?.url).toContain("latitude=35.6812&longitude=139.7671");
		expect(screen.utcOffsets).toEqual([[0, 0]]);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("returns 304 when the screen has not changed", async () => {
		await pair("aabbccdd0002");
		const first = await fetchScreen("aabbccdd0002");
		const tag = first.headers.get("ETag");
		expect(tag).not.toBeNull();
		const second = await fetchScreen("aabbccdd0002", { "If-None-Match": tag ?? "" });
		expect(second.status).toBe(304);
	});

	it("saves all orientations and changes the ETag even when the slot rectangles match", async () => {
		const id = "aabbccdd0010";
		const { config } = await pair(id);
		const landscape = await fetchScreen(id);
		const landscapeTag = landscape.headers.get("ETag") ?? "";
		expect(config.orientation).toBe("landscape");
		const portraitSlots = [
			{ x: 0, y: 0, width: 272, height: 528 },
			{ x: 0, y: 528, width: 272, height: 264 },
		];
		const landscapeSlots = [
			{ x: 0, y: 0, width: 528, height: 272 },
			{ x: 528, y: 0, width: 264, height: 272 },
		];
		let previousTag = landscapeTag;
		for (const [orientation, slots] of [
			["portrait", portraitSlots],
			["portrait-inverted", portraitSlots],
			["landscape-inverted", landscapeSlots],
		] as const) {
			const updated = { ...config, orientation };
			const saved = await sendJson(`/api/devices/${id}`, "PATCH", { config: updated });
			expect(saved.status).toBe(200);
			expect((await saved.json()) as Device).toMatchObject({ config: updated });
			const response = await fetchScreen(id, { "If-None-Match": previousTag });
			expect(response.status).toBe(200);
			expect((await response.json()) as DashboardScreen).toMatchObject({ orientation, slots });
			previousTag = response.headers.get("ETag") ?? "";
			expect(previousTag).not.toBe(landscapeTag);
		}
		expect((await sendJson(`/api/devices/${id}`, "PATCH", { config })).status).toBe(200);
		expect((await fetchScreen(id, { "If-None-Match": landscapeTag })).status).toBe(304);
	});

	it("rejects an invalid device ID", async () => {
		expect((await fetchScreen("not-a-device")).status).toBe(400);
	});

	it("ignores a previously saved font override", async () => {
		const id = "aabbccdd0011";
		const { config } = await pair(id);
		await platform.database
			.prepare("UPDATE devices SET config = ? WHERE id = ?")
			.bind(JSON.stringify({ ...config, fontPreference: "english" }), id)
			.run();
		const device = await request(`/api/devices/${id}`);
		expect(((await device.json()) as Device).config).toEqual(config);
		const screen = await fetchScreen(id);
		expect(await screen.json()).not.toHaveProperty("fontPreference");
	});
});

describe("devices", () => {
	it("updates the name and normalizes the config", async () => {
		await pair("aabbccdd0003");
		const response = await sendJson("/api/devices/aabbccdd0003", "PATCH", {
			name: "Desk",
			config: { layout: "halves", widgets: [{ widgetId: "clock", settings: { hour12: true, extra: null } }] },
		});
		expect(response.status).toBe(200);
		const device = (await response.json()) as Device;
		expect(device.name).toBe("Desk");
		expect(device.config.widgets).toEqual([
			{ widgetId: "clock", settings: { hour12: true } },
			{ widgetId: "", settings: {} },
		]);
	});

	it("rejects an empty name", async () => {
		await pair("aabbccdd0004");
		expect((await sendJson("/api/devices/aabbccdd0004", "PATCH", { name: " " })).status).toBe(400);
	});

	it("does not update an unpaired device", async () => {
		await fetchScreen("aabbccdd0005");
		expect((await sendJson("/api/devices/aabbccdd0005", "PATCH", { name: "Desk" })).status).toBe(404);
	});
});

describe("device list", () => {
	it("filters, searches, sorts, and pages the devices", async () => {
		await pair("ccddeeff0001");
		await sendJson("/api/devices/ccddeeff0001", "PATCH", { name: "Kitchen" });
		await pair("ccddeeff0002");
		await sendJson("/api/devices/ccddeeff0002", "PATCH", { name: "Desk" });
		// A device that missed its next fetch is offline.
		await platform.database.prepare("UPDATE devices SET next_fetch_at = 0 WHERE id = ?").bind("ccddeeff0002").run();

		const online = await listDevices("?status=online&q=ccddeeff");
		expect(online.map((device) => device.id)).toEqual(["ccddeeff0001"]);
		const offline = await listDevices("?status=offline&q=ccddeeff");
		expect(offline.map((device) => device.id)).toEqual(["ccddeeff0002"]);

		const byName = await listDevices("?q=ccddeeff");
		expect(byName.map((device) => device.name)).toEqual(["Desk", "Kitchen"]);
		expect((await listDevices("?q=kitch")).map((device) => device.id)).toEqual(["ccddeeff0001"]);

		const response = await request("/api/devices?q=ccddeeff&pageSize=1&page=2");
		const page = (await response.json()) as Page<Device>;
		expect(page.totalCount).toBe(2);
		expect(page.items.map((device) => device.name)).toEqual(["Kitchen"]);
	});

	it("records when the device should fetch its screen next, and the server URL that it has", async () => {
		await pair("ccddeeff0003");
		const before = Date.now();
		await fetchScreen("ccddeeff0003");
		const device = (await (await request("/api/devices/ccddeeff0003")).json()) as Device;
		expect(device.serverUrl).toBe("http://localhost");
		expect(device.nextFetchAt).toBeGreaterThan(before);
		expect(device.nextFetchAt).toBeLessThanOrEqual(Date.now() + SCREEN_REFRESH_SECONDS * 1000);
	});
});

describe("widgets", () => {
	async function createWidget(body: Record<string, unknown>): Promise<Widget> {
		const response = await sendJson("/api/widgets", "POST", body);
		expect(response.status).toBe(201);
		return (await response.json()) as Widget;
	}

	it("creates a widget with a template, and updates its script", async () => {
		const widget = await createWidget({ name: "Countdown" });
		expect(widget.script).toBe(TEMPLATE_SCRIPT);
		expect(widget.definition).toEqual(TEMPLATE_DEFINITION);

		const response = await sendJson(`/api/widgets/${widget.id}`, "PATCH", { script: "function render() end" });
		expect(response.status).toBe(200);
		const updated = (await response.json()) as Widget;
		expect(updated.script).toBe("function render() end");
		expect(updated.name).toBe("Countdown");
	});

	it("rejects an empty name or a script that is too long", async () => {
		expect((await sendJson("/api/widgets", "POST", { name: " " })).status).toBe(400);
		const widget = await createWidget({ name: "Long" });
		const response = await sendJson(`/api/widgets/${widget.id}`, "PATCH", {
			script: "x".repeat(MAX_SCRIPT_LENGTH + 1),
		});
		expect(response.status).toBe(400);
	});

	it("stores the definition, and rejects an invalid one", async () => {
		const definition = {
			parameters: [{ name: "count", type: "number", label: "Count", minimum: 1, maximum: 5 }],
			data: [{ name: "feed", url: "https://example.com/{count}.json", refresh: 60 }],
		};
		const widget = await createWidget({ name: "Feed", script: "function render() end", definition });
		expect(widget.definition).toEqual({
			update: 0,
			parameters: [{ name: "count", type: "number", label: "Count", default: 1, minimum: 1, maximum: 5, step: 1 }],
			data: [{ name: "feed", url: "https://example.com/{count}.json", refresh: 300 }],
		});
		const invalid = { parameters: [{ name: "count", type: "date" }], data: [] };
		expect((await sendJson(`/api/widgets/${widget.id}`, "PATCH", { definition: invalid })).status).toBe(400);
	});

	it("lists and searches widgets", async () => {
		await createWidget({ name: "Moon phase" });
		await createWidget({ name: "Sunrise" });
		const response = await request("/api/widgets?q=moon");
		const page = (await response.json()) as Page<Widget>;
		expect(page.items.map((widget) => widget.name)).toEqual(["Moon phase"]);
	});

	it("puts the script of a custom widget in the screen, and an error once it is deleted", async () => {
		const widget = await createWidget({
			name: "Mine",
			script: "function render() end",
			definition: {
				parameters: [{ name: "city", type: "string", default: "Tokyo" }],
				data: [{ name: "feed", url: "https://example.com/feed?city={city}", refresh: 600 }],
			},
		});
		await pair("aabbccdd0201");
		await sendJson("/api/devices/aabbccdd0201", "PATCH", {
			config: { layout: "single", widgets: [{ widgetId: widget.id, settings: { city: "New York" } }] },
		});
		const screen = (await (await fetchScreen("aabbccdd0201")).json()) as DashboardScreen;
		expect(screen.slots[0]?.script).toBe("function render() end");
		expect(screen.slots[0]?.settings).toEqual({ city: "New York" });
		expect(screen.slots[0]?.sources).toEqual([
			{ name: "feed", url: "https://example.com/feed?city=New%20York", refresh: 600 },
		]);

		expect((await request(`/api/widgets/${widget.id}`, { method: "DELETE" })).status).toBe(204);
		const after = (await (await fetchScreen("aabbccdd0201")).json()) as DashboardScreen;
		expect(after.slots[0]?.script).toBeUndefined();
		expect(after.slots[0]?.error).toBe("the widget no longer exists");
	});

	it("pages the widgets that match the search", async () => {
		await createWidget({ name: "Tide station" });
		await createWidget({ name: "Tide map" });
		const first = (await (await request("/api/widgets?q=tide&sort=name&pageSize=1")).json()) as Page<Widget>;
		const second = (await (await request("/api/widgets?q=tide&sort=name&pageSize=1&page=2")).json()) as Page<Widget>;
		expect(first.items.map((widget) => widget.name)).toEqual(["Tide map"]);
		expect(second.items.map((widget) => widget.name)).toEqual(["Tide station"]);
		expect(first.totalCount).toBe(2);
	});
});

describe("images", () => {
	async function createImage(body: Record<string, unknown>): Promise<Bitmap> {
		const response = await sendJson("/api/images", "POST", body);
		expect(response.status).toBe(201);
		return (await response.json()) as Bitmap;
	}

	it("creates a blank image, and updates its pixels", async () => {
		const image = await createImage({ name: "Logo" });
		expect([image.width, image.height]).toEqual([32, 32]);
		const data = btoa(String.fromCharCode(0xff, 0x80, 0x00, 0x01));
		const response = await sendJson(`/api/images/${image.id}`, "PATCH", { width: 9, height: 2, data });
		expect(response.status).toBe(200);
		expect(((await response.json()) as Bitmap).data).toBe(data);

		const bitmap = await request(`/api/images/${image.id}/bitmap`);
		expect(bitmap.headers.get("Content-Type")).toBe("application/octet-stream");
		expect([...new Uint8Array(await bitmap.arrayBuffer())]).toEqual([0xff, 0x80, 0x00, 0x01]);
	});

	it("rejects pixels that do not match the size", async () => {
		const image = await createImage({ name: "Broken" });
		const data = btoa("\u0000");
		expect((await sendJson(`/api/images/${image.id}`, "PATCH", { width: 9, height: 2, data })).status).toBe(400);
		expect((await sendJson("/api/images", "POST", { name: "Huge", width: 800, height: 1, data })).status).toBe(400);
	});

	it("accepts full-screen portrait images within the panel dimensions", async () => {
		const data = btoa("\0".repeat((272 / 8) * 792));
		const image = await createImage({ name: "Portrait", width: 272, height: 792, data });
		expect(image).toMatchObject({ width: 272, height: 792 });
		const bitmap = await request(`/api/images/${image.id}/bitmap`);
		expect((await bitmap.arrayBuffer()).byteLength).toBe((272 / 8) * 792);
		const invalid = await sendJson("/api/images", "POST", {
			name: "Too wide",
			width: 273,
			height: 273,
			data: btoa("\0".repeat(35 * 273)),
		});
		expect(invalid.status).toBe(400);
	});

	it("puts the images that the slots choose in the screen", async () => {
		const image = await createImage({ name: "Cat" });
		await pair("aabbccdd0301");
		await sendJson("/api/devices/aabbccdd0301", "PATCH", {
			config: {
				layout: "single",
				widgets: [{ widgetId: await createWidgetFromTemplate("image"), settings: { picture: image.id } }],
			},
		});
		const screen = (await (await fetchScreen("aabbccdd0301")).json()) as DashboardScreen;
		expect(screen.slots[0]?.settings).toEqual({ picture: image.id, caption: "" });
		expect(screen.images).toEqual({ [image.id]: { width: 32, height: 32, version: image.updatedAt } });

		expect((await request(`/api/images/${image.id}`, { method: "DELETE" })).status).toBe(204);
		const after = (await (await fetchScreen("aabbccdd0301")).json()) as DashboardScreen;
		expect(after.images).toBeUndefined();
	});
});

describe("firmware", () => {
	// A form that publishes a release of the images, as the script that publishes releases sends it.
	function releaseForm(appSha256: string, images: Record<string, { offset: number; bytes: number[] }>): FormData {
		const form = new FormData();
		const parts = Object.entries(images).map(([name, { offset }]) => ({ name, offset }));
		form.append("manifest", JSON.stringify({ version: "v1.0", appSha256, notes: "First", parts }));
		for (const [name, { bytes }] of Object.entries(images)) {
			form.append(name, new Blob([new Uint8Array(bytes)]), name);
		}
		return form;
	}

	it("publishes a release, serves its images, and deletes it", async () => {
		const appSha256 = "a".repeat(64);
		const form = releaseForm(appSha256, {
			"app.bin": { offset: 0x10000, bytes: [1, 2, 3] },
			"bootloader.bin": { offset: 0, bytes: [4, 5] },
		});
		const response = await request("/api/firmware", { method: "POST", body: form });
		expect(response.status).toBe(201);
		const release = (await response.json()) as FirmwareRelease;
		expect(release).toMatchObject({ version: "v1.0", appSha256, notes: "First" });
		expect(release.parts.map((part) => [part.name, part.offset, part.size])).toEqual([
			["bootloader.bin", 0, 2],
			["app.bin", 0x10000, 3],
		]);

		const list = (await (await request("/api/firmware?q=v1.0")).json()) as Page<FirmwareRelease>;
		expect(list.items.map((item) => item.id)).toContain(release.id);
		const image = await request(`/api/firmware/${release.id}/parts/app.bin`);
		expect(image.status).toBe(200);
		expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([1, 2, 3]);
		expect((await request(`/api/firmware/${release.id}/parts/other.bin`)).status).toBe(404);

		const again = releaseForm(appSha256, { "app.bin": { offset: 0x10000, bytes: [1, 2, 3] } });
		expect((await request("/api/firmware", { method: "POST", body: again })).status).toBe(409);

		expect((await request(`/api/firmware/${release.id}`, { method: "DELETE" })).status).toBe(204);
		expect((await request(`/api/firmware/${release.id}`)).status).toBe(404);
		expect((await request(`/api/firmware/${release.id}/parts/app.bin`)).status).toBe(404);
	});

	it("rejects a release whose images are missing or outside the flash", async () => {
		const missing = releaseForm("b".repeat(64), { "app.bin": { offset: 0x10000, bytes: [1] } });
		missing.delete("app.bin");
		expect((await request("/api/firmware", { method: "POST", body: missing })).status).toBe(400);
		const outside = releaseForm("c".repeat(64), { "app.bin": { offset: 0x800000, bytes: [1] } });
		expect((await request("/api/firmware", { method: "POST", body: outside })).status).toBe(400);
		const misnamed = releaseForm("d".repeat(64), { "../app.bin": { offset: 0, bytes: [1] } });
		expect((await request("/api/firmware", { method: "POST", body: misnamed })).status).toBe(400);
		const list = (await (await request("/api/firmware")).json()) as Page<FirmwareRelease>;
		expect(list.items.filter((release) => /^[bcd]+$/.test(release.appSha256))).toEqual([]);
	});
});

describe("widget images", () => {
	async function createWidget(name: string): Promise<Widget> {
		return (await (await sendJson("/api/widgets", "POST", { name })).json()) as Widget;
	}

	async function createWidgetImage(widgetId: string, body: Record<string, unknown>): Promise<Response> {
		return sendJson(`/api/widgets/${widgetId}/images`, "POST", body);
	}

	it("adds, renames, and removes a widget's images, apart from the images that slots choose", async () => {
		const widget = await createWidget("Icons");
		const response = await createWidgetImage(widget.id, { name: "sun" });
		expect(response.status).toBe(201);
		const sun = (await response.json()) as Bitmap;
		expect([sun.width, sun.height]).toEqual([16, 16]);

		const read = (await (await request(`/api/widgets/${widget.id}`)).json()) as Widget;
		expect(read.images.map((image) => image.name)).toEqual(["sun"]);
		const shared = (await (await request("/api/images")).json()) as Page<Bitmap>;
		expect(shared.items.map((image) => image.id)).not.toContain(sun.id);
		expect((await request(`/api/images/${sun.id}`)).status).toBe(404);
		expect((await request(`/api/images/${sun.id}/bitmap`)).status).toBe(200);

		const renamed = await sendJson(`/api/widgets/${widget.id}/images/${sun.id}`, "PATCH", { name: "sun_large" });
		expect(((await renamed.json()) as Bitmap).name).toBe("sun_large");
		expect((await request(`/api/widgets/${widget.id}/images/${sun.id}`, { method: "DELETE" })).status).toBe(204);
		const after = (await (await request(`/api/widgets/${widget.id}`)).json()) as Widget;
		expect(after.images).toEqual([]);
	});

	it("rejects a name that a script cannot use, a name that is taken, and a widget that does not exist", async () => {
		const widget = await createWidget("Names");
		expect((await createWidgetImage(widget.id, { name: "Sun" })).status).toBe(400);
		expect((await createWidgetImage(widget.id, { name: "1sun" })).status).toBe(400);
		expect((await createWidgetImage(widget.id, { name: "moon" })).status).toBe(201);
		expect((await createWidgetImage(widget.id, { name: "moon" })).status).toBe(400);
		expect((await createWidgetImage("clock", { name: "moon" })).status).toBe(404);
	});

	it("gives the script its widget's images by name, and removes them with the widget", async () => {
		const widget = await createWidget("Drawn");
		const image = (await (await createWidgetImage(widget.id, { name: "logo" })).json()) as Bitmap;
		await pair("aabbccdd0401");
		await sendJson("/api/devices/aabbccdd0401", "PATCH", {
			config: { layout: "single", widgets: [{ widgetId: widget.id }] },
		});
		const screen = (await (await fetchScreen("aabbccdd0401")).json()) as DashboardScreen;
		expect(screen.slots[0]?.widgetImages).toEqual({ logo: image.id });
		expect(screen.images).toEqual({ [image.id]: { width: 16, height: 16, version: image.updatedAt } });

		expect((await request(`/api/widgets/${widget.id}`, { method: "DELETE" })).status).toBe(204);
		expect((await request(`/api/images/${image.id}/bitmap`)).status).toBe(404);
	});
});

describe("agent", () => {
	it("keeps no Claude sign-in, which only the browser keeps", async () => {
		expect((await request("/api/agent")).status).toBe(404);
		expect((await sendJson("/api/agent/credentials", "PUT", {})).status).toBe(404);
	});

	it("serves the agent's Linux image in the ranges that the Linux reads, across its parts", async () => {
		expect((await request("/api/agent/linux")).status).toBe(404);
		const image = Uint8Array.from({ length: 10 }, (_, index) => index);
		const version = await harness.installLinuxImage(image);
		expect(await (await request("/api/agent/linux")).json()).toEqual({ version, size: 10 });
		const read = async (range?: string) => {
			const response = await request(
				`/api/agent/linux/${version}`,
				range === undefined ? {} : { headers: { Range: range } },
			);
			return {
				status: response.status,
				range: response.headers.get("Content-Range"),
				bytes: [...new Uint8Array(await response.arrayBuffer())],
			};
		};
		expect(await read("bytes=3-8")).toEqual({ status: 206, range: "bytes 3-8/10", bytes: [3, 4, 5, 6, 7, 8] });
		expect(await read("bytes=8-")).toEqual({ status: 206, range: "bytes 8-9/10", bytes: [8, 9] });
		expect(await read("bytes=-3")).toEqual({ status: 206, range: "bytes 7-9/10", bytes: [7, 8, 9] });
		expect(await read()).toEqual({ status: 200, range: null, bytes: [...image] });
		expect((await read("bytes=12-")).status).toBe(416);
		expect((await request("/api/agent/linux/fedcba9876543210")).status).toBe(404);
	});

	it("opens the Wisp relay only over a WebSocket from the web app's own pages", async () => {
		const upgrade = (origin: string) => ({ headers: { Upgrade: "websocket", Origin: origin } });
		expect((await request("/api/agent/wisp/")).status).toBe(426);
		expect((await request("/api/agent/wisp/", upgrade("https://example.com"))).status).toBe(403);
		const { status, socket } = await harness.openWebSocket("/api/agent/wisp/");
		expect(status).toBe(101);
		if (socket === undefined) throw new Error("No WebSocket");
		const packets = socket.messages;
		const received = (count: number) =>
			vi.waitFor(() => {
				if (packets.length < count) throw new Error("Waiting for packets");
			});
		// NOTE: The first packet is the CONTINUE of stream 0 with the size of every stream's buffer.
		await received(1);
		expect([...(packets[0] ?? [])]).toEqual([0x03, 0, 0, 0, 0, 128, 0, 0, 0]);
		const connect = (streamId: number, host: string) => {
			const hostname = new TextEncoder().encode(host);
			const bytes = new Uint8Array(8 + hostname.length);
			const view = new DataView(bytes.buffer);
			view.setUint8(0, 0x01);
			view.setUint32(1, streamId, true);
			view.setUint8(5, 0x01);
			view.setUint16(6, 443, true);
			bytes.set(hostname, 8);
			socket.send(bytes);
		};
		connect(7, "127.0.0.1");
		await received(2);
		expect([...(packets[1] ?? [])]).toEqual([0x04, 7, 0, 0, 0, 0x48]);
		socket.close();
	});

	it("keeps the Wisp relay from this machine and private networks", () => {
		for (const host of [
			"localhost",
			"a.localhost",
			"127.0.0.1",
			"10.1.2.3",
			"172.16.0.1",
			"192.168.1.1",
			"[::1]",
			"fd00::1",
		]) {
			expect(isBlockedHost(host)).toBe(true);
		}
		for (const host of ["api.anthropic.com", "8.8.8.8", "172.32.0.1", "2606:4700::1"]) {
			expect(isBlockedHost(host)).toBe(false);
		}
	});

	it("opens a widget's agent only over a WebSocket, only for an agent and a widget that exist", async () => {
		const response = await sendJson("/api/widgets", "POST", { name: "Agent" });
		const widget = (await response.json()) as Widget;
		const upgrade = { headers: { Upgrade: "websocket" } };
		expect((await request(`/api/widgets/${widget.id}/agents/codex`)).status).toBe(426);
		expect((await request(`/api/widgets/${widget.id}/agents/gemini`, upgrade)).status).toBe(404);
		expect((await request("/api/widgets/00000000-0000-4000-8000-000000000000/agents/claude", upgrade)).status).toBe(
			404,
		);
	});
});
