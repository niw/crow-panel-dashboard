// The agent's Linux image as a file that agent/linux/build.sh made, which is served without uploading it.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import type { LinuxImage, LinuxImageStore } from "../platform.ts";

// The image file, whose version is named by its content, which is hashed again only when the file changes.
export function fileLinuxImages(path: string): LinuxImageStore {
	let cached: { modifiedAt: number; size: number; image: Promise<LinuxImage> } | null = null;
	const current = async (): Promise<LinuxImage | null> => {
		const stats = await stat(path).catch(() => null);
		if (stats === null || !stats.isFile()) return null;
		if (cached === null || cached.modifiedAt !== stats.mtimeMs || cached.size !== stats.size) {
			const hash = createHash("sha256");
			const image = (async () => {
				for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
				return { version: hash.digest("hex").slice(0, 16), size: stats.size };
			})();
			cached = { modifiedAt: stats.mtimeMs, size: stats.size, image };
		}
		return await cached.image;
	};
	return {
		current,
		async find(version) {
			const image = await current();
			if (image === null || image.version !== version) return null;
			return {
				...image,
				read: (start, end) => Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream,
			};
		},
	};
}
