import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** `bun run server`; the loopback guard allows the dev server's Origin on 5173. */
const target = "http://127.0.0.1:8790";

export default defineConfig({
	plugins: [react(), tailwindcss()],
	server: {
		host: "localhost",
		port: 5173,
		// A different port would send an Origin the server's guard refuses.
		strictPort: true,
		proxy: {
			"/api": { target, changeOrigin: true },
			"/ws": { target, changeOrigin: true, ws: true },
		},
	},
});
