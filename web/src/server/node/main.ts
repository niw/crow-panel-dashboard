// Runs the server on Node.js, without Cloudflare: `npm run build`, then `npm start`.

import { fileURLToPath } from "node:url";
import { nodePlatformOptions } from "./options.ts";
import { nodePlatform } from "./platform.ts";
import { serveSite } from "./server.ts";

// NOTE: The server runs from dist/node/server/, so the paths of the project are from there.
const WEB_DIRECTORY = fileURLToPath(new URL("../../../", import.meta.url));
const CLIENT_DIRECTORY = fileURLToPath(new URL("../client/", import.meta.url));

const options = nodePlatformOptions(WEB_DIRECTORY, process.env, { allowAnyOrigin: false });
const { port } = await serveSite(nodePlatform(options), {
	// NOTE: Devices reach the server on the LAN.
	hostname: process.env.HOST ?? "0.0.0.0",
	port: Number(process.env.PORT ?? 8080),
	clientDirectory: CLIENT_DIRECTORY,
});
console.log(`Serving on port ${port}, with the database at ${options.databasePath}`);
