import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const webviewDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: webviewDir,
  base: "./",
  plugins: [preact()],
  build: {
    outDir: path.resolve(webviewDir, "../out/webview"),
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
});
