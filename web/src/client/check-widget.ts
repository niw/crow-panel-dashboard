// check-widget, which the agent runs to see whether the widget works and how it looks: a command of the agent's Linux
// that this page serves. It draws the widget in every size of slot with its default settings, its images, and the
// data that it fetches, as the device does, and writes the drawings as PNG files beside the script.
// Usage: check-widget [--json] [widget.lua], with the images in images/ beside the script. With --json, it prints the
// definition and the problems as JSON, for the agent server, which saves the widget when there are none.
// NOTE: The page draws with the web app's own Lua renderer, since Node.js on the guest's emulated CPU takes seconds to
// do the same.

import type { HostCommand } from "unkernel/web";
import { MAX_SCRIPT_LENGTH } from "../../shared/api.ts";
import type { BitmapPixels } from "../../shared/bitmap.ts";
import { decodeBase64 } from "../../shared/bitmap.ts";
import { layoutSlotSizes } from "../../shared/layouts.ts";
import { buildSlot, type DashboardScreen } from "../../shared/screen.ts";
import type { WidgetDefinition } from "../../shared/widget-definition.ts";
import { readWorkspaceImages, type WorkspaceImages } from "../../shared/workspace-images.ts";
import { listLinuxFiles, readLinuxFile, writeLinuxFile } from "./agent-linux.ts";
import { loadScreenData, readDefinitionWithLua, renderWithLua, resolveSlotUrlsWithLua } from "./lua-renderer.ts";
import { encodePng } from "./png.ts";

const SCRIPT_FILE = "widget.lua";
const IMAGES_DIR = "images";
const PREVIEW_DIR = "previews";

interface SlotCheck {
	// Such as "264x272".
	size: string;
	// The layouts that have slots of the size.
	layouts: string[];
	file: string;
	error?: string;
}

interface CheckResult {
	definition: WidgetDefinition;
	// The URL of each data with the default settings, including the ones that the script makes, or none when the
	// script fails to make it.
	dataUrls: { name: string; url?: string }[];
	// What is wrong with the definition, or the error of the script when it does not run.
	definitionErrors: string[];
	// What is wrong with the files of the images.
	imageErrors: string[];
	slots: SlotCheck[];
}

function joinPath(directory: string, path: string): string {
	return path.startsWith("/") ? path : `${directory.replace(/\/+$/, "")}/${path}`;
}

function directoryOf(path: string): string {
	return path.slice(0, path.lastIndexOf("/")) || "/";
}

// Draws the widget in every size of slot, and writes the drawings into `previewDir` of the Linux.
async function checkWidget(
	script: string,
	previewDir: string,
	workspaceImages: WorkspaceImages,
	now = new Date(),
): Promise<CheckResult> {
	const { definition, errors } = await readDefinitionWithLua(script);
	if (script.length > MAX_SCRIPT_LENGTH) {
		errors.push(`The script has ${script.length} characters, more than the ${MAX_SCRIPT_LENGTH} that it can have`);
	}
	// NOTE: The previews use the names of the images as their IDs.
	const pixels = new Map<string, BitmapPixels>(
		workspaceImages.images.map((image) => [
			image.name,
			{ width: image.width, height: image.height, pixels: decodeBase64(image.data) ?? new Uint8Array() },
		]),
	);
	const imageIds = Object.fromEntries(workspaceImages.images.map((image) => [image.name, image.name]));
	const defaultSlot = buildSlot(
		{ x: 0, y: 0, width: 0, height: 0 },
		{ widgetId: "widget", settings: {} },
		() => ({ script, definition, imageIds }),
		now,
	);
	const dataUrls = ((await resolveSlotUrlsWithLua(defaultSlot)).sources ?? []).map(({ name, url }) => ({ name, url }));
	const slots: SlotCheck[] = [];
	for (const size of layoutSlotSizes()) {
		const rect = { x: 0, y: 0, width: size.width, height: size.height };
		const slot = buildSlot(rect, { widgetId: "widget", settings: {} }, () => ({ script, definition, imageIds }), now);
		const screen: DashboardScreen = {
			kind: "dashboard",
			orientation: size.orientation,
			slots: [slot],
			timeZone: "UTC",
			utcOffsets: [[0, 0]],
		};
		const data = slot.sources === undefined ? new Map() : await loadScreenData(screen);
		const { canvas, errors: renderErrors } = await renderWithLua(screen, now, {
			data,
			bitmaps: (id) => pixels.get(id),
		});
		const file = `${previewDir}/${size.key}.png`;
		await writeLinuxFile(file, await encodePng(canvas, rect));
		const error = renderErrors.get(0);
		slots.push({ size: size.key, layouts: size.layouts, file, ...(error === undefined ? {} : { error }) });
	}
	return { definition, dataUrls, definitionErrors: errors, imageErrors: workspaceImages.errors, slots };
}

// Each problem that the check found, as a line.
function problemLines(result: CheckResult): string[] {
	return [
		...result.definitionErrors,
		...result.imageErrors,
		...result.slots.flatMap((slot) => (slot.error === undefined ? [] : [`${slot.size}: ${slot.error}`])),
	];
}

function report(result: CheckResult, images: WorkspaceImages, cwd: string): string {
	const lines = ["Definition:", JSON.stringify(result.definition, null, 2)];
	if (result.definitionErrors.length > 0) {
		lines.push(
			"",
			"Problems with the definition or the script:",
			...result.definitionErrors.map((error) => `- ${error}`),
		);
	}
	if (result.dataUrls.length > 0) {
		lines.push(
			"",
			"Data URLs with the default settings:",
			...result.dataUrls.map(({ name, url }) => `- ${name}: ${url ?? "none, see the problems"}`),
		);
	}
	const imageList = images.images.map((image) => `${image.name} (${image.width} x ${image.height})`).join(", ");
	lines.push("", `Images: ${imageList || "none"}`);
	if (result.imageErrors.length > 0) {
		lines.push("", "Problems with the images:", ...result.imageErrors.map((error) => `- ${error}`));
	}
	lines.push("", "Previews with the default settings, in every size of slot:");
	const prefix = `${cwd.replace(/\/+$/, "")}/`;
	for (const slot of result.slots) {
		const file = slot.file.startsWith(prefix) ? slot.file.slice(prefix.length) : slot.file;
		lines.push(
			`- ${slot.size} (${slot.layouts.join(", ")}): ${file}${slot.error === undefined ? "" : `, error: ${slot.error}`}`,
		);
	}
	if (problemLines(result).length === 0) {
		lines.push("", "No problems found. Look at the previews to check how the widget looks.");
	}
	return `${lines.join("\n")}\n`;
}

export const checkWidgetCommand: HostCommand = async (context) => {
	const args = [...context.args];
	const isJson = args[0] === "--json";
	if (isJson) args.shift();
	const scriptPath = joinPath(context.cwd, args[0] ?? SCRIPT_FILE);
	const directory = directoryOf(scriptPath);
	const scriptBytes = await readLinuxFile(scriptPath);
	const writer = context.stdout.getWriter();
	if (scriptBytes === null) {
		const errorWriter = context.stderr.getWriter();
		await errorWriter.write(`check-widget: cannot read ${args[0] ?? SCRIPT_FILE}\n`);
		errorWriter.releaseLock();
		return 2;
	}
	const imagesDir = `${directory}/${IMAGES_DIR}`;
	const imageFiles = await Promise.all(
		(await listLinuxFiles(imagesDir)).map(async (name) => ({
			name,
			bytes: (await readLinuxFile(`${imagesDir}/${name}`)) ?? new Uint8Array(),
		})),
	);
	const images = readWorkspaceImages(imageFiles);
	const result = await checkWidget(new TextDecoder().decode(scriptBytes), `${directory}/${PREVIEW_DIR}`, images);
	const problems = problemLines(result);
	await writer.write(
		isJson ? `${JSON.stringify({ definition: result.definition, problems })}\n` : report(result, images, context.cwd),
	);
	writer.releaseLock();
	return problems.length > 0 ? 1 : 0;
};
