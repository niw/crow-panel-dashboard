// The agent's Linux images in R2, which agent/linux/upload.sh puts there.
// NOTE: An image is kept in parts, since an object that the API uploads is at most 300 MB. Each version keeps its
// parts under its own key, so that a page that still runs an earlier version reads it to the end.

import { LINUX_IMAGE_VERSION_PATTERN } from "../linux-image.ts";
import type { LinuxImageStore } from "../platform.ts";

interface LinuxImageManifest {
	version: string;
	size: number;
	partSize: number;
	parts: number;
}

const CURRENT_KEY = "linux/current.json";

function manifestKey(version: string): string {
	return `linux/${version}/manifest.json`;
}

function partKey(version: string, part: number): string {
	return `linux/${version}/${part}`;
}

function isManifest(value: unknown): value is LinuxImageManifest {
	if (typeof value !== "object" || value === null) return false;
	const manifest = value as Partial<LinuxImageManifest>;
	return (
		typeof manifest.version === "string" &&
		LINUX_IMAGE_VERSION_PATTERN.test(manifest.version) &&
		Number.isSafeInteger(manifest.size) &&
		Number.isSafeInteger(manifest.partSize) &&
		(manifest.partSize ?? 0) > 0 &&
		Number.isSafeInteger(manifest.parts)
	);
}

async function readManifest(bucket: R2Bucket, key: string): Promise<LinuxImageManifest | null> {
	const object = await bucket.get(key);
	if (object === null) return null;
	const value: unknown = await object.json().catch(() => null);
	return isManifest(value) ? value : null;
}

// The bytes from `start` to `end` of the image, both included, read from its parts one after another.
function readRange(bucket: R2Bucket, manifest: LinuxImageManifest, start: number, end: number): ReadableStream {
	let offset = start;
	const stream = new TransformStream<Uint8Array, Uint8Array>();
	void (async () => {
		try {
			while (offset <= end) {
				const part = Math.floor(offset / manifest.partSize);
				const partOffset = offset - part * manifest.partSize;
				const length = Math.min(end + 1 - offset, manifest.partSize - partOffset);
				const object = await bucket.get(partKey(manifest.version, part), { range: { offset: partOffset, length } });
				if (object === null) throw new Error(`Part ${part} of the image is missing`);
				await object.body.pipeTo(stream.writable, { preventClose: true });
				offset += length;
			}
			await stream.writable.close();
		} catch (cause) {
			await stream.writable.abort(cause);
		}
	})();
	return stream.readable;
}

export function r2LinuxImages(bucket: R2Bucket): LinuxImageStore {
	return {
		async current() {
			const manifest = await readManifest(bucket, CURRENT_KEY);
			return manifest === null ? null : { version: manifest.version, size: manifest.size };
		},
		async find(version) {
			const manifest = await readManifest(bucket, manifestKey(version));
			if (manifest === null) return null;
			return {
				version: manifest.version,
				size: manifest.size,
				read: (start, end) => readRange(bucket, manifest, start, end),
			};
		},
	};
}
