import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths, so the build works at any path (GitHub Pages serves it under /text-to-uscode/).
  base: "./",
  build: { target: "es2022" },
  worker: { format: "es" },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
