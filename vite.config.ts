import { defineConfig } from "vite";

// Relative base so the build works from any path (GitHub Pages, artifact hosting, file servers).
export default defineConfig({
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
});
