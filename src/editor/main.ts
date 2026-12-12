/**
 * The prototype page: typed source on the left (CodeMirror), the WYSIWYG view in
 * the middle (ProseMirror), the XML on the right, and the two checks underneath.
 *
 * The CodeMirror document is the document of record. Every change, from either
 * view, is a change to it; each change reparses the whole text and rebuilds the
 * WYSIWYG view and the XML from the new tree.
 */

import { isolateHistory, redo, undo } from "@codemirror/commands";
import { type Diagnostic as CMDiagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { Prec } from "@codemirror/state";
import { keymap as cmKeymap } from "@codemirror/view";
import { EditorView as CMView, basicSetup } from "codemirror";
import { keymap } from "prosemirror-keymap";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView as PMView } from "prosemirror-view";
import { validateXML } from "xmllint-wasm";
import { COMMANDS, type CommandName, runCommand } from "../core/commands.js";
import { type DraftingDiagnostic, draftingChecks } from "../core/drafting.js";
import { type Compiled, compile } from "../core/index.js";
import { printSection } from "../core/print.js";
import { SCHEMA_FILES, validateWith } from "../core/schema-files.js";
import { serializeDocument } from "../core/serialize.js";
import { codeSections, parseXml } from "../core/xml.js";
import { type SourceEdit, edgeDelete, editFromTransaction, enterEdit } from "./bridge.js";
import { fromSource, toDoc, toSource } from "./pm.js";
import { Library, readCitation } from "./library.js";
import usc01 from "../../fixtures/usc01.xml?raw";
import "./style.css";

const schemaRaw = import.meta.glob("../../schema/uslm-2.1.0/*.xsd", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const schemaFiles: Record<string, string> = {};
for (const f of SCHEMA_FILES) schemaFiles[f] = schemaRaw[`../../schema/uslm-2.1.0/${f}`];

const SAMPLE = [
  "§ 7. Definitions",
  "In this section—",
  "(a) In general.—The term—",
  "(1) “agency” means—",
  "(A) an Executive agency; and",
  "(B) a military department,",
  "^ and includes any office thereof; and",
  "(2) “person” has the meaning given in section 1.",
  "(b) Exception.—This section does not apply to—",
  "(1) the Congress;",
  "(2) the courts of the United States; or",
  "(3) the governments of the territories.",
  "(Pub. L. 118–1, § 2, Jan. 1, 2024, 137 Stat. 1.)",
].join("\n");

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Examples: every code section of usc01.xml, printed to typed text.
const examples = new Map<string, string>([["Sample: a definitions section", SAMPLE]]);
for (const s of codeSections(parseXml(usc01))) {
  const p = printSection(s);
  const id = s.getAttribute("identifier") ?? "";
  examples.set(`1 U.S.C. ${id.split("/s").pop()}${p.unsupported.length ? " (partial: " + p.unsupported.join(", ") + ")" : ""}`, p.text);
}
const picker = $<HTMLSelectElement>("example");
for (const k of examples.keys()) picker.add(new Option(k, k));

let current: Compiled;
let pendingCursor: number | null = null;
/**
 * A source offset with no text of its own (an empty line just made with Enter) is
 * shown at the start of the next textblock. While the selection stays there, edits
 * go to the remembered offset instead of that textblock's.
 */
let virtualCursor: { pos: number; src: number } | null = null;
const srcOf = (doc: Parameters<typeof toSource>[0], pos: number) =>
  virtualCursor && pos === virtualCursor.pos ? virtualCursor.src : toSource(doc, pos);
let validationTimer: ReturnType<typeof setTimeout> | undefined;
let validationRun = 0;

const cm = new CMView({
  doc: SAMPLE,
  parent: $("source"),
  extensions: [
    Prec.high(cmKeymap.of(COMMANDS.map((c) => ({ key: c.key, run: () => editorCommand(c.name, "cm") })))),
    basicSetup,
    lintGutter(),
    CMView.lineWrapping,
    CMView.updateListener.of((u) => {
      if (u.docChanged) render();
    }),
  ],
});

/** Apply an edit made in the WYSIWYG view to the source. Structural edits are their own undo step. */
function applySourceEdit(e: SourceEdit, structural = false) {
  pendingCursor = e.from + e.insert.length;
  cm.dispatch({
    changes: { from: e.from, to: e.to, insert: e.insert },
    selection: { anchor: pendingCursor },
    userEvent: structural ? "input.structure" : "input.type",
    annotations: structural ? isolateHistory.of("full") : [],
  });
}

const pmKeys = keymap({
  Enter: (state) => {
    const e = enterEdit(state, srcOf);
    if (e) applySourceEdit(e, true);
    return true;
  },
  Backspace: (state) => {
    const e = edgeDelete(state, false, cm.state.doc.toString(), srcOf);
    if (e) {
      applySourceEdit(e, true);
      return true;
    }
    return false;
  },
  Delete: (state) => {
    const e = edgeDelete(state, true, cm.state.doc.toString(), srcOf);
    if (e) {
      applySourceEdit(e, true);
      return true;
    }
    return false;
  },
  ...Object.fromEntries(COMMANDS.map((c) => [c.key, () => editorCommand(c.name, "pm")])),
  "Mod-z": () => undo(cm),
  "Mod-y": () => redo(cm),
  "Shift-Mod-z": () => redo(cm),
});

const pm = new PMView($("wysiwyg"), {
  state: EditorState.create({ doc: toDoc([], []), plugins: [pmKeys] }),
  dispatchTransaction(tr) {
    if (!tr.docChanged) {
      if (virtualCursor && tr.selectionSet && tr.selection.from !== virtualCursor.pos) virtualCursor = null;
      pm.updateState(pm.state.apply(tr));
      return;
    }
    const edit = editFromTransaction(pm.state.doc, tr, srcOf);
    if (edit) applySourceEdit(edit);
    else flash("That change cannot be expressed as an edit to the text; make it in the source pane.");
  },
});

/** The view the drafter last worked in: commands act at its cursor and return focus to it. */
let lastView: "cm" | "pm" = "cm";

/**
 * Runs a structural command at the cursor of `view` (the last one used when
 * omitted) as one edit to the typed text and one undo step.
 */
function editorCommand(name: CommandName, view: "cm" | "pm" = lastView): boolean {
  let from: number;
  let to: number;
  if (view === "pm") {
    const a = srcOf(pm.state.doc, pm.state.selection.from);
    const b = srcOf(pm.state.doc, pm.state.selection.to);
    if (a === null || b === null) {
      flash("Put the cursor in the text first.");
      return true;
    }
    [from, to] = [a, b];
  } else {
    ({ from, to } = cm.state.selection.main);
  }
  const r = runCommand(name, current.parse, from, to);
  if ("error" in r) {
    flash(r.error);
    return true;
  }
  pendingCursor = r.select[0];
  cm.dispatch({
    changes: { from: r.from, to: r.to, insert: r.insert },
    selection: { anchor: r.select[0], head: r.select[1] },
    userEvent: "input.structure",
    annotations: isolateHistory.of("full"),
  });
  (view === "pm" ? pm : cm).focus();
  return true;
}

function render() {
  const text = cm.state.doc.toString();
  const title = $<HTMLInputElement>("title").value.trim() || "0";
  current = compile(text, { title });

  const doc = toDoc(current.parse.sections, current.parse.provisions);
  const cursor = pendingCursor ?? cm.state.selection.main.head;
  pendingCursor = null;
  const found = fromSource(doc, cursor);
  const pos = Math.min(found.pos, doc.content.size);
  virtualCursor = found.exact ? null : { pos, src: cursor };
  let selection;
  try {
    selection = TextSelection.create(doc, pos);
  } catch {
    selection = undefined;
  }
  pm.updateState(EditorState.create({ doc, plugins: [pmKeys], selection }));

  $("xml").textContent = current.xml;

  const c = current.check;
  const badge = $("check");
  badge.className = "badge " + (c.ok ? "ok" : "bad");
  badge.textContent = c.ok
    ? `Text check passed: ${c.textNodes} text nodes, ${current.parse.tokens.length} markup tokens`
    : `Text check failed: ${c.failure?.reason}`;

  showProblems(text);
  scheduleValidation(title);
}

let problems: DraftingDiagnostic[] = [];

/** Parser and drafting diagnostics: underlines and gutter marks in the source, and the problems panel. */
function showProblems(text: string) {
  problems = [
    ...current.parse.diagnostics.filter((d) => d.code !== "ambiguous"),
    ...draftingChecks(current.parse),
  ].sort((a, b) => a.span[0] - b.span[0]);

  const applyFix = (f: { from: number; to: number; insert: string }) => {
    cm.dispatch({ changes: f, selection: { anchor: f.from + f.insert.length }, userEvent: "input.fix" });
    cm.focus();
  };
  const cmDiagnostics: CMDiagnostic[] = problems.map((d) => ({
    from: d.span[0],
    to: Math.max(d.span[1], d.span[0]),
    severity: d.severity,
    source: d.code,
    message: d.message,
    actions: d.fixes?.map((f) => ({ name: f.label, apply: () => applyFix(f) })),
  }));
  cm.dispatch(setDiagnostics(cm.state, cmDiagnostics));

  const count = (sev: string) => problems.filter((d) => d.severity === sev).length;
  const [e, w, i] = [count("error"), count("warning"), count("info")];
  $("problem-count").textContent = problems.length
    ? `${e} ${e === 1 ? "error" : "errors"}, ${w} ${w === 1 ? "warning" : "warnings"}, ${i} ${i === 1 ? "note" : "notes"}`
    : "No problems";

  const list = $("diagnostics");
  list.replaceChildren();
  for (const d of problems) {
    const li = document.createElement("li");
    li.className = d.severity;
    li.dataset.code = d.code;
    const line = text.slice(0, d.span[0]).split(/\r\n|\n|\r/).length;
    const go = document.createElement("button");
    go.type = "button";
    go.className = "problem-go";
    go.textContent = `Line ${line}: ${d.message}`;
    go.onclick = () => {
      cm.dispatch({ selection: { anchor: d.span[0], head: d.span[1] }, scrollIntoView: true });
      cm.focus();
    };
    li.append(go);
    for (const f of d.fixes ?? []) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "problem-fix";
      b.textContent = f.label;
      b.onclick = () => applyFix(f);
      li.append(b);
    }
    list.append(li);
  }
}

function scheduleValidation(title: string) {
  const schemaBadge = $("schema");
  schemaBadge.className = "badge pending";
  schemaBadge.textContent = "Schema check: waiting";
  clearTimeout(validationTimer);
  const run = ++validationRun;
  const sections = current.parse.sections;
  validationTimer = setTimeout(async () => {
    schemaBadge.textContent = "Schema check: running (USLM 2.1.0)";
    try {
      const r = await validateWith(validateXML as never, schemaFiles, serializeDocument(sections, title));
      if (run !== validationRun) return;
      schemaBadge.className = "badge " + (r.valid ? "ok" : "bad");
      schemaBadge.textContent = r.valid
        ? "Schema check passed: USLM 2.1.0"
        : `Schema check failed: ${r.errors[0]?.message.replace(/^.*?error : /, "") ?? "invalid"}`;
      schemaBadge.title = r.errors.map((e) => e.message).join("\n");
    } catch (e) {
      if (run !== validationRun) return;
      schemaBadge.className = "badge bad";
      schemaBadge.textContent = `Schema check could not run: ${(e as Error).message}`;
    }
  }, 900);
}

function flash(message: string) {
  const f = $("flash");
  f.textContent = message;
  f.hidden = false;
  setTimeout(() => (f.hidden = true), 3000);
}

picker.onchange = () => {
  const text = examples.get(picker.value) ?? "";
  if (picker.value.startsWith("1 U.S.C.")) $<HTMLInputElement>("title").value = "1";
  cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text } });
  openStatus.textContent = "";
};
$<HTMLInputElement>("title").oninput = render;

// The build's commit, in the footer.
if (__COMMIT__) {
  const a = $<HTMLAnchorElement>("build-commit");
  a.textContent = __COMMIT__.slice(0, 7);
  a.href = `https://github.com/aih/text-to-uscode/commit/${__COMMIT__}`;
  a.title = __COMMIT__;
}

// The structure toolbar.
$("source").addEventListener("focusin", () => (lastView = "cm"));
$("wysiwyg").addEventListener("focusin", () => (lastView = "pm"));
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const keyLabel = (k: string) => k.replace("Mod", isMac ? "⌘" : "Ctrl").replace("Shift", isMac ? "⇧" : "Shift").replace(/-/g, isMac ? "" : "+");
for (const c of COMMANDS) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = c.label;
  b.dataset.command = c.name;
  b.title = `${c.title} (${keyLabel(c.key)})`;
  b.setAttribute("aria-keyshortcuts", c.key.replace("Mod", isMac ? "Meta" : "Control"));
  // Keep the editor's selection: the button does not take focus on press.
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => editorCommand(c.name);
  $("toolbar").append(b);
}

// The section picker, over the library the deploy prints from OLRC's release.
const library = new Library(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/sections`);
const openTitle = $<HTMLSelectElement>("open-title");
const openSection = $<HTMLInputElement>("open-section");
const openStatus = $("open-status");

async function fillSuggestions() {
  const list = $("open-sections");
  list.replaceChildren();
  const sections = await library.sectionsOf(openTitle.value);
  list.append(...sections.map(([n, h, u]) => new Option(`${n} — ${h}${u.length ? " (partial)" : ""}`, n)));
}

async function openSectionOf(num: string, number: string, updateHash = true) {
  openStatus.textContent = "Opening…";
  try {
    const o = await library.open(num, number);
    $<HTMLInputElement>("title").value = o.title.num;
    openTitle.value = o.title.num;
    openSection.value = o.number;
    cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: o.text } });
    const from = o.title.release ? `, release point ${o.title.release}` : "";
    const partial = o.unsupported.length ? ` Printed in part: ${o.unsupported.join(", ")} kept as plain text.` : "";
    openStatus.textContent = `${o.title.num} U.S.C. ${o.number} (${o.title.schema}${from}).${partial}`;
    if (updateHash) history.replaceState(null, "", `#t${o.title.num}/s${o.number}`);
  } catch (e) {
    openStatus.textContent = (e as Error).message;
  }
}

openTitle.onchange = () => {
  openSection.value = "";
  fillSuggestions().catch((e) => (openStatus.textContent = (e as Error).message));
};
$<HTMLFormElement>("open-form").onsubmit = (ev) => {
  ev.preventDefault();
  const c = readCitation(openSection.value);
  if (!c) {
    openStatus.textContent = "Type a section number (1983), a title and section (42/1983) or a citation (42 U.S.C. 1983).";
    return;
  }
  const [title, number] = c;
  if (title && title !== openTitle.value) {
    openTitle.value = title;
    fillSuggestions().catch(() => {});
  }
  openSectionOf(title ?? openTitle.value, number);
};

library.load().then(async (ok) => {
  if (!ok) return;
  for (const t of library.titles) openTitle.add(new Option(`${t.num}${t.name ? " — " + t.name : ""}`, t.num));
  $("open-form").hidden = false;
  const m = /^#t([0-9]+[a-z]?)\/s(.+)$/i.exec(location.hash);
  openTitle.value = m && library.titles.some((t) => t.num === m[1].toLowerCase()) ? m[1].toLowerCase() : library.titles[0].num;
  await fillSuggestions().catch(() => {});
  if (m) await openSectionOf(m[1], decodeURIComponent(m[2]), false);
});

render();

// For the browser tests.
Object.assign(window, { __editor: { cm, pm, library, get current() { return current; }, get problems() { return problems; } } });
