import useSWR, { mutate } from "swr";
import type { AgentKind } from "../../shared/agent-server-protocol.ts";
import {
	type Bitmap,
	type BitmapUpdate,
	type Device,
	type DeviceUpdate,
	type FirmwareRelease,
	MAX_PAGE_SIZE,
	type Page,
	type Widget,
	type WidgetUpdate,
} from "../../shared/api.ts";
import { isValidTimeZone } from "../../shared/time-zone.ts";
import type { WidgetDefinition } from "../../shared/widget-definition.ts";

// What the API answers for a failure.
interface ApiError {
	error?: string;
}

export class ApiRequestError extends Error {
	override readonly name = "ApiRequestError";
}

// Sends a request to the API at `path`, the part after "/api", such as "/devices?page=2", and answers its response,
// which went through. A read's path is also its key in SWR's cache, so that every component that reads the same path
// shares one request and its answer.
export async function request(path: string, init?: RequestInit): Promise<Response> {
	const response = await fetch(`/api${path}`, init);
	if (!response.ok) {
		const body = (await response.json().catch(() => null)) as ApiError | null;
		throw new ApiRequestError(body?.error ?? `${response.status} ${response.statusText}`);
	}
	return response;
}

// Reads or writes the API at `path`, and answers the JSON of its response.
export async function requestJson<Result>(path: string, init?: RequestInit): Promise<Result> {
	const response = await request(path, init);
	return (response.status === 204 || response.status === 202 ? undefined : await response.json()) as Result;
}

// A request that sends `body` as JSON.
export function jsonRequest(method: "POST" | "PUT" | "PATCH", body: unknown): RequestInit {
	return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export function queryString(parameters: Record<string, string | undefined>): string {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(parameters)) if (value !== undefined) query.set(key, value);
	const text = query.toString();
	return text.length === 0 ? "" : `?${text}`;
}

// What to show for a failure, which can be anything that was thrown.
export function errorMessage(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

// Reads again what the components on the page show of `path`: the path itself, with any query, and the paths below
// it, such as a list and its items. Settles once they are read.
export function refreshAll(path: string): Promise<unknown> {
	return mutate(
		(key) => typeof key === "string" && (key === path || key.startsWith(`${path}?`) || key.startsWith(`${path}/`)),
	);
}

const DEVICES_KEY = "/devices";

// How often devices are read again, so that their status follows their fetches without reloading.
export const DEVICE_POLL_INTERVAL_MS = 10_000;

export function useDevice(deviceId: string) {
	return useSWR<Device>(`${DEVICES_KEY}/${deviceId}`, requestJson, { refreshInterval: DEVICE_POLL_INTERVAL_MS });
}

// The paired devices, enough to tell which show a widget.
export function useAllDevices() {
	return useSWR<Page<Device>>(`${DEVICES_KEY}?pageSize=${MAX_PAGE_SIZE}`, requestJson);
}

export async function pairDevice(code: string): Promise<Device> {
	const device = await requestJson<Device>(`${DEVICES_KEY}/pair`, jsonRequest("POST", { code }));
	await refreshAll(DEVICES_KEY);
	return device;
}

// Pairs a device whose ID was read over BLE.
export async function claimDevice(deviceId: string, name: string): Promise<Device> {
	const device = await requestJson<Device>(`${DEVICES_KEY}/claim`, jsonRequest("POST", { deviceId, name }));
	await refreshAll(DEVICES_KEY);
	return device;
}

export async function updateDevice(deviceId: string, update: DeviceUpdate): Promise<Device> {
	const device = await requestJson<Device>(`${DEVICES_KEY}/${deviceId}`, jsonRequest("PATCH", update));
	await refreshAll(DEVICES_KEY);
	return device;
}

// Unpairs the device, which then shows a pairing code again.
export async function forgetDevice(deviceId: string): Promise<void> {
	await request(`${DEVICES_KEY}/${deviceId}`, { method: "DELETE" });
	await refreshAll(DEVICES_KEY);
}

const FIRMWARE_KEY = "/firmware";

export function useFirmwareRelease(releaseId: string) {
	return useSWR<FirmwareRelease>(`${FIRMWARE_KEY}/${releaseId}`, requestJson);
}

// The release published last, or null when there is none.
export function useLatestFirmwareRelease() {
	const { data, error } = useSWR<Page<FirmwareRelease>>(`${FIRMWARE_KEY}?pageSize=1`, requestJson);
	return { release: data === undefined ? undefined : (data.items[0] ?? null), error };
}

export async function deleteFirmwareRelease(releaseId: string): Promise<void> {
	await request(`${FIRMWARE_KEY}/${releaseId}`, { method: "DELETE" });
	await refreshAll(FIRMWARE_KEY);
}

// The bytes of an image of the release.
export async function readFirmwarePart(releaseId: string, name: string): Promise<Uint8Array> {
	const response = await request(`${FIRMWARE_KEY}/${releaseId}/parts/${encodeURIComponent(name)}`);
	return new Uint8Array(await response.arrayBuffer());
}

const WIDGETS_KEY = "/widgets";

export function useWidget(widgetId: string) {
	return useSWR<Widget>(`${WIDGETS_KEY}/${widgetId}`, requestJson);
}

// The custom widgets, enough to pick one for a slot.
export function useAllWidgets() {
	return useSWR<Page<Widget>>(`${WIDGETS_KEY}?sort=name&pageSize=${MAX_PAGE_SIZE}`, requestJson);
}

// Creates a widget with the script and its definition, or with a template when there is none.
export async function createWidget(
	name: string,
	source?: { script: string; definition: WidgetDefinition },
): Promise<Widget> {
	const widget = await requestJson<Widget>(WIDGETS_KEY, jsonRequest("POST", { name, ...source }));
	await refreshAll(WIDGETS_KEY);
	return widget;
}

export async function updateWidget(widgetId: string, update: WidgetUpdate): Promise<Widget> {
	const widget = await requestJson<Widget>(`${WIDGETS_KEY}/${widgetId}`, jsonRequest("PATCH", update));
	await refreshAll(WIDGETS_KEY);
	return widget;
}

export async function deleteWidget(widgetId: string): Promise<void> {
	await request(`${WIDGETS_KEY}/${widgetId}`, { method: "DELETE" });
	await refreshAll(WIDGETS_KEY);
}

// Adds an image to the widget, with the pixels or blank.
export async function createWidgetImage(
	widgetId: string,
	name: string,
	pixels?: { width: number; height: number; data: string },
): Promise<Bitmap> {
	const image = await requestJson<Bitmap>(
		`${WIDGETS_KEY}/${widgetId}/images`,
		jsonRequest("POST", { name, ...pixels }),
	);
	await refreshAll(WIDGETS_KEY);
	return image;
}

export async function updateWidgetImage(widgetId: string, imageId: string, update: BitmapUpdate): Promise<Bitmap> {
	const image = await requestJson<Bitmap>(`${WIDGETS_KEY}/${widgetId}/images/${imageId}`, jsonRequest("PATCH", update));
	await refreshAll(WIDGETS_KEY);
	return image;
}

export async function deleteWidgetImage(widgetId: string, imageId: string): Promise<void> {
	await request(`${WIDGETS_KEY}/${widgetId}/images/${imageId}`, { method: "DELETE" });
	await refreshAll(WIDGETS_KEY);
}

const IMAGES_KEY = "/images";

export function useImage(imageId: string) {
	return useSWR<Bitmap>(`${IMAGES_KEY}/${imageId}`, requestJson);
}

// The images, enough to pick one for a parameter and to draw them in the previews.
export function useAllImages() {
	return useSWR<Page<Bitmap>>(`${IMAGES_KEY}?sort=name&pageSize=${MAX_PAGE_SIZE}`, requestJson);
}

// Creates an image with the pixels, or a blank one when there are none.
export async function createImage(
	name: string,
	pixels?: { width: number; height: number; data: string },
): Promise<Bitmap> {
	const image = await requestJson<Bitmap>(IMAGES_KEY, jsonRequest("POST", { name, ...pixels }));
	await refreshAll(IMAGES_KEY);
	return image;
}

export async function updateImage(imageId: string, update: BitmapUpdate): Promise<Bitmap> {
	const image = await requestJson<Bitmap>(`${IMAGES_KEY}/${imageId}`, jsonRequest("PATCH", update));
	await refreshAll(IMAGES_KEY);
	return image;
}

export async function deleteImage(imageId: string): Promise<void> {
	await request(`${IMAGES_KEY}/${imageId}`, { method: "DELETE" });
	await refreshAll(IMAGES_KEY);
}

// Reads the widgets again, such as after the agent changed one.
export function refreshWidgets(): Promise<unknown> {
	return refreshAll(WIDGETS_KEY);
}

function webSocketUrl(path: string): string {
	const url = new URL(`/api${path}`, window.location.href);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return url.href;
}

// The WebSocket URL of the widget's agent, which has the conversation.
export function widgetAgentUrl(widgetId: string, kind: AgentKind): string {
	return webSocketUrl(`${WIDGETS_KEY}/${widgetId}/agents/${kind}`);
}

export interface Place {
	name: string;
	detail: string;
	latitude: number;
	longitude: number;
	timeZone?: string;
}

// Searches places by name with the Open-Meteo geocoding API.
export async function searchPlaces(query: string): Promise<Place[]> {
	const language = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query) ? "ja" : "en";
	// Open-Meteo matches two characters exactly, so 大阪 alone misses 大阪市.
	const names = /^\p{Script=Han}{2}$/u.test(query) ? [query === "東京" ? "東京都" : `${query}市`, query] : [query];
	const results = await Promise.all(names.map((name) => fetchPlaces(name, language)));
	const places = new Map<string, Place>();
	for (const place of results.flat()) places.set(`${place.latitude},${place.longitude}`, place);
	return [...places.values()];
}

async function fetchPlaces(query: string, language: string): Promise<Place[]> {
	const parameters = new URLSearchParams({ name: query, count: "8", language, format: "json" });
	const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${parameters}`);
	if (!response.ok) throw new Error(`Searching places failed (${response.status})`);
	const body = (await response.json()) as {
		results?: {
			name: string;
			admin1?: string;
			country?: string;
			latitude: number;
			longitude: number;
			timezone?: string;
		}[];
	};
	return (body.results ?? []).map((result) => ({
		name: result.name,
		detail: [result.admin1, result.country].filter(Boolean).join(", "),
		latitude: result.latitude,
		longitude: result.longitude,
		timeZone: result.timezone && isValidTimeZone(result.timezone) ? result.timezone : undefined,
	}));
}
