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

/** `version.json` beside index.html: the commit, which a running page compares with its own. */
const versionFile = (sha: string) => ({
  name: "version-file",
  generateBundle(this: { emitFile(f: object): void }) {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ commit: sha }) + "\n" });
  },
});

const COMMIT = commit();

export default defineConfig({
  // Relative asset paths, so the build works at any path (GitHub Pages serves it under /text-to-uscode/).
  base: "./",
  define: { __COMMIT__: JSON.stringify(COMMIT) },
  plugins: [versionFile(COMMIT)],
  build: {
    target: "es2022",
    // The editor page, and a page that embeds it as a host app would (docs/integration.md).
    rollupOptions: { input: { main: "index.html", embed: "examples/embed.html" } },
  },
  worker: { format: "es" },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
