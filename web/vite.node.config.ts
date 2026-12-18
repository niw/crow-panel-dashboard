import { getRequestListener } from "@hono/node-server";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import { nodePlatformOptions } from "./src/server/node/options.ts";
import type { NodePlatform } from "./src/server/node/platform.ts";

const WEB_DIRECTORY = new URL("./", import.meta.url).pathname;

// Serves the API on Node.js in the development server. The platform, with its database and agents, starts once, and
// each request loads the API again, so that a change to the server takes effect from the next request.
// NOTE: Vite loads the server, since it imports files with ?raw and import.meta.glob, which Node.js cannot.
function nodeApi(): Plugin {
	return {
		name: "node-api",
		apply: "serve",
		configureServer(server: ViteDevServer) {
			let platform: Promise<NodePlatform> | null = null;
			const platformOf = () => {
				platform ??= server
					.ssrLoadModule("/src/server/node/platform.ts")
					.then((module) =>
						(module as typeof import("./src/server/node/platform.ts")).nodePlatform(
							nodePlatformOptions(WEB_DIRECTORY, process.env, { allowAnyOrigin: true }),
						),
					);
				return platform;
			};
			const api = async (request: Request): Promise<Response> => {
				const [module, current] = await Promise.all([server.ssrLoadModule("/src/server/app.ts"), platformOf()]);
				return await (module as typeof import("./src/server/app.ts")).app.fetch(request, current);
			};
			const listener = getRequestListener(api);
			server.middlewares.use((request, response, next) => {
				if (request.url?.startsWith("/api/")) void listener(request, response);
				else next();
			});
			// NOTE: Vite's own WebSocket for hot reloading upgrades on the same server, so only the API's are taken.
			server.httpServer?.on("upgrade", (incoming, socket, head) => {
				if (!incoming.url?.startsWith("/api/")) return;
				void platformOf().then((current) => current.upgrade(api, incoming, socket, head));
			});
		},
	};
}

// The web app and the server on Node.js, without Cloudflare. `vite build` makes them in dist/node/.
export default defineConfig(({ isSsrBuild }) => ({
	plugins: [react(), tailwindcss(), nodeApi()],
	// NOTE: unkernel finds its kernel and worker next to its module, which pre-bundling would move.
	optimizeDeps: { exclude: ["unkernel"] },
	server: {
		// Listen on the LAN so that devices can reach the development server.
		host: true,
		port: 5183,
		// Devices are set up with this port, so another free port would leave them talking to something else.
		strictPort: true,
		// NOTE: Vite refuses host names other than localhost and IP addresses, against DNS rebinding, but devices and
		// other computers can reach this one by its name on the LAN, which only resolves there.
		allowedHosts: [".local"],
	},
	build: isSsrBuild ? { outDir: "dist/node/server", target: "node24" } : { outDir: "dist/node/client" },
}));
