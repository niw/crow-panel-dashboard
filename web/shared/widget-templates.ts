// The widgets that a new widget can start from, as files that a widget's Export saves, so that an exported widget
// can be added as one. test/screen.test.ts checks that each definition is the one that its script declares.

import { parseWidgetFile, type WidgetFile } from "./widget-file.ts";
import clockFile from "./widget-templates/clock.json?raw";
import imageFile from "./widget-templates/image.json?raw";
import textFile from "./widget-templates/text.json?raw";
import weatherFile from "./widget-templates/weather.json?raw";

export interface WidgetTemplate {
	id: string;
	file: WidgetFile;
}

export const WIDGET_TEMPLATES: readonly WidgetTemplate[] = [
	{ id: "clock", file: parseWidgetFile(clockFile) },
	{ id: "weather", file: parseWidgetFile(weatherFile) },
	{ id: "text", file: parseWidgetFile(textFile) },
	{ id: "image", file: parseWidgetFile(imageFile) },
];

export function findWidgetTemplate(id: string): WidgetTemplate | undefined {
	return WIDGET_TEMPLATES.find((template) => template.id === id);
}
