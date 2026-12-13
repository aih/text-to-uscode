/**
 * Accessibility scan: axe-core against WCAG 2.2 A and AA over the editor's
 * states, then the checks axe cannot make: reflow at 320 px and at 200% zoom
 * with each menu open (1.4.10), text spacing (1.4.12), the skip button (2.4.1),
 * the toolbar's arrow keys, Escape on a problem's hover card (1.4.13), focus
 * indicators on the two editors (2.4.7) and the status message for the checks
 * (4.1.3). Writes docs/verification/a11y.json with OUT; exits 1 on any failure.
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
  { name: "editor, a bill", path: "", act: async (p) => p.evaluate(() => { const o = document.querySelector('[data-el="open-section"]'); o.value = "Sample: a bill that amends the law"; o.form.requestSubmit(); }) },
  {
    name: "editor, the changes a bill makes",
    path: "",
    act: async (p) => {
      await p.evaluate(() => {
        window.__uslmEditor.setText("SEC. 2. A.\nSection 7 of title 1, United States Code, is amended—\n(1) in subsection (b), by striking “Guam” and inserting “Guam, the Moon”; and\n(2) by adding at the end the following:\n“(d) Text.”.");
        window.__uslmEditor.setPanes({ changes: true });
      });
      await p.waitForSelector('[data-pane="changes"] .redline');
    },
  },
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
// The checks axe cannot make.
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
for (const [w, h, zoom] of [[320, 640, 1], [1280, 800, 2]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(base);
  await page.waitForSelector(".uslm-editor .cm-editor");
  if (zoom !== 1) await page.evaluate((z) => (document.documentElement.style.zoom = String(z)), zoom);
  await page.evaluate(() => window.__uslmEditor.setPanes({ xml: true, toolbar: true }));
  await page.waitForTimeout(200);
  const label = `${w} px${zoom !== 1 ? ` at ${zoom * 100}%` : ""}`;
  check(`reflow at ${label}: no horizontal scrolling`, (await overflow(page)) <= 0, `${await overflow(page)} px over`);
  for (const m of ["File", "Edit", "Insert", "View", "Help"]) {
    await page.click(`[data-el="menubar"] summary:text("${m}")`);
    const over = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll(".menu[open] .menu-panel")].map((e) => e.getBoundingClientRect().right - innerWidth)));
    check(`reflow at ${label}: ${m} menu inside the window`, over <= 0 && (await overflow(page)) <= 0, over > 0 ? `${Math.round(over)} px over` : "");
  }
  await page.keyboard.press("Escape");
  await page.addStyleTag({ content: "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }" });
  await page.waitForTimeout(200);
  const clipped = await page.evaluate(() => [...document.querySelectorAll(".uslm-editor *")].filter((e) => {
    const cs = getComputedStyle(e);
    return e.checkVisibility() && /hidden|clip/.test(cs.overflow) && !e.matches(".visually-hidden, .skip, .editing") && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
  }).map((e) => e.tagName.toLowerCase() + "." + e.className));
  check(`text spacing at ${label}: nothing clipped`, clipped.length === 0 && (await overflow(page)) <= 0, clipped.join(", "));
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(base);
  await page.waitForSelector(".uslm-editor .cm-editor");
  await page.evaluate(() => window.__uslmEditor.setPanes({ toolbar: true }));
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  check("skip button is the first tab stop and moves focus to the typed text", first === "Skip to the typed text" && (await page.evaluate(() => document.activeElement.classList.contains("cm-content"))), first);
  check("typed text shows a focus outline", await page.evaluate(() => getComputedStyle(document.querySelector(".cm-editor.cm-focused")).outlineStyle === "solid"));
  await page.focus(".ProseMirror");
  check("As printed shows a focus outline", await page.evaluate(() => getComputedStyle(document.querySelector(".ProseMirror")).boxShadow !== "none"));
  await page.focus('[data-el="toolbar"] button');
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End");
  const tools = await page.evaluate(() => ({ at: document.activeElement.textContent, stops: [...document.querySelectorAll('[data-el="toolbar"] button')].filter((b) => b.tabIndex === 0).length }));
  check("toolbar is one tab stop and the arrow keys and End move along it", tools.at === "Footnote" && tools.stops === 1, tools.at);
  await page.evaluate(() => window.__uslmEditor.setText('§ 1. H\n(a) The "x".\n(c) Gap.'));
  await page.waitForTimeout(2500);
  const said = await page.evaluate(() => document.querySelector('[data-el="announce"]').textContent);
  check("the checks' outcome is a status message", said === "Text check passed. 0 errors, 1 warning, 2 notes.", said);
  const range = await page.locator(".cm-lintRange").first().boundingBox();
  await page.mouse.move(range.x + 3, range.y + range.height / 2);
  await page.waitForSelector(".cm-tooltip-hover");
  const card = await page.locator(".cm-tooltip-hover").boundingBox();
  await page.mouse.move(card.x + 5, card.y + 5);
  await page.waitForTimeout(300);
  const hoverable = await page.locator(".cm-tooltip-hover").count();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("a problem's hover card stays under the pointer and Escape closes it", hoverable === 1 && (await page.locator(".cm-tooltip-hover").count()) === 0);
  await page.close();
}

await browser.close();
if (out) writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), tags: TAGS, axe: require("axe-core/package.json").version, scans: results.length, violations: results.reduce((n, r) => n + r.violations.length, 0), results, checks }, null, 2) + "\n");
process.exit(failures ? 1 : 0);
