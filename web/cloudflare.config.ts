import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/server/cloudflare/index.ts" with { type: "cf-worker" };

// cloudflare.config.ts runs in Node.js, but the project does not include Node.js types.
declare const process: { env: Record<string, string | undefined> };

// NOTE: cf resolves local D1 state by database ID, so local development uses a fixed placeholder ID.
// Set D1_DATABASE_ID to the ID printed by `cf d1 create` when deploying.
const LOCAL_D1_DATABASE_ID = "00000000-0000-4000-8000-000000000002";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "crow-panel-dashboard",
		entrypoint,
		compatibilityDate: "2026-11-13",
		compatibilityFlags: ["nodejs_compat"],
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		env: {
			DB: bindings.d1({ name: "crow-panel-dashboard", id: process.env.D1_DATABASE_ID ?? LOCAL_D1_DATABASE_ID }),
			WIDGET_AGENT: bindings.durableObject({ worker: "crow-panel-dashboard", exportName: "WidgetAgent" }),
			// The agent's Linux image, which agent/linux/upload.sh puts there.
			AGENT_LINUX: bindings.r2({ name: "crow-panel-agent-linux" }),
			// The images of the firmware releases, which `npm run release:firmware` publishes.
			FIRMWARE: bindings.r2({ name: "crow-panel-firmware" }),
			WIDGET_DATA_PROXY_ORIGINS: bindings.text(process.env.WIDGET_DATA_PROXY_ORIGINS ?? ""),
			WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN: bindings.json(mode === "development"),
		},
		exports: {
			WidgetAgent: exports.durableObject({ storage: "sqlite" }),
		},
		observability: { enabled: true },
	},
}));
