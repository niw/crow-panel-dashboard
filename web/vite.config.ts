import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [react(), tailwindcss(), cloudflare()],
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
});
