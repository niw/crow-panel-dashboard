// The images of the firmware releases as files, in a directory for each release.

import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { FirmwareStore } from "../platform.ts";

// NOTE: The API checks the IDs and the names, which it makes or which match FIRMWARE_PART_NAME_PATTERN, so they name
// files in the directory.
export function fileFirmware(directory: string): FirmwareStore {
	return {
		async put(releaseId, name, bytes) {
			await mkdir(join(directory, releaseId), { recursive: true });
			await writeFile(join(directory, releaseId, name), bytes);
		},
		async get(releaseId, name) {
			const path = join(directory, releaseId, name);
			const stats = await stat(path).catch(() => null);
			if (stats === null || !stats.isFile()) return null;
			return { size: stats.size, body: Readable.toWeb(createReadStream(path)) as ReadableStream };
		},
		async delete(releaseId) {
			await rm(join(directory, releaseId), { recursive: true, force: true });
		},
	};
}
