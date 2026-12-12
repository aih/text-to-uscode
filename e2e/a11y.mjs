/**
 * Accessibility scan: axe-core against WCAG 2.2 A and AA over the editor's
 * states. Writes docs/verification/a11y.json with OUT; exits 1 on any violation.
 *
 *   node e2e/a11y.mjs URL [OUT.json]
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const [url, out] = process.argv.slice(2);
const base = url.replace(/#.*$/, "");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const states = [
  { name: "editor", path: "", act: async () => {} },
  { name: "editor, all panes and toolbar", path: "", act: async (p) => p.evaluate(() => window.__uslmEditor.setPanes({ xml: true, toolbar: true })) },
  ...["File", "Edit", "Insert", "View", "Help"].map((m) => ({ name: `editor, ${m} menu open`, path: "", act: async (p) => p.click(`[data-el="menubar"] summary:text("${m}")`) })),
  { name: "editor, problems listed", path: "", act: async (p) => p.evaluate(() => window.__uslmEditor.setText('§ 1. H\n(a) The "x".\n(c) Gap.')) },
  { name: "editor, read only", path: "", act: async (p) => p.evaluate(() => window.__uslmEditor.setReadOnly(true)) },
  { name: "embedded", path: "examples/embed.html", act: async (p) => p.click("#load") },
];
const viewports = [{ width: 1280, height: 800 }, { width: 375, height: 740 }];

const browser = await chromium.launch();
const results = [];
let failures = 0;
for (const vp of viewports) {
  for (const s of states) {
    const page = await browser.newPage({ viewport: vp });
    await page.goto(base + s.path);
    await page.waitForSelector(".uslm-editor .cm-editor");
    await s.act(page);
    await page.waitForTimeout(300);
    await page.addScriptTag({ content: axeSource });
    const r = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }), TAGS);
    const violations = r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
    failures += violations.length;
    results.push({ state: s.name, viewport: `${vp.width}x${vp.height}`, passes: r.passes.length, violations });
    console.log(`${violations.length ? "FAIL" : "ok  "} ${vp.width} ${s.name}${violations.map((v) => `\n     ${v.id} (${v.impact}, ${v.nodes}): ${v.help} — ${v.targets.join(" | ")}`).join("")}`);
    await page.close();
  }
}
await browser.close();
if (out) writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), tags: TAGS, axe: require("axe-core/package.json").version, scans: results.length, violations: failures, results }, null, 2) + "\n");
process.exit(failures ? 1 : 0);
