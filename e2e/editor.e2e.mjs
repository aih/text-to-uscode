// Browser checks for the prototype page. Run against a served build:
//   npm run build && npx vite preview --port 4173 &  node e2e/editor.e2e.mjs [URL]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const url = process.argv[2] ?? "http://localhost:4173/";
const shots = process.env.SHOTS;
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${msg}`);
  if (!cond) failures++;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(url);
await page.waitForSelector(".uslm-section");

/** The source, and the XML and text check for it once the checks worker has returned them. */
const state = async () => {
  await page.waitForFunction(() => window.__editor.settled, null, { timeout: 10000 });
  return page.evaluate(() => {
    const e = window.__editor;
    return { source: e.cm.state.doc.toString(), xml: e.current.xml, ok: e.current.check.ok };
  });
};

/** Waits until the problems panel shows the checks for the current text (they run in a worker). */
const settle = () => page.waitForFunction(() => window.__editor.settled, null, { timeout: 10000 });

let s = await state();
ok(s.ok, "sample passes the text check on load");
ok((await page.locator(".uslm-paragraph").count()) >= 5, "sample renders its paragraphs");
await page.waitForFunction(() => document.querySelector('[data-el="schema"]').textContent.includes("passed"), null, { timeout: 30000 });
ok(true, "sample passes the schema check");
if (shots) await page.screenshot({ path: `${shots}/01-sample.png` });

// Type into a content block in the WYSIWYG view.
const target = page.locator(".uslm-content", { hasText: "the Congress;" });
await target.click();
await page.keyboard.press("End");
await page.keyboard.type(" and the Senate");
s = await state();
ok(s.source.includes("(1) the Congress; and the Senate"), "typing in the WYSIWYG view edits the source");
ok(s.xml.includes("<content>the Congress; and the Senate</content>"), "and the XML");
ok(s.ok, "text check still passes");

// Enter splits the line in the source; typing a designator makes a new provision.
await page.keyboard.press("Enter");
await page.keyboard.type("(4) the Library of Congress.");
s = await state();
ok(/the Senate\n\(4\) the Library of Congress\./.test(s.source), "Enter writes a line break; a typed designator starts a provision");
ok(s.xml.includes('<paragraph identifier="/us/usc/t1/s7/b/4">'), "the new paragraph is in the XML at (b)(4)");

// Backspace at the start of a block joins it to the line before in the source.
await page.locator(".uslm-num", { hasText: "(4)" }).click({ position: { x: 1, y: 5 } });
await page.keyboard.press("Home");
await page.keyboard.press("Backspace");
s = await state();
ok(s.source.includes("the Senate(4) the Library"), "Backspace at a line start removes the line break");
await page.keyboard.press("Control+z");
s = await state();
ok(/the Senate\n\(4\)/.test(s.source), "undo restores it");

// An edit in the source pane updates the WYSIWYG view.
await page.evaluate(() => {
  const cm = window.__editor.cm;
  const at = cm.state.doc.toString().indexOf("(b) Exception");
  cm.dispatch({ changes: { from: at, insert: "(2A) “State” includes a territory.\n" } });
});
await page.locator(".uslm-paragraph", { hasText: "“State” includes a territory." }).waitFor({ timeout: 5000 });
ok((await page.locator(".uslm-paragraph", { hasText: "“State” includes a territory." }).count()) === 1, "a source edit appears in the WYSIWYG view on the next frame");
s = await state();
ok(s.xml.includes('identifier="/us/usc/t1/s7/a/2A"'), "(2A) is read as an inserted paragraph");

// Drafting checks: a problem in the source shows in the panel, and its quick fix edits the source.
ok((await page.locator('[data-el="problem-count"]').textContent()).length > 0, "the problems panel shows a count");
await page.evaluate(() => {
  const cm = window.__editor.cm;
  const at = cm.state.doc.toString().indexOf("(3) the governments");
  cm.dispatch({ changes: { from: at, insert: '(2B) the "Library";\n' } });
});
await settle();
const quoteRow = page.locator('[data-el="diagnostics"] li[data-code="straight-quotes"]').first();
ok((await quoteRow.count()) === 1, "a straight quotation mark is listed in the problems panel");
ok((await page.locator(".cm-lint-marker").count()) > 0, "and marked in the source gutter");
await quoteRow.locator(".problem-fix").click();
s = await state();
ok(s.source.includes('(2B) the “Library";'), "its quick fix curls the mark in the source");
await settle();
await page.locator('[data-el="diagnostics"] li[data-code="straight-quotes"] .problem-fix').first().click();
s = await state();
ok(s.source.includes("(2B) the “Library”;"), "and the second one");
ok(s.ok, "text check still passes after the fixes");

// Load an example from usc01.xml.
await page.fill('[data-el="open-section"]', "1/3");
await page.click('[data-el="open-form"] button');
await page.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent.startsWith("1 U.S.C. 3 "));
s = await state();
ok(s.ok, "a usc01.xml example passes the text check");
ok((await page.inputValue('[data-el="title"]')) === "1" && /§\s*3\./.test(await page.textContent('[data-el="editing"] .editing-section')), "the top of the page names the title and section being edited");
await page.fill('[data-el="title"]', "42");
s = await state();
ok(s.xml.includes('identifier="/us/usc/t42/s3"'), "the title box in the location line sets the identifiers");
await page.fill('[data-el="title"]', "1");
{
  // Two sections: the label follows the cursor.
  await page.evaluate(() => {
    const cm = window.__editor.cm;
    cm.dispatch({ changes: { from: cm.state.doc.length, insert: "\n§ 99. Second section\nText." } });
  });
  await page.evaluate(() => window.__editor.current);
  await page.evaluate(() => {
    const cm = window.__editor.cm;
    cm.focus();
    cm.dispatch({ selection: { anchor: cm.state.doc.length } });
  });
  const second = await page.textContent('[data-el="editing"] .editing-section');
  await page.evaluate(() => window.__editor.cm.dispatch({ selection: { anchor: 0 } }));
  const first = await page.textContent('[data-el="editing"] .editing-section');
  ok(/§\s*99\. Second section \(2 of 2\)$/.test(second) && /§\s*3\..*\(1 of 2\)$/.test(first), "the section label follows the cursor between sections");
}
if (shots) await page.screenshot({ path: `${shots}/02-usc01-example.png` });

// A bill from the Open box: the measure's XML, both checks, and typing into a quoted block.
for (const [name, start, root] of [
  ["Sample: a bill that amends the law", "119th CONGRESS", "<bill "],
  ["Sample: a simple resolution", "119th CONGRESS", "<resolution "],
  ["Sample: an appropriations bill", "119th CONGRESS", "<bill "],
]) {
  await page.fill('[data-el="open-section"]', name);
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction((s) => window.__editor.cm.state.doc.toString().startsWith(s), start);
  s = await state();
  ok(s.ok && s.xml.startsWith(root), `${name}: ${root.trim()}> passes the text check`);
  await page.waitForFunction(() => /passed|failed/.test(document.querySelector('[data-el="schema"]').textContent), null, { timeout: 30000 });
  ok((await page.textContent('[data-el="schema"]')).includes("passed"), `${name}: schema check passes`);
  ok(/119th Congress, H\. (R|RES)\. 900\d/.test(await page.textContent('[data-el="editing"]')), `${name}: the location line names the measure`);
}
await page.fill('[data-el="open-section"]', "Sample: a bill that amends the law");
await page.click('[data-el="open-form"] button');
await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("119th CONGRESS"));
await page.locator(".uslm-quotedContent .uslm-content", { hasText: "personal physical injuries" }).click();
await page.keyboard.press("End");
await page.keyboard.type(" or illness,");
s = await state();
ok(s.source.includes("“(A) personal physical injuries or physical sickness, or or illness,"), "typing in a quoted block in the As printed view edits the source");
ok(s.ok && s.xml.includes("or illness,</content></subparagraph>"), "and stays inside the quoted subparagraph");


// Word: download the bill, edit it as Word would, open it again; a file with tracked changes asks first.
{
  const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
  const { readFileSync } = await import("node:fs");
  await page.fill('[data-el="open-section"]', "Sample: a bill that amends the law");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("119th CONGRESS"));
  const original = await page.evaluate(() => window.__uslmEditor.getText());
  await page.click('[data-el="menubar"] summary:text("File")');
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="save-docx"]')]);
  ok(dl.suggestedFilename() === "BILLS-119hr9001.docx", `File › Download Word document names the file for the bill (${dl.suggestedFilename()})`);
  const bytes = readFileSync(await dl.path());
  const files = unzipSync(new Uint8Array(bytes));
  files["word/document.xml"] = strToU8(strFromU8(files["word/document.xml"]).replace("Effective Date", "Date of Effect"));
  await page.locator('[data-el="file-picker"]').setInputFiles({ name: "edited.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from(zipSync(files)) });
  await page.waitForFunction(() => /Opened edited\.docx/.test(document.querySelector('[data-el="open-status"]').textContent));
  const after = await page.evaluate(() => window.__uslmEditor.getText());
  ok(after === original.replace("Effective Date", "Date of Effect"), "an edited Word file opens as the typed text with the edit applied");
  ok(/1 paragraph edited, 0 added and 0 removed in Word/.test(await page.textContent('[data-el="open-status"]')), "and the status line says what changed");
  // Tracked changes: Accept all.
  const tracked = unzipSync(new Uint8Array(bytes));
  delete tracked["customXml/item1.xml"];
  tracked["word/document.xml"] = strToU8(
    strFromU8(tracked["word/document.xml"]).replace(/<w:t xml:space="preserve">Effective Date<\/w:t>/, '<w:t xml:space="preserve">Effective </w:t></w:r><w:del w:id="1" w:author="A" w:date="2026-12-13T00:00:00Z"><w:r><w:delText>Date</w:delText></w:r></w:del><w:ins w:id="2" w:author="A" w:date="2026-12-13T00:00:00Z"><w:r><w:t>Time</w:t></w:r></w:ins><w:r><w:t></w:t>'),
  );
  await page.locator('[data-el="file-picker"]').setInputFiles({ name: "tracked.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from(zipSync(tracked)) });
  await page.waitForSelector(".open-choice");
  ok(/1 tracked insertion and 1 deletion/.test(await page.textContent('[data-el="open-status"]')), "a file with tracked changes asks before opening");
  await page.click('.open-choice:text("Accept all")');
  await page.waitForFunction(() => /Opened tracked\.docx/.test(document.querySelector('[data-el="open-status"]').textContent));
  ok((await page.evaluate(() => window.__uslmEditor.getText())).includes("Effective Time"), "Accept all opens it with the insertion kept and the deletion dropped");
}


// An amendment: the sample against the sample bill's typed text, then page and line places against a GPO print.
{
  const { readFileSync } = await import("node:fs");
  await page.fill('[data-el="open-section"]', "Sample: an amendment to the sample bill");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("AMENDMENT TO H.R. 9001"));
  s = await state();
  ok(s.ok && s.xml.startsWith("<amendment "), "the amendment sample passes the text check");
  await page.waitForFunction(() => /passed|failed/.test(document.querySelector('[data-el="schema"]').textContent), null, { timeout: 30000 });
  ok((await page.textContent('[data-el="schema"]')).includes("passed"), "and the schema check");
  ok(/Amendment to H\.R\. 9001/.test(await page.textContent('[data-el="editing"]')), "the location line names the amendment");
  const typed = "AMENDMENT TO H.R. 2347\nOFFERED BY MS. SPONSOR OF OHIO\nPage 2, line 9, strike “physical”.";
  await page.evaluate((t) => window.__uslmEditor.setText(t), typed);
  await page.locator('[data-el="target-picker"]').setInputFiles("fixtures/bills/BILLS-119hr2347ih.pdf");
  await page.waitForFunction(() => /checked against BILLS-119hr2347ih\.pdf/.test(document.querySelector('[data-el="open-status"]').textContent), null, { timeout: 20000 });
  ok(/4 pages, \d+ numbered lines of H\. R\. 2347/.test(await page.textContent('[data-el="open-status"]')), "File › Open the measure being amended… reads a GPO print's numbered lines");
  await settle();
  await page.waitForFunction(() => /begins 2 times on page 2, line 9/.test(document.querySelector('[data-el="diagnostics"]').textContent), null, { timeout: 10000 });
  ok(true, "a struck word that begins twice on the cited line is reported");
}

// Carrying out instructions: a bill against Title 1, then the sample amendment against the sample bill's text.
{
  const { readFileSync } = await import("node:fs");
  const bill = [
    "SEC. 2. MARRIAGE.",
    "Section 7 of title 1, United States Code, is amended—",
    "(1) in subsection (b), by striking “the Commonwealth of Puerto Rico” and inserting “the Commonwealth of Puerto Rico, Guam”; and",
    "(2) by adding at the end the following:",
    "“(d) Nothing in this section affects any other law.”.",
    "SEC. 3. WORDS.",
    "Section 1 of title 1, United States Code, is amended by striking “zebra”.",
  ].join("\n");
  await page.evaluate((t) => window.__uslmEditor.setText(t), bill);
  await page.click('[data-el="menubar"] summary:text("View")');
  await page.check('[data-view="changes"]');
  await page.click('[data-el="menubar"] summary:text("View")');
  await page.waitForSelector('[data-pane="changes"] .changes-target');
  const pane = await page.textContent('[data-el="changes"]');
  ok(/1 U\.S\.C\. 7 \(1 line changed, 1 added\)/.test(pane), "View › Changes shows 1 U.S.C. 7 with a line changed and one added");
  ok(/Not done: “zebra” does not appear in 1 U\.S\.C\. 1/.test(pane), "and says which instruction was not carried out");
  ok((await page.innerHTML('[data-pane="changes"] .redline')).includes("Puerto Rico, <ins>Guam, </ins>or"), "the redline marks the inserted words");
  await page.waitForFunction(() => /“zebra” does not appear in 1 U\.S\.C\. 1/.test(document.querySelector('[data-el="diagnostics"]').textContent), null, { timeout: 10000 });
  ok(true, "the problems panel reports the struck text the law does not hold");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-pane="changes"] .changes-tools button:text("Download as Word, tracked")')]);
  const word = readFileSync(await dl.path());
  const xml = (await import("fflate")).strFromU8((await import("fflate")).unzipSync(new Uint8Array(word))["word/document.xml"]);
  ok(/<w:ins [^>]*><w:r>(?:<w:rPr\/>)?<w:t xml:space="preserve">Guam, <\/w:t>/.test(xml) || xml.includes(">Guam, </w:t>"), `the Word file of the changes holds the insertion as a tracked change (${dl.suggestedFilename()})`);
  ok(/<w:pPr>.*?<w:rPr><w:ins /.test(xml), "and the added paragraph's mark is tracked");

  await page.fill('[data-el="open-section"]', "Sample: a bill that amends the law");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("119th CONGRESS"));
  const SAMPLE_BILL = await page.evaluate(() => window.__uslmEditor.getText());
  await page.fill('[data-el="open-section"]', "Sample: an amendment to the sample bill");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("AMENDMENT TO H.R. 9001"));
  await page.locator('[data-el="target-picker"]').setInputFiles({ name: "hr9001.txt", mimeType: "text/plain", buffer: Buffer.from(SAMPLE_BILL) });
  await page.waitForFunction(() => /checked against hr9001\.txt/.test(document.querySelector('[data-el="open-status"]').textContent), null, { timeout: 10000 });
  await page.waitForFunction(() => /H\. ?R\. 9001 \(/.test(document.querySelector('[data-el="changes"]').textContent), null, { timeout: 10000 });
  const am = await page.textContent('[data-el="changes"]');
  ok(/Done: H\. ?R\. 9001, section 101\(a\): struck/.test(am) && /replaced the official title/.test(am), "the amendment's instructions are carried out on the measure's text");
  await page.click('[data-el="menubar"] summary:text("View")');
  await page.uncheck('[data-view="changes"]');
  await page.click('[data-el="menubar"] summary:text("View")');
}

// The structure toolbar and its keys, from the source and from the WYSIWYG view.
await page.fill('[data-el="open-section"]', "Sample: a definitions section");
await page.click('[data-el="open-form"] button');
await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("§ 7. Definitions"));
await page.evaluate(() => {
  const cm = window.__editor.cm;
  const at = cm.state.doc.toString().indexOf("(b) Exception");
  cm.dispatch({ selection: { anchor: at + 4 } });
  cm.focus();
});
ok(await page.locator('[data-pane="xml"]').isHidden(), "the XML pane starts hidden");
ok(await page.locator('[data-el="toolbar"]').isHidden(), "and so does the toolbar");
ok((await page.locator('[data-el="menubar"] details[open]').count()) === 0, "every menu starts closed");
await page.click('[data-el="menubar"] summary:text(\'Insert\')');
await page.click('[data-el="insert-menu"] button[data-command="sibling"]');
ok((await page.locator('[data-el="menubar"] details[open]').count()) === 0, "a menu closes after its command runs");
s = await state();
ok(/\(3\) the governments of the territories\.\n\(c\) \n\(Pub\. L\./.test(s.source), "New provision adds (c) after (b)'s paragraphs");
await page.keyboard.type("Effective date.—This section takes effect on enactment.");
s = await state();
ok(s.source.includes("(c) Effective date.—This section takes effect on enactment.") && s.ok, "typing continues in the new provision");
ok(/<num value="c">\(c\) <\/num><heading[^>]*>Effective date</.test(s.xml), "and the new subsection is in the XML with its heading");
await page.keyboard.press("Control+Shift+Enter");
await page.keyboard.type("the first case.");
s = await state();
ok(s.source.includes("enactment.\n(1) the first case."), "Shift+Ctrl+Enter adds a first paragraph under it");
await page.keyboard.press("Control+Enter");
await page.keyboard.press("Control+]");
s = await state();
ok(s.source.includes("(1) the first case.\n(A) "), "Ctrl+] indents the next paragraph to (A)");
await page.keyboard.press("Control+[");
s = await state();
ok(s.source.includes("(1) the first case.\n(2) "), "Ctrl+[ outdents it back to (2)");
await page.click('[data-el="menubar"] summary:text(\'View\')');
await page.check('[data-view="toolbar"]');
await page.keyboard.press("Escape");
ok(await page.locator('[data-el="toolbar"]').isVisible(), "View › Toolbar shows the toolbar");
await page.click('[data-el="toolbar"] button[data-command="indent"]');
await page.click('[data-el="toolbar"] button[data-command="indent"]');
ok(await page.locator('[data-el="flash"]').isVisible(), "a command that cannot apply says why");
await page.locator(".uslm-content", { hasText: "the Congress;" }).click();
await page.click('[data-el="toolbar"] button[data-command="footnote"]');
s = await state();
ok(/\[\^1 Footnote text\.\]/.test(s.source) && s.xml.includes("<footnote") && s.ok, "Footnote from the WYSIWYG view adds a numbered note");
await page.keyboard.press("Control+z");
s = await state();
ok(!s.source.includes("Footnote text."), "a command is one undo step");

// Open a section from the library printed into public/sections (npm run sections).
// One box opens examples and sections; its suggestions follow what is typed.
await page.fill('[data-el="open-section"]', "1/");
await page.waitForFunction(() => document.querySelectorAll('[data-el="open-sections"] option').length > 30);
ok(await page.evaluate(() => [...document.querySelectorAll('[data-el="open-sections"] option')].some((o) => o.value === "1/7")), "typing 1/ suggests Title 1's sections");
await page.fill('[data-el="open-section"]', "");
await page.click('[data-el="menubar"] summary:text(\'View\')');
await page.check('[data-view="xml"]');
await page.keyboard.press("Escape");
ok(await page.locator('[data-pane="xml"]').isVisible(), "View › USLM XML shows the XML pane");
if (await page.locator('[data-el="open-form"]').isVisible()) {
  await page.fill('[data-el="open-section"]', "1 U.S.C. 106a");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent.startsWith("1 U.S.C. 106a"));
  s = await state();
  ok(/^§\s*106a\./.test(s.source), "a citation typed in the picker opens that section");
  ok(s.ok, "and it passes the text check");
  ok(page.url().endsWith('#t1/s106a'), "the address names the open section");
  await page.fill('[data-el="open-section"]', "1/7");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent.startsWith("1 U.S.C. 7 "));
  ok(page.url().endsWith('#t1/s7'), "title/section (1/7) opens that section");
  await page.fill('[data-el="open-section"]', "999");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent.includes("no section 999"));
  ok(true, "a section the title lacks is reported");
  const linked = await browser.newPage();
  await linked.goto(url.replace(/#.*$/, "") + '#t1/s7');
  await linked.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent.startsWith("1 U.S.C. 7"));
  const text = await linked.evaluate(() => window.__editor.cm.state.doc.toString());
  ok(/^§\s*7\. Marriage/.test(text), "an address with #t1/s7 opens that section on load");
  if (shots) await linked.screenshot({ path: `${shots}/03-section-picker.png` });
  await linked.close();
} else {
  ok(false, "the section picker is shown (run npm run sections before building)");
}

const build = page.locator('#build-commit');
ok(/^[0-9a-f]{7}$/.test(await build.textContent()) && /\/commit\/[0-9a-f]{40}$/.test(await build.getAttribute("href")), "the footer names the build's commit and links to it");
ok((await page.locator(".colophon").textContent()).includes("© 2026 Ari Hershowitz"), "and carries the copyright line");

{
  // Notes after the source credit.
  await page.fill('[data-el="open-section"]', "Sample: a definitions section");
  await page.click('[data-el="open-form"] button');
  await page.waitForFunction(() => window.__editor.cm.state.doc.toString().startsWith("§ 7. Definitions"));
  await page.evaluate(() => {
    const cm = window.__editor.cm;
    cm.dispatch({ changes: { from: cm.state.doc.length, insert: "\n## Editorial Notes\n### Amendments\n2019—Pub. L. 116–9 substituted {“parish”} for {“county”}." } });
  });
  const n = await state();
  ok(n.ok && /<notes type="uscNote"><note topic="editorialNote" role="crossHeading">/.test(n.xml) && n.xml.includes("<quotedContent>“parish”</quotedContent>"), "note lines become notes with topics and quoted content");
  ok((await page.textContent(".uslm-note.is-crossHeading .uslm-heading")) === "Editorial Notes" && (await page.locator(".uslm-note .uslm-p").count()) === 1, "the notes show in the As printed view");
}

{
  // A newer build: version.json names another commit.
  ok((await page.title()) === "USLM Editor" && (await page.textContent("h1")) === "USLM Editor", "the page is titled USLM Editor");
  ok(await page.locator('#update').isHidden(), "no update notice while the deployed build is this one");
  const fresh = await browser.newPage();
  await fresh.route(/version\.json/, (r) => r.fulfill({ contentType: "application/json", body: '{"commit":"0123456789abcdef0123456789abcdef01234567"}' }));
  await fresh.goto(url.replace(/#.*$/, ""));
  await fresh.locator('#update').waitFor({ state: "visible", timeout: 5000 });
  ok((await fresh.textContent('#update [data-commit]')) === "0123456", "a newer build shows the update notice with its commit");
  await fresh.evaluate(() => window.__editor.cm.dispatch({ changes: { from: 0, insert: "§ 99. Kept across reload\n" } }));
  await fresh.unroute(/version\.json/);
  await Promise.all([fresh.waitForEvent("load"), fresh.click('#update button')]);
  await fresh.waitForFunction(() => document.querySelector('[data-el="open-status"]').textContent === "Reloaded with your text");
  const kept = await fresh.evaluate(() => window.__editor.cm.state.doc.toString());
  ok(kept.startsWith("§ 99. Kept across reload\n"), "Reload keeps the typed text");
  await fresh.close();
}

{
  // The editor embedded in a host page (examples/embed.html).
  const host = await browser.newPage();
  host.on("pageerror", (e) => errors.push(`embed: ${e.message}`));
  await host.goto(new URL("examples/embed.html", url.replace(/#.*$/, "")).href);
  await host.waitForSelector('#editor.uslm-editor [data-el="source"] .cm-editor');
  ok((await host.locator("#editor h1").count()) === 0 && (await host.locator('#editor [data-el="open-form"]').count()) === 0, "embedded: the heading and open box are left out when the host asks");
  await host.click("#load");
  await host.waitForFunction(() => window.__host.editor.getText().startsWith("§ 1983. Civil action"));
  ok((await host.evaluate(() => window.__host.editor.getTitle())) === "42", "embedded: loadXml takes the title from the identifiers");
  await host.locator('#editor [data-el="source"] .cm-content').click();
  await host.keyboard.press("Control+End");
  await host.keyboard.type("\n### Amendments\n2024—Pub. L. 118–9 substituted text.");
  await host.waitForFunction(() => /problems$/.test(document.getElementById("status").textContent));
  ok((await host.evaluate(() => window.__host.editor.getXml())).includes('<note topic="amendments">'), "embedded: getXml returns the sections as edited");
  await host.keyboard.press("Control+s");
  await host.waitForFunction(() => document.getElementById("log").textContent.includes("PUT /api/drafts/draft-1"));
  ok((await host.textContent("#log")).includes("text check passed"), "embedded: Ctrl+S hands the document to the host's onSave");
  await host.check("#readonly");
  const before = await host.evaluate(() => window.__host.editor.getText());
  await host.locator('#editor [data-el="source"] .cm-content').click();
  await host.keyboard.type("zzz");
  ok((await host.evaluate(() => window.__host.editor.getText())) === before, "embedded: read-only mode refuses typing");
  await host.evaluate(() => window.__host.editor.destroy());
  ok((await host.locator("#editor").innerHTML()) === "", "embedded: destroy empties the host's element");
  if (shots) await host.screenshot({ path: `${shots}/05-embedded.png` });
  await host.close();
}

// Print and PDF.
{
  const pp = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  pp.on("pageerror", (e) => errors.push(e.message));
  // Record what the print frame would print instead of opening a dialog.
  await pp.addInitScript(() => {
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) {
        if (n.tagName !== "IFRAME") continue;
        n.contentWindow.print = () => {
          const d = n.contentDocument;
          window.__printed = { title: d.title, text: d.body.textContent, page: [...d.querySelectorAll("style")].map((x) => x.textContent).join("\n").match(/@page[\s\S]*?\n}/)?.[0] ?? "" };
          n.contentWindow.dispatchEvent(new Event("afterprint"));
        };
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await pp.goto(url);
  await pp.waitForSelector(".uslm-section");
  await pp.click('[data-el="menubar"] summary:text("File")');
  await pp.click('[data-action="print"]');
  await pp.waitForFunction(() => window.__printed, null, { timeout: 10000 });
  const printed = await pp.evaluate(() => window.__printed);
  ok(printed.text.includes("“agency” means—") && printed.page.includes('@top-right { content: "§ 7. Definitions"') && printed.page.includes('counter(page) " of " counter(pages)'), "File › Print prints the As printed view with the section in the running head and page numbers");
  ok(printed.title === "usc-t1-s7" && (await pp.locator("iframe").count()) === 0, "printing names the document and removes its frame");
  const [dl] = await Promise.all([pp.waitForEvent("download"), (async () => {
    await pp.click('[data-el="menubar"] summary:text("File")');
    await pp.click('[data-action="save-pdf"]');
  })()]);
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(await dl.path());
  const head = bytes.subarray(0, 5).toString();
  ok(dl.suggestedFilename() === "usc-t1-s7.pdf" && head === "%PDF-", `File › Download PDF saves ${dl.suggestedFilename()}`);
  const { PDFDocument, PDFDict, PDFName } = require("pdf-lib");
  const pdf = await PDFDocument.load(bytes);
  const dicts = pdf.context.enumerateIndirectObjects().map(([, o]) => o).filter((o) => o instanceof PDFDict);
  const embedded = dicts.filter((d) => d.get(PDFName.of("FontFile2")) && /Tinos/.test(String(d.get(PDFName.of("FontName"))))).length;
  const mapped = dicts.filter((d) => String(d.get(PDFName.of("Subtype"))) === "/Type0" && d.get(PDFName.of("ToUnicode"))).length;
  ok(embedded >= 2 && mapped === embedded, `the PDF embeds ${embedded} Tinos faces, each with a text map, so its text can be selected and copied`);
  if (shots) (await import("node:fs")).writeFileSync(`${shots}/06-section.pdf`, bytes);
  const n = await pp.evaluate(async () => (await window.__uslmEditor.toPdf()).length);
  ok(n > 5000, "the API's toPdf() returns the PDF's bytes");
  await pp.close();
}

{
  const fp = await browser.newPage();
  await fp.goto(url);
  await fp.waitForSelector(".uslm-section");
  const input = fp.locator('[data-el="file-picker"]');
  await input.setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("§ 9. Opened from a file\n(a) One.\n(b) Two.") });
  await fp.waitForFunction(() => window.__uslmEditor.getText().startsWith("§ 9."));
  ok((await fp.textContent('[data-el="open-status"]')) === "Opened draft.txt.", "File › Open a file… opens a typed-text file");
  const xml = '<section xmlns="http://schemas.gpo.gov/xml/uslm" identifier="/us/usc/t5/s3"><num value="3">§ 3. </num><heading>From XML</heading><content>Text.</content></section>';
  await input.setInputFiles({ name: "s3.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await fp.waitForFunction(() => window.__uslmEditor.getText().startsWith("§ 3. From XML"));
  ok((await fp.textContent('[data-el="open-status"]')) === "Opened s3.xml: 1 section." && (await fp.inputValue('[data-el="title"]')) === "5", "a USLM XML file opens as typed text and sets the title");
  const [dl] = await Promise.all([fp.waitForEvent("download"), (async () => {
    await fp.click('[data-el="menubar"] summary:text("File")');
    await fp.click('[data-action="save-xml"]');
  })()]);
  ok(dl.suggestedFilename() === "usc-t5-s3.xml", `Download USLM XML names the file ${dl.suggestedFilename()}`);
  await fp.close();
}

{
  const lp = await browser.newPage();
  await lp.goto(url);
  await lp.waitForSelector(".uslm-section");
  const before = await lp.evaluate(() => window.__uslmEditor.getText());
  await lp.evaluate(() => window.__uslmEditor.setText("§ 1. Long\n" + "Text.\n".repeat(1_700_000)));
  const after = await lp.evaluate(() => window.__uslmEditor.getText());
  ok(after === before && /more than the editor holds \(10,000,000\)/.test(await lp.textContent('[data-el="open-status"]')), "a text longer than 10,000,000 characters is refused with a message");
  await lp.evaluate(() => window.__editor.cm.dispatch({ changes: { from: 0, insert: "x".repeat(10_000_001) } }));
  ok((await lp.evaluate(() => window.__uslmEditor.getText())) === before, "an edit that would pass 10,000,000 characters is refused");
  await lp.close();
}

// Selection matches: a one-letter selection marks nothing; a selected word marks its other occurrences.
{
  const matches = (len) =>
    page.evaluate((len) => {
      const cm = window.__editor.cm;
      const doc = cm.state.doc.toString();
      const words = doc.match(/\b[a-z]{4,}\b/g);
      const word = words.find((w) => words.indexOf(w) !== words.lastIndexOf(w));
      const at = doc.search(new RegExp(`\\b${word}\\b`));
      cm.dispatch({ selection: { anchor: at, head: at + (len || word.length) } });
      return new Promise((r) => requestAnimationFrame(() => r(document.querySelectorAll(".cm-selectionMatch").length)));
    }, len);
  ok((await matches(1)) === 0, "a one-letter selection highlights no other letters");
  ok((await matches(0)) > 0, "a selected word highlights its other occurrences");
}

await settle();
const t = await page.evaluate(() => window.__editor.timings);
ok(t.sections >= 1 && t.parsed <= t.sections && (await page.textContent('[data-el="timings"]')).startsWith("Render"), "the footer reports render and check timings");

ok(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
process.exit(failures ? 1 : 0);
