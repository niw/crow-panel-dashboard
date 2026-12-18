// The options of the Node.js server from its environment variables, which the server and the development server share.
// NOTE: The development server reads this in Vite's config, so it imports nothing that only Vite can load.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { NodePlatformOptions } from "./platform.ts";

// `webDirectory` is web/, ending in a slash. The widget data proxy may fetch any origin when
// WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN says so, or by default when `allowAnyOrigin` is true, as in development.
export function nodePlatformOptions(
	webDirectory: string,
	environment: NodeJS.ProcessEnv,
	{ allowAnyOrigin }: { allowAnyOrigin: boolean },
): NodePlatformOptions {
	const databasePath = environment.DATABASE_PATH ?? `${webDirectory}data/crow-panel-dashboard.sqlite`;
	mkdirSync(dirname(databasePath), { recursive: true });
	const allowAnyOriginSetting = environment.WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN;
	return {
		databasePath,
		linuxImagePath: environment.AGENT_LINUX_IMAGE ?? `${webDirectory}../agent/linux/build/linux.erofs`,
		firmwareDirectory: environment.FIRMWARE_DIRECTORY ?? `${webDirectory}data/firmware`,
		widgetDataProxy: {
			origins: (environment.WIDGET_DATA_PROXY_ORIGINS ?? "").split(",").map((origin) => origin.trim()),
			allowAnyOrigin: allowAnyOriginSetting === undefined ? allowAnyOrigin : allowAnyOriginSetting === "true",
		},
	};
}
