import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The dashboard is a static app. In development it proxies to the control API
 * so the browser sees one origin; in any other deployment set VITE_API_BASE.
 */
export default defineConfig({
  plugins: [react()],
  // The serialization library ships a raw wasm import; the dep optimizer
  // rewrites it into something the browser cannot instantiate.
  optimizeDeps: { exclude: ["@emurgo/cardano-serialization-lib-browser"] },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:4000", changeOrigin: true },
    },
  },
});
