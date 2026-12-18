// A widget as a JSON file, which keeps a copy of a widget outside the server, and which a template is.

import type { WidgetDefinition } from "./widget-definition.ts";

export interface WidgetFile {
	name: string;
	script: string;
	definition: WidgetDefinition;
	images: { name: string; width: number; height: number; data: string }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Reads the fields of a widget file. The server checks their values as it creates the widget.
export function parseWidgetFile(text: string): WidgetFile {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new Error("The file is not JSON");
	}
	if (
		!isRecord(json) ||
		typeof json.name !== "string" ||
		typeof json.script !== "string" ||
		!isRecord(json.definition) ||
		!Array.isArray(json.images)
	) {
		throw new Error("The file is not an exported widget");
	}
	const images = json.images.map((image: unknown) => {
		if (
			!isRecord(image) ||
			typeof image.name !== "string" ||
			typeof image.width !== "number" ||
			typeof image.height !== "number" ||
			typeof image.data !== "string"
		) {
			throw new Error("The file has an invalid image");
		}
		return { name: image.name, width: image.width, height: image.height, data: image.data };
	});
	return {
		name: json.name,
		script: json.script,
		definition: json.definition as unknown as WidgetDefinition,
		images,
	};
}
