/**
 * Keystroke timings in the page: for each typed-text file, types one character in
 * the middle eight times and records the median time of each render step.
 *
 *   node e2e/timings.mjs URL OUT.json FILE…
 *
 * keystrokeMs is the main thread's time from the edit to the updated WYSIWYG
 * view: the parse (only the edited section is parsed again) and the view. The
 * XML, the text check and the drafting checks follow in a worker (checksMs);
 * settledMs is the time until the page shows them.
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [url, out, ...files] = process.argv.slice(2);
// A larger V8 heap lets the renderer hold a whole title; files run smallest first,
// each in its own page, and a crashed page is recorded and the run goes on.
const browser = await chromium.launch({
  args: ["--js-flags=--max-old-space-size=8192"],
});
const size = (f) => readFileSync(f, "utf8").length;
const order = [...files].sort((a, b) => size(a) - size(b));
const rows = [];
const save = () =>
  writeFileSync(
    out,
    JSON.stringify(
      { generated: new Date().toISOString(), budgetMs: 16, rows },
      null,
      2,
    ) + "\n",
  );
for (const f of order) {
  const text = readFileSync(f, "utf8");
  const page = await browser.newPage();
  // The text reaches the page through a fetch, so a whole title is not one evaluate argument.
  await page.route("**/__timings.txt", (route) =>
    route.fulfill({ body: text, contentType: "text/plain; charset=utf-8" }),
  );
  let r;
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.__editor);
    r = await page.evaluate(async () => {
      const text = await (await fetch("/__timings.txt")).text();
      const e = window.__editor;
      e.cm.dispatch({
        changes: { from: 0, to: e.cm.state.doc.length, insert: text },
      });
      void e.current;
      const runs = [];
      for (let i = 0; i < 9; i++) {
        const at =
          text.indexOf("\n", Math.floor(e.cm.state.doc.length / 2)) - 1;
        const t0 = performance.now();
        e.cm.dispatch({ changes: { from: at, insert: "x" } });
        void e.current;
        const wall = performance.now() - t0;
        await new Promise((ok) => {
          const wait = () => (e.settled ? ok() : setTimeout(wait, 1));
          wait();
        });
        runs.push({ ...e.timings, wall, settled: performance.now() - t0 });
      }
      const med = (k) =>
        Number(
          runs
            .map((r) => r[k])
            .sort((a, b) => a - b)[4]
            .toFixed(1),
        );
      return {
        chars: text.length,
        pieces: runs[0].sections,
        parsedPerKey: runs[8].parsed,
        keystrokeMs: med("wall"),
        parseMs: med("parse"),
        viewMs: med("view"),
        checksMs: med("checks"),
        settledMs: med("settled"),
      };
    });
  } catch (err) {
    r = { chars: text.length, failed: String(err.message).split("\n")[0] };
  }
  await page.close().catch(() => {});
  rows.push({ file: basename(f), ...r });
  console.log(basename(f), JSON.stringify(r));
  save();
}
await browser.close();
