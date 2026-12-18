// Publishes the firmware build in firmware/build as a release of the web app, which the Firmware page writes to
// devices over USB. Build the firmware first.
//
//   npm run release:firmware -- [--server http://localhost:5183] [--version v1.2] [--notes "What changed"]
//   npm run release:firmware -- --server https://dashboard.example.org --access
//
// --access signs the request in to Cloudflare Access with cloudflared, as the person who is signed in to it, which
// opens the browser to sign in when no one is.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import type { FirmwareManifest, FirmwareRelease } from "../shared/api.ts";

// esp_app_desc_t in the app's image: after the image's header (24 bytes) and its first segment's header (8 bytes).
const APP_DESCRIPTION_OFFSET = 32;
const APP_DESCRIPTION_MAGIC = 0xabcd5432;
const APP_DESCRIPTION_VERSION = 16;
const APP_DESCRIPTION_ELF_SHA256 = 144;

const { values } = parseArgs({
	options: {
		server: { type: "string", default: "http://localhost:5183" },
		build: { type: "string", default: join(import.meta.dirname, "..", "..", "firmware", "build") },
		version: { type: "string" },
		notes: { type: "string", default: "" },
		access: { type: "boolean", default: false },
	},
});

const run = promisify(execFile);

async function accessToken(server: string): Promise<string> {
	try {
		return (await run("cloudflared", ["access", "token", `-app=${server}`])).stdout.trim();
	} catch {
		// NOTE: There is no token until someone signs in, which login does in the browser.
		console.log(`Signing in to Cloudflare Access for ${server} in the browser…`);
		await run("cloudflared", ["access", "login", server]);
		return (await run("cloudflared", ["access", "token", `-app=${server}`])).stdout.trim();
	}
}

function cString(bytes: Uint8Array, start: number, length: number): string {
	const end = bytes.subarray(start, start + length).indexOf(0);
	return new TextDecoder().decode(bytes.subarray(start, end === -1 ? start + length : start + end));
}

const flasherArgs = JSON.parse(await readFile(join(values.build, "flasher_args.json"), "utf8")) as {
	flash_files: Record<string, string>;
	app: { file: string };
};
const app = new Uint8Array(await readFile(join(values.build, flasherArgs.app.file)));
const description = new DataView(app.buffer, app.byteOffset + APP_DESCRIPTION_OFFSET);
if (description.getUint32(0, true) !== APP_DESCRIPTION_MAGIC) {
	throw new Error(`${flasherArgs.app.file} has no app description`);
}
const appSha256 = Buffer.from(
	app.subarray(
		APP_DESCRIPTION_OFFSET + APP_DESCRIPTION_ELF_SHA256,
		APP_DESCRIPTION_OFFSET + APP_DESCRIPTION_ELF_SHA256 + 32,
	),
).toString("hex");
const version = values.version ?? cString(app, APP_DESCRIPTION_OFFSET + APP_DESCRIPTION_VERSION, 32);

const form = new FormData();
const parts: FirmwareManifest["parts"] = [];
for (const [offset, file] of Object.entries(flasherArgs.flash_files)) {
	const name = file.split("/").at(-1) ?? file;
	parts.push({ name, offset: Number.parseInt(offset, 16) });
	form.append(name, new Blob([await readFile(join(values.build, file))]), name);
	console.log(`${offset.padEnd(8)} ${name}`);
}
const manifest: FirmwareManifest = { version, appSha256, notes: values.notes, parts };
form.append("manifest", JSON.stringify(manifest));

console.log(`Publishing ${version} (${appSha256.slice(0, 12)}…) to ${values.server}`);
const headers: Record<string, string> = values.access ? { "cf-access-token": await accessToken(values.server) } : {};
const response = await fetch(new URL("/api/firmware", values.server), { method: "POST", headers, body: form });
const body = (await response.json().catch(() => null)) as (FirmwareRelease & { error?: string }) | null;
if (!response.ok) {
	console.error(`The server refused the release: ${body?.error ?? `${response.status} ${response.statusText}`}`);
	process.exit(1);
}
console.log(`Published release ${body?.id}.`);
