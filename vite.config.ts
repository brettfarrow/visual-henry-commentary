import { defineConfig } from "vite";

// Relative base so the build works from any path (GitHub Pages, artifact hosting, file servers).
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    // the map (index.html) and its text version for keyboard and screen readers (read.html)
    rollupOptions: { input: { main: "index.html", read: "read.html" } },
  },
});
