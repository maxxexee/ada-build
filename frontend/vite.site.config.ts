import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The dashboard build that the control API serves under /app. The base path
 * keeps its assets out of the marketing site's /assets folder.
 */
export default defineConfig({
  base: "/app/",
  plugins: [react()],
  optimizeDeps: { exclude: ["@emurgo/cardano-serialization-lib-browser"] },
});
