import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Dev: /api and /uploads go to the local Python backend (preview_start planet-rock, port 5173).
// Prod: VITE_API_BASE points at https://thematchbook.org and these proxies are unused.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@legacy": fileURLToPath(new URL("../js", import.meta.url)) } },
  server: {
    port: 5174,
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:5173", "/uploads": "http://localhost:5173" },
  },
});
