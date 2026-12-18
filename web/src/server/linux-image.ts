// Serves the agent's Linux image, which unkernel in the browser reads with Range requests, only the parts it needs.

import type { LinuxImageStore } from "./platform.ts";

export const LINUX_IMAGE_VERSION_PATTERN = /^[0-9a-f]{16}$/;

// Answers a request for the image of the version, with the range that it asks for.
export async function serveLinuxImage(request: Request, store: LinuxImageStore, version: string): Promise<Response> {
	const image = LINUX_IMAGE_VERSION_PATTERN.test(version) ? await store.find(version) : null;
	if (image === null) return Response.json({ error: "No such image" }, { status: 404 });
	const headers = new Headers({
		"Accept-Ranges": "bytes",
		"Content-Type": "application/octet-stream",
		// NOTE: A version never changes, since it names the image's content.
		"Cache-Control": "public, max-age=31536000, immutable",
		ETag: `"${image.version}"`,
	});
	const rangeHeader = request.headers.get("Range");
	let start = 0;
	let end = image.size - 1;
	let status = 200;
	if (rangeHeader !== null) {
		const range = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
		if (range === null || (range[1] === "" && range[2] === "")) {
			return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${image.size}` } });
		}
		if (range[1] === "") {
			start = Math.max(0, image.size - Number(range[2]));
		} else {
			start = Number(range[1]);
			if (range[2] !== "") end = Math.min(Number(range[2]), image.size - 1);
		}
		if (start > end) {
			return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${image.size}` } });
		}
		status = 206;
		headers.set("Content-Range", `bytes ${start}-${end}/${image.size}`);
	}
	headers.set("Content-Length", String(end - start + 1));
	if (request.method === "HEAD") return new Response(null, { status, headers });
	return new Response(image.read(start, end), { status, headers });
}
