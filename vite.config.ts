import { execSync } from "node:child_process";
import { defineConfig } from "vite";

/** The commit being built: GITHUB_SHA in Actions, else the checkout's HEAD. */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  // Relative asset paths, so the build works at any path (GitHub Pages serves it under /text-to-uscode/).
  base: "./",
  define: { __COMMIT__: JSON.stringify(commit()) },
  build: { target: "es2022" },
  worker: { format: "es" },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
