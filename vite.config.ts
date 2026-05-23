import { defineConfig } from "vite";
import { resolve } from "path";

const projectRoot = __dirname;

export default defineConfig({
  root: "src",
  publicDir: resolve(projectRoot, "public"),
  clearScreen: false,

  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },

  build: {
    target: "esnext",
    outDir: resolve(projectRoot, "dist"),
    emptyOutDir: true,
  },

  resolve: {
    alias: {
      "@": resolve(projectRoot, "src"),
    },
  },
});
