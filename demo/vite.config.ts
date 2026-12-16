import { defineConfig } from "vite";

// Baut die klickbare Demo als EINE eigenständige HTML-Datei (dist/demo/pennywise-demo.html)
export default defineConfig({
  root: "demo",
  base: "./",
  build: {
    outDir: "../dist/demo",
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
  },
});
