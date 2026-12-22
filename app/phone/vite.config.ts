import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: resolve(import.meta.dirname, "panel"),
  plugins: [react(), tailwindcss({ optimize: false })],
  build: {
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "safari16.4",
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});
