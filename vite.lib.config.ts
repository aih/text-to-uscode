/**
 * The module build: `npm run build:lib` writes dist-lib/ with `index.js` (the
 * editor and the conversion functions), `core.js` (the conversion functions
 * alone), the stylesheet, the checks worker and type declarations.
 * Dependencies stay imports, so the host's bundler installs and dedupes them.
 */
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  define: { __COMMIT__: JSON.stringify("") },
  publicDir: false,
  build: {
    outDir: "dist-lib",
    target: "es2022",
    lib: {
      entry: { index: "src/index.ts", core: "src/core.ts" },
      formats: ["es"],
    },
    rollupOptions: {
      // Font files imported with ?url are copied into dist-lib/assets.
      external: (id) => !id.endsWith("?url") && Object.keys(pkg.dependencies).some((d) => id === d || id.startsWith(d + "/")),
      output: { assetFileNames: (a) => (a.names?.[0]?.endsWith(".css") ? "style.css" : "assets/[name]-[hash][extname]") },
    },
    sourcemap: true,
    emptyOutDir: true,
  },
  worker: { format: "es" },
} as never);
