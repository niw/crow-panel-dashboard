// What a widget takes: the parameters that each slot sets, the data that the device loads for it, and how often it
// is drawn again. A widget's script declares them in its global `widget` table, such as:
//
//   widget = {
//     update = 60,
//     parameters = {
//       { name = "location", type = "location", label = "Location" },
//       { name = "show_forecast", type = "boolean", label = "Show the forecast", default = true },
//     },
//     data = {
//       weather = {
//         url = "https://api.open-meteo.com/v1/forecast?latitude={location.latitude}&longitude={location.longitude}",
//         refresh = 900,
//       },
//     },
//   }
//
// The script's render gets each parameter's value in `settings`, and in `data` the JSON that the device fetches
// from each data's URL, as a table. The device fetches the data itself every `refresh` seconds, so that it does
// not need the server to show it. A URL takes the settings' values in braces, such as {location.latitude}, or is a
// function that the device calls with the settings to make it, such as for an area around a location:
//
//   url = function(settings)
//     local latitude, longitude = settings.location.latitude, settings.location.longitude
//     return string.format("https://example.org/?south=%.4f&north=%.4f", latitude - 0.5, latitude + 0.5)
//   end,
//
// The device draws the widget again every `update` seconds, at the boundaries of the local time, such as at the start
// of each minute for 60 or at midnight for 86400. A widget without it is drawn again only when its settings or its
// data change.

import { BITMAP_ID_PATTERN } from "./bitmap.ts";
import type { ScriptValue } from "./script-value.ts";
import { isValidTimeZone } from "./time-zone.ts";

export const PARAMETER_TYPES = [
	"string",
	"text",
	"number",
	"boolean",
	"choice",
	"time_zone",
	"location",
	"image",
] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];

export interface ChoiceOption {
	value: string;
	label: string;
}

export interface Location {
	name: string;
	latitude: number;
	longitude: number;
	time_zone?: string;
}

interface BaseParameter {
	// The key of the value in `settings`, such as "show_forecast".
	name: string;
	label: string;
}

export interface StringParameter extends BaseParameter {
	type: "string" | "text";
	default: string;
	maxLength: number;
}

export interface NumberParameter extends BaseParameter {
	type: "number";
	default: number;
	minimum: number;
	maximum: number;
	step: number;
}

export interface BooleanParameter extends BaseParameter {
	type: "boolean";
	default: boolean;
}

export interface ChoiceParameter extends BaseParameter {
	type: "choice";
	default: string;
	options: ChoiceOption[];
}

// An IANA time zone name, or an empty string for the device's time zone.
export interface TimeZoneParameter extends BaseParameter {
	type: "time_zone";
	default: string;
	setsTime?: boolean;
}

// Locations entered by coordinates may have no known time zone.
export interface LocationParameter extends BaseParameter {
	type: "location";
	default: Location;
}

// One of the images, which the settings have as its ID, or an empty string for none.
export interface ImageParameter extends BaseParameter {
	type: "image";
	default: "";
}

export type Parameter =
	| StringParameter
	| NumberParameter
	| BooleanParameter
	| ChoiceParameter
	| TimeZoneParameter
	| LocationParameter
	| ImageParameter;

export type DataFormat = "json" | "xml";

// A document that the device fetches from a URL.
export interface DataDefinition {
	// The key of the value in `data`, such as "weather".
	name: string;
	// The URL, which takes the values of the settings in braces, such as {location.latitude}, or none when the
	// script's function makes it from the settings.
	url?: string;
	// How often the device fetches it, in seconds.
	refresh: number;
	// JSON is the default for both new and previously saved definitions.
	format?: DataFormat;
}

export interface WidgetDefinition {
	// Seconds between the times that the device draws the widget again, or 0 for never.
	update: number;
	parameters: Parameter[];
	data: DataDefinition[];
}

export const EMPTY_DEFINITION: WidgetDefinition = { update: 0, parameters: [], data: [] };

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const MAX_PARAMETERS = 16;
const MAX_OPTIONS = 32;
const MAX_LABEL_LENGTH = 60;
const DEFAULT_MAX_LENGTH = 500;
const MAX_STRING_LENGTH = 2000;
const NUMBER_LIMIT = 1e9;
const MAX_URL_LENGTH = 1000;
export const MINIMUM_DATA_REFRESH_SECONDS = 5 * 60;
export const MINIMUM_UPDATE_SECONDS = 5;
const MAXIMUM_UPDATE_SECONDS = 24 * 60 * 60;
const MAXIMUM_DATA_REFRESH_SECONDS = 24 * 60 * 60;
const DEFAULT_DATA_REFRESH_SECONDS = 15 * 60;

export const DEFAULT_LOCATION: Location = {
	name: "Tokyo",
	latitude: 35.6812,
	longitude: 139.7671,
	time_zone: "Asia/Tokyo",
};

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

// A Lua sequence comes as an array, or as an object with keys 1, 2, and so on.
function asList(value: unknown): unknown[] {
	if (Array.isArray(value)) {
		return value;
	}
	const record = asRecord(value);
	const items: unknown[] = [];
	for (let index = 1; String(index) in record; index++) {
		items.push(record[String(index)]);
	}
	return items;
}

function asFiniteNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= NUMBER_LIMIT ? value : fallback;
}

function labelOf(record: Record<string, unknown>, name: string): string {
	return typeof record.label === "string" && record.label.trim() !== ""
		? record.label.trim().slice(0, MAX_LABEL_LENGTH)
		: name;
}

export function normalizeLocation(value: unknown, fallback: Location): Location {
	const record = asRecord(value);
	const latitude = record.latitude;
	const longitude = record.longitude;
	if (typeof latitude !== "number" || typeof longitude !== "number") {
		return fallback;
	}
	return {
		name: typeof record.name === "string" ? record.name.slice(0, MAX_LABEL_LENGTH) : "",
		latitude: Math.min(Math.max(latitude, -90), 90),
		longitude: Math.min(Math.max(longitude, -180), 180),
		...(typeof record.time_zone === "string" && isValidTimeZone(record.time_zone)
			? { time_zone: record.time_zone }
			: {}),
	};
}

function normalizeParameter(input: unknown): Parameter | string {
	const record = asRecord(input);
	const name = record.name;
	if (typeof name !== "string" || !NAME_PATTERN.test(name)) {
		return `invalid parameter name '${String(name)}'`;
	}
	const label = labelOf(record, name);
	switch (record.type) {
		case "string":
		case "text": {
			const maxLength = Math.round(asFiniteNumber(record.max_length ?? record.maxLength, DEFAULT_MAX_LENGTH));
			const limit = Math.min(Math.max(maxLength, 1), MAX_STRING_LENGTH);
			const fallback = typeof record.default === "string" ? record.default.slice(0, limit) : "";
			return { name, label, type: record.type, default: fallback, maxLength: limit };
		}
		case "number": {
			const minimum = asFiniteNumber(record.minimum, -NUMBER_LIMIT);
			const maximum = Math.max(asFiniteNumber(record.maximum, NUMBER_LIMIT), minimum);
			const step = asFiniteNumber(record.step, 1);
			const fallback = Math.min(Math.max(asFiniteNumber(record.default, Math.max(minimum, 0)), minimum), maximum);
			return { name, label, type: "number", default: fallback, minimum, maximum, step: step > 0 ? step : 1 };
		}
		case "boolean":
			return { name, label, type: "boolean", default: record.default === true };
		case "choice": {
			const options: ChoiceOption[] = [];
			for (const option of asList(record.options).slice(0, MAX_OPTIONS)) {
				const optionRecord = asRecord(option);
				const value = typeof option === "string" ? option : optionRecord.value;
				if (typeof value === "string" && value !== "") {
					options.push({ value, label: labelOf(optionRecord, value) });
				}
			}
			if (options.length === 0) {
				return `choice parameter '${name}' has no options`;
			}
			const fallback = options.find((option) => option.value === record.default)?.value ?? options[0]?.value;
			return { name, label, type: "choice", default: fallback ?? "", options };
		}
		case "time_zone": {
			const fallback = typeof record.default === "string" && isValidTimeZone(record.default) ? record.default : "";
			const setsTime = record.sets_time ?? record.setsTime;
			return { name, label, type: "time_zone", default: fallback, ...(setsTime === false ? { setsTime: false } : {}) };
		}
		case "location":
			return { name, label, type: "location", default: normalizeLocation(record.default, DEFAULT_LOCATION) };
		case "image":
			return { name, label, type: "image", default: "" };
		default:
			return `parameter '${name}' has an unknown type '${String(record.type)}'`;
	}
}

// Whether the URL is one that the device fetches, as is_data_url in firmware/main/script.c.
export function isDataUrl(url: unknown): url is string {
	return typeof url === "string" && url.length <= MAX_URL_LENGTH && /^https?:\/\/[^\s]+$/.test(url);
}

export function dataUrlError(name: string): string {
	return `data '${name}' needs an http or https URL`;
}

// NOTE: A function that makes the URL comes from Lua, and is stored as no URL.
function normalizeData(name: string, input: unknown, isStored: boolean): DataDefinition | string {
	if (!NAME_PATTERN.test(name)) {
		return `invalid data name '${name}'`;
	}
	const record = asRecord(input);
	const url = record.url;
	const isFunction = typeof url === "function" || (isStored && url === undefined);
	if (!isFunction && !isDataUrl(url)) {
		return dataUrlError(name);
	}
	const format = record.format;
	if (format !== undefined && format !== "json" && format !== "xml") {
		return `data '${name}' format must be 'json' or 'xml'`;
	}
	const refresh = Math.round(asFiniteNumber(record.refresh, DEFAULT_DATA_REFRESH_SECONDS));
	return {
		name,
		...(isFunction ? {} : { url }),
		refresh: Math.min(Math.max(refresh, MINIMUM_DATA_REFRESH_SECONDS), MAXIMUM_DATA_REFRESH_SECONDS),
		...(format === undefined ? {} : { format }),
	};
}

// Reads a widget's definition, such as the `widget` table of its script. Returns the definition and what was wrong
// with it, which is left out of the definition.
export function normalizeDefinition(input: unknown): { definition: WidgetDefinition; errors: string[] } {
	const record = asRecord(input);
	const errors: string[] = [];
	const parameters: Parameter[] = [];
	for (const item of asList(record.parameters).slice(0, MAX_PARAMETERS)) {
		const parameter = normalizeParameter(item);
		if (typeof parameter === "string") {
			errors.push(parameter);
		} else if (parameters.some((existing) => existing.name === parameter.name)) {
			errors.push(`parameter '${parameter.name}' is declared twice`);
		} else {
			parameters.push(parameter);
		}
	}
	const data: DataDefinition[] = [];
	const dataInput = record.data;
	// NOTE: Data is a table by name in Lua, and a list with names once it is stored.
	const isStored = Array.isArray(dataInput);
	const dataEntries = isStored
		? dataInput.map((item): [string, unknown] => [String(asRecord(item).name), item])
		: Object.entries(asRecord(dataInput));
	for (const [name, item] of dataEntries.slice(0, MAX_PARAMETERS)) {
		const entry = normalizeData(name, item, isStored);
		if (typeof entry === "string") {
			errors.push(entry);
		} else {
			data.push(entry);
		}
	}
	let update = 0;
	// NOTE: A stored definition has 0 for a widget without `update`, which is not an interval.
	if (record.update !== undefined && record.update !== 0) {
		const value = record.update;
		if (
			typeof value !== "number" ||
			!Number.isInteger(value) ||
			value < MINIMUM_UPDATE_SECONDS ||
			value > MAXIMUM_UPDATE_SECONDS
		) {
			errors.push(`update must be whole seconds from ${MINIMUM_UPDATE_SECONDS} to ${MAXIMUM_UPDATE_SECONDS}`);
		} else {
			update = value;
		}
	}
	return { definition: { update, parameters, data }, errors };
}

// The settings that a script gets: each parameter's value from the slot's settings when it is valid, or its default.
export function resolveSettings(
	definition: WidgetDefinition,
	settings: { readonly [key: string]: unknown },
): { [key: string]: ScriptValue } {
	const resolved: { [key: string]: ScriptValue } = {};
	for (const parameter of definition.parameters) {
		const value = settings[parameter.name];
		switch (parameter.type) {
			case "string":
			case "text":
				resolved[parameter.name] = typeof value === "string" ? value.slice(0, parameter.maxLength) : parameter.default;
				break;
			case "number":
				resolved[parameter.name] =
					typeof value === "number" && Number.isFinite(value)
						? Math.min(Math.max(value, parameter.minimum), parameter.maximum)
						: parameter.default;
				break;
			case "boolean":
				resolved[parameter.name] = typeof value === "boolean" ? value : parameter.default;
				break;
			case "choice":
				resolved[parameter.name] = parameter.options.some((option) => option.value === value)
					? (value as string)
					: parameter.default;
				break;
			case "time_zone":
				resolved[parameter.name] =
					typeof value === "string" && (value === "" || isValidTimeZone(value)) ? value : parameter.default;
				break;
			case "location":
				resolved[parameter.name] = { ...normalizeLocation(value, parameter.default) };
				break;
			case "image":
				resolved[parameter.name] = typeof value === "string" && BITMAP_ID_PATTERN.test(value) ? value : "";
				break;
		}
	}
	return resolved;
}

// The IDs of the images that the settings choose.
export function settingsBitmapIds(
	definition: WidgetDefinition,
	settings: { readonly [key: string]: ScriptValue },
): string[] {
	return definition.parameters.flatMap((parameter) => {
		const value = settings[parameter.name];
		return parameter.type === "image" && typeof value === "string" && value !== "" ? [value] : [];
	});
}

// A world clock can take several zones while measuring day differences from the device's local time.
export function slotTimeZone(definition: WidgetDefinition, settings: { readonly [key: string]: ScriptValue }): string {
	const parameter = definition.parameters.find(
		(candidate) => candidate.type === "time_zone" && candidate.setsTime !== false,
	);
	const value = parameter === undefined ? "" : settings[parameter.name];
	return typeof value === "string" ? value : "";
}

function valueAt(settings: { readonly [key: string]: ScriptValue }, path: string): ScriptValue | undefined {
	let value: ScriptValue | undefined = settings;
	for (const key of path.split(".")) {
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return undefined;
		}
		value = value[key];
	}
	return value;
}

// The URL with the values of the settings in place of their names in braces, such as {location.latitude}.
// A name that the settings do not have becomes empty.
export function resolveUrl(url: string, settings: { readonly [key: string]: ScriptValue }): string {
	return url.replace(/\{([A-Za-z0-9_.]+)\}/g, (_, path: string) => {
		const value = valueAt(settings, path);
		return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
			? encodeURIComponent(String(value))
			: "";
	});
}
