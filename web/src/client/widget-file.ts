// A widget as a JSON file, which keeps a copy of it outside the server and makes it again from the copy.

import type { Widget } from "../../shared/api.ts";
import { parseWidgetFile, type WidgetFile } from "../../shared/widget-file.ts";
import { createWidget, createWidgetImage, deleteWidget } from "./api.ts";

// Downloads the widget's name, script, definition, and images as a JSON file named for it.
export function exportWidget(widget: Widget): void {
	const file: WidgetFile = {
		name: widget.name,
		script: widget.script,
		definition: widget.definition,
		images: widget.images.map(({ name, width, height, data }) => ({ name, width, height, data })),
	};
	const blob = new Blob([`${JSON.stringify(file, null, "\t")}\n`], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `${widget.name.replace(/[\\/:*?"<>|]/g, "-")}.json`;
	link.click();
	URL.revokeObjectURL(url);
}

// Creates a widget from an exported file.
export async function importWidget(file: File): Promise<Widget> {
	return createWidgetFromFile(parseWidgetFile(await file.text()));
}

// Creates a widget from a widget file, with its name or another. A widget that fails partway, such as on one of its
// images, is deleted.
export async function createWidgetFromFile(file: WidgetFile, name = file.name): Promise<Widget> {
	const widget = await createWidget(name, { script: file.script, definition: file.definition });
	try {
		for (const image of file.images) {
			await createWidgetImage(widget.id, image.name, {
				width: image.width,
				height: image.height,
				data: image.data,
			});
		}
	} catch (error) {
		await deleteWidget(widget.id).catch(() => undefined);
		throw error;
	}
	return widget;
}
