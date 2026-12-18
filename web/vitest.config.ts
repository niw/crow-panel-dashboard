import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
	const migrations = await readD1Migrations("./migrations");
	return {
		test: {
			projects: [
				{
					// The API runs in the Workers runtime with D1.
					plugins: [
						cloudflareTest({
							config: true,
							miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
						}),
					],
					resolve: { alias: { "#harness": "./test/harness/cloudflare.ts" } },
					test: {
						name: "worker",
						include: ["test/api.test.ts"],
						setupFiles: ["./test/setup.ts"],
					},
				},
				{
					// The same API on Node.js with SQLite.
					resolve: { alias: { "#harness": "./test/harness/node.ts" } },
					test: {
						name: "node",
						include: ["test/api.test.ts", "test/agent-session.test.ts"],
						environment: "node",
					},
				},
				{
					// The screens are drawn with the Lua scripts in Node, as the web app's preview draws them.
					test: {
						name: "screen",
						include: ["test/screen.test.ts", "test/pbm.test.ts"],
						environment: "node",
					},
				},
			],
		},
	};
});
