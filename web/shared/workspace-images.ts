// The images of a widget in the agent's workspace: a PBM file for each in images/, named by the image's name. The
// agent server writes and reads them, and check-widget draws the widget with them.

import type { WidgetImageFile } from "./agent-server-protocol.ts";
import { MAX_WIDGET_IMAGES, WIDGET_IMAGE_NAME_PATTERN } from "./api.ts";
import { encodeBase64 } from "./bitmap.ts";
import { decodePbm } from "./pbm.ts";

export const IMAGE_EXTENSION = ".pbm";

export interface WorkspaceImages {
	images: WidgetImageFile[];
	// What is wrong with the files, such as a name that a script cannot use.
	errors: string[];
}

// The images in the files of the images directory, in the order of their names.
export function readWorkspaceImages(files: readonly { name: string; bytes: Uint8Array }[]): WorkspaceImages {
	const images: WidgetImageFile[] = [];
	const errors: string[] = [];
	for (const file of [...files].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))) {
		if (!file.name.endsWith(IMAGE_EXTENSION)) {
			errors.push(`images/${file.name}: an image is a PBM file named <name>${IMAGE_EXTENSION}`);
			continue;
		}
		const name = file.name.slice(0, -IMAGE_EXTENSION.length);
		if (!WIDGET_IMAGE_NAME_PATTERN.test(name)) {
			errors.push(
				`images/${file.name}: a name starts with a lowercase letter, followed by lowercase letters, digits, or underscores, up to 40 characters`,
			);
			continue;
		}
		const bitmap = decodePbm(file.bytes);
		if (typeof bitmap === "string") {
			errors.push(`images/${file.name}: ${bitmap}`);
			continue;
		}
		images.push({ name, width: bitmap.width, height: bitmap.height, data: encodeBase64(bitmap.pixels) });
	}
	if (images.length > MAX_WIDGET_IMAGES) {
		errors.push(`images: a widget has at most ${MAX_WIDGET_IMAGES} images`);
	}
	return { images, errors };
}
