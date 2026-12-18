import { DISPLAY_ORIENTATIONS, type DisplayOrientation } from "./canvas.ts";
import { isLayoutId, LAYOUTS, type LayoutId } from "./layouts.ts";
import type { ScriptValue } from "./script-value.ts";
import { isValidTimeZone } from "./time-zone.ts";

// The widget of a slot, with the values of its parameters by their names. The values are
// checked against the widget's definition when the screen is built, so that they follow changes of the widget.
export interface WidgetConfig {
	// The ID of the widget, or an empty string for an empty slot.
	widgetId: string;
	settings: { [key: string]: ScriptValue };
}

export const EMPTY_WIDGET_ID = "";
export const WIDGET_ID_PATTERN = /^[0-9a-z-]{1,64}$/;

export interface DeviceConfig {
	// IANA time zone name such as "Asia/Tokyo", or "UTC".
	timeZone: string;
	orientation: DisplayOrientation;
	layout: LayoutId;
	// One widget for each slot of the layout.
	widgets: WidgetConfig[];
}

const MAX_SETTINGS = 16;
const MAX_SETTING_DEPTH = 3;
const MAX_SETTING_STRING_LENGTH = 2000;

export function emptyWidgetConfig(): WidgetConfig {
	return { widgetId: EMPTY_WIDGET_ID, settings: {} };
}

export function defaultDeviceConfig(): DeviceConfig {
	return {
		timeZone: "UTC",
		orientation: "landscape",
		layout: "main-side",
		widgets: [emptyWidgetConfig(), emptyWidgetConfig()],
	};
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

// Keeps the values that a script can get, such as a location's {name, latitude, longitude}, and drops the rest.
function normalizeSettingValue(value: unknown, depth: number): ScriptValue | undefined {
	if (typeof value === "string") {
		return value.slice(0, MAX_SETTING_STRING_LENGTH);
	}
	if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
		return value;
	}
	if (depth >= MAX_SETTING_DEPTH || typeof value !== "object" || value === null) {
		return undefined;
	}
	if (Array.isArray(value)) {
		return value
			.map((item) => normalizeSettingValue(item, depth + 1))
			.filter((item): item is ScriptValue => item !== undefined);
	}
	const result: { [key: string]: ScriptValue } = {};
	for (const [key, item] of Object.entries(value).slice(0, MAX_SETTINGS)) {
		const normalized = normalizeSettingValue(item, depth + 1);
		if (normalized !== undefined) {
			result[key] = normalized;
		}
	}
	return result;
}

// Returns a valid slot. The settings are checked against the widget's definition later.
export function normalizeWidgetConfig(input: unknown): WidgetConfig {
	const record = asRecord(input);
	const widgetId = record.widgetId;
	if (typeof widgetId !== "string" || !WIDGET_ID_PATTERN.test(widgetId)) {
		return emptyWidgetConfig();
	}
	const settings = normalizeSettingValue(record.settings, 0);
	return {
		widgetId,
		settings: typeof settings === "object" && !Array.isArray(settings) ? settings : {},
	};
}

// Returns a valid device config, filling missing or invalid fields with the defaults.
export function normalizeDeviceConfig(input: unknown): DeviceConfig {
	const record = asRecord(input);
	const defaults = defaultDeviceConfig();
	const timeZone =
		typeof record.timeZone === "string" && isValidTimeZone(record.timeZone) ? record.timeZone : defaults.timeZone;
	const layout = isLayoutId(record.layout) ? record.layout : defaults.layout;
	const orientation = DISPLAY_ORIENTATIONS.find((value) => value === record.orientation) ?? defaults.orientation;
	const inputWidgets = Array.isArray(record.widgets) ? record.widgets : [];
	const widgets = LAYOUTS[layout].slots.map((_, index) => normalizeWidgetConfig(inputWidgets[index]));
	return { timeZone, orientation, layout, widgets };
}
