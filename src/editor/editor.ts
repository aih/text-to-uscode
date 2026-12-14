/**
 * The editor: typed source (CodeMirror), the WYSIWYG view (ProseMirror), the XML,
 * and the checks, mounted into an element of the host page by `mountEditor`.
 *
 * The CodeMirror document is the document of record. Every change, from either
 * view, is a change to it; each change reparses the edited section and rebuilds
 * the WYSIWYG view and the XML from the new tree. The editor keeps no state
 * outside the element it is mounted on and talks to no server except to read
 * the section library, when one is configured.
 */

import { isolateHistory, redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { type Diagnostic as CMDiagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { Compartment, Prec, EditorState as CMState } from "@codemirror/state";
import { EditorView as CMView, closeHoverTooltips, keymap as cmKeymap } from "@codemirror/view";
import { keymap } from "prosemirror-keymap";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView as PMView } from "prosemirror-view";
import { validateXML } from "xmllint-wasm";
import { COMMANDS, type CommandName, runCommand } from "../core/commands.js";
import { DOC_MAX, type DraftingDiagnostic, draftingChecks } from "../core/drafting.js";
import { IncrementalParser } from "../core/incremental.js";
import { compile } from "../core/index.js";
import type { ParseResult } from "../core/parse.js";
import { AMENDMENT_SAMPLE, APPROPRIATIONS_SAMPLE, BILL_SAMPLE, RESOLUTION_SAMPLE, SECTION_SAMPLE } from "../core/samples.js";
import type { CheckedVersion } from "./checked.js";
import { problemsOf } from "../core/problems.js";
import { printSection } from "../core/print.js";
import { SCHEMA_FILES, validateWith } from "../core/schema-files.js";
import { type BillInfo, billSections } from "../core/bill.js";
import { amendmentInfoOf, billInfoOf, wholeDocument as documentOf } from "../core/document.js";
import { type AmendmentTarget, amendmentTarget, setAmendmentTarget } from "../core/amendment.js";
import { type Execution, executeAmendment, executeBill, lawCitations, lawSource, setLaw } from "../core/execute.js";
import { type GetDocument, readPrint } from "../core/printlines.js";
import { serializeDocument, serializeSections } from "../core/serialize.js";
import { codeSections, parseXml } from "../core/xml.js";
import { type SourceEdit, edgeDelete, editFromTransaction, enterEdit } from "./bridge.js";
import { fromSource, toDoc, toSource } from "./pm.js";
import { Library, readCitation } from "./library.js";
import { type XElement, textNodes } from "../core/tree.js";
import usc01 from "../../fixtures/usc01.xml?raw";
import { markup } from "./markup.js";
import { editorSetup } from "./setup.js";
import { fromUslm } from "../core/api.js";
import { makePdf, printView } from "./print.js";
import type { CheckedResult, EditorEvents, EditorOptions, PaneName, UslmEditor } from "./types.js";
import "./style.css";

const schemaRaw = import.meta.glob("../../schema/uslm-2.1.0/*.xsd", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const schemaFiles: Record<string, string> = {};
for (const f of SCHEMA_FILES) schemaFiles[f] = schemaRaw[`../../schema/uslm-2.1.0/${f}`];

export const SAMPLE = SECTION_SAMPLE;


// Examples: every code section of usc01.xml, printed to typed text.
/** Examples by the label the open box lists them under. */
const examples = new Map<string, string>([
  ["Sample: a definitions section", SAMPLE],
  ["Sample: a bill that amends the law", BILL_SAMPLE],
  ["Sample: a simple resolution", RESOLUTION_SAMPLE],
  ["Sample: an appropriations bill", APPROPRIATIONS_SAMPLE],
  ["Sample: an amendment to the sample bill", AMENDMENT_SAMPLE],
]);
/** Title 1's sections from the bundled fixtures/usc01.xml, by number: the library when no other is deployed. */
const bundled = new Map<string, { heading: string; text: string; unsupported: string[] }>();
for (const s of codeSections(parseXml(usc01))) {
  const p = printSection(s);
  const id = s.getAttribute("identifier") ?? "";
  const heading = Array.from(s.childNodes).find((c) => (c as Element).localName === "heading")?.textContent ?? "";
  bundled.set(id.split("/s").pop() ?? "", { heading: heading.replace(/\s+/g, " ").trim(), text: p.text, unsupported: p.unsupported });
}

/** Where the panes start: the XML pane and the toolbar hidden. */
const DEFAULT_PANES: Record<PaneName, boolean> = { source: true, wysiwyg: true, xml: false, changes: false, toolbar: false, problems: true };

/**
 * Mounts the editor in `root` and returns its API. The element's contents are
 * replaced; give it a height (the editor fills it). Call `destroy()` before
 * removing the element.
 */
export function mountEditor(root: HTMLElement, options: EditorOptions = {}): UslmEditor {
const panes: Record<PaneName, boolean> = { ...DEFAULT_PANES, ...options.panes };
root.classList.add("uslm-editor");
root.innerHTML = markup({
  heading: options.heading ?? "USLM Editor",
  menus: options.menus ?? true,
  openBox: options.openBox ?? true,
  save: !!options.onSave,
  panes,
});
const $ = <T extends HTMLElement>(name: string) => root.querySelector(`[data-el="${name}"]`) as T;
let readOnly = !!options.readOnly;
const editable = new Compartment();
let destroyed = false;
const cleanups: (() => void)[] = [];
function listen(target: EventTarget, type: string, fn: (e: Event) => void) {
  target.addEventListener(type, fn);
  cleanups.push(() => target.removeEventListener(type, fn));
}
const handlers: { [K in keyof EditorEvents]: Set<EditorEvents[K]> } = { change: new Set(), checked: new Set(), save: new Set() };
if (options.onChange) handlers.change.add(options.onChange);
if (options.onChecked) handlers.checked.add(options.onChecked);
if (options.onSave) handlers.save.add(options.onSave);
function emit<K extends keyof EditorEvents>(type: K, value: Parameters<EditorEvents[K]>[0]) {
  for (const fn of handlers[type]) {
    try {
      (fn as (v: typeof value) => void)(value);
    } catch (e) {
      console.error(e);
    }
  }
}
const saveHandlers = () => handlers.save.size > 0;
const toProblem = (d: DraftingDiagnostic) => ({ severity: d.severity, code: d.code, message: d.message, from: d.span[0], to: d.span[1] });
function result(): CheckedResult {
  flushRender();
  const text = cm.state.doc.toString();
  const c = compile(text, { title: titleNow() });
  return { text, xml: c.xml, ok: c.check.ok, failure: c.check.failure?.reason, problems: problemsOf(c.parse, draftingChecks).map(toProblem) };
}
function titleNow() {
  return $<HTMLInputElement>("title").value.trim() || "0";
}
async function emitSave() {
  const doc = { ...result(), title: titleNow(), document: documentXml() };
  emit("save", doc);
}
function documentXml() {
  flushRender();
  return wholeDocument(current.parse, titleNow());
}
/** The parse as a whole USLM document: a `<uscDoc>` of sections, or a bill or resolution with its `meta`. */
const wholeDocument = documentOf;
const billOf = (parse: ParseResult): BillInfo | undefined => billInfoOf(parse);
const fromXml = options.xml !== undefined ? fromUslm(options.xml) : null;
const initialText = options.text ?? fromXml?.text ?? (options.sample === false ? "" : SAMPLE);
$<HTMLInputElement>("title").value = options.title ?? fromXml?.title ?? "1";

/** The parse of the text in the source pane; the XML and the text check arrive from the checks worker. */
let current: { parse: ParseResult };
let checked: CheckedVersion | null = null;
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
  doc: initialText,
  parent: $("source"),
  extensions: [
    Prec.high(cmKeymap.of([
      ...COMMANDS.map((c) => ({ key: c.key, run: () => !readOnly && editorCommand(c.name, "cm") })),
      { key: "Mod-s", run: () => (saveHandlers() ? (void emitSave(), true) : false) },
      { key: "Mod-o", run: () => (readOnly ? false : (filePicker.click(), true)) },
    ])),
    editorSetup,
    CMState.transactionFilter.of((tr) => {
      if (!tr.docChanged || tr.newDoc.length <= DOC_MAX || tr.newDoc.length <= tr.startState.doc.length) return tr;
      queueMicrotask(() => {
        openStatus.textContent = tooLong(tr.newDoc.length);
        say(openStatus.textContent);
      });
      return [];
    }),
    editable.of([CMView.editable.of(!readOnly), CMState.readOnly.of(readOnly)]),
    lintGutter(),
    CMView.lineWrapping,
    CMView.contentAttributes.of({ "aria-label": "Typed text", "aria-multiline": "true", tabindex: "0" }),
    CMView.updateListener.of((u) => {
      if (u.docChanged) emit("change", { text: u.state.doc.toString() });
      if (u.docChanged) scheduleRender(fromView || u.transactions.some((t) => t.isUserEvent("input.structure")));
      else if (u.selectionSet && current) showEditing();
    }),
  ],
});

/** Apply an edit made in the WYSIWYG view to the source. Structural edits are their own undo step. */
function applySourceEdit(e: SourceEdit, structural = false) {
  pendingCursor = e.from + e.insert.length;
  fromView = true;
  cm.dispatch({
    changes: { from: e.from, to: e.to, insert: e.insert },
    selection: { anchor: pendingCursor },
    userEvent: structural ? "input.structure" : "input.type",
    annotations: structural ? isolateHistory.of("full") : [],
  });
  fromView = false;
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
  ...Object.fromEntries(COMMANDS.map((c) => [c.key, () => !readOnly && editorCommand(c.name, "pm")])),
  "Mod-s": () => (saveHandlers() ? (void emitSave(), true) : false),
  "Mod-z": () => undo(cm),
  "Mod-y": () => redo(cm),
  "Shift-Mod-z": () => redo(cm),
});

const pm = new PMView($("wysiwyg"), {
  state: EditorState.create({ doc: toDoc([], []), plugins: [pmKeys] }),
  editable: () => !readOnly,
  attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "As printed", tabindex: "0" },
  dispatchTransaction(tr) {
    if (!tr.docChanged) {
      if (virtualCursor && tr.selectionSet && tr.selection.from !== virtualCursor.pos) virtualCursor = null;
      pm.updateState(pm.state.apply(tr));
      if (tr.selectionSet) showEditing();
      return;
    }
    const edit = editFromTransaction(pm.state.doc, tr, srcOf);
    if (edit) applySourceEdit(edit);
    else flash("That change cannot be expressed as an edit to the text; make it in the source pane.");
  },
});

/** Text of a parsed element, without its markup. */
const plain = (e: XElement | undefined): string => (e ? textNodes(e.children).map((t) => t.text).join("") : "");

/**
 * The title and the section the cursor is in, at the top of the page:
 * "Title 42 · § 1983. Civil action for deprivation of rights".
 */
function showEditing() {
  const title = $<HTMLInputElement>("title").value.trim();
  const named = library.titles.find((t) => t.num === title.toLowerCase());
  const box = $("editing");
  const bill = billOf(current.parse);
  const amendment = amendmentInfoOf(current.parse);
  // A measure's identifiers come from its preface, so the title field is hidden and the measure is named instead.
  box.querySelector<HTMLElement>(".editing-title")!.hidden = !!(bill || amendment);
  box.querySelector<HTMLElement>(".editing-name")!.textContent = bill ? billLabels(bill).head : amendment ? amendmentLabels(amendment).head : named?.name ? ` — ${named.name}` : "";
  if (amendment) {
    const k = amendment.instructions.filter((i) => i.span[0] <= cm.state.selection.main.head).length;
    const n = amendment.instructions.length;
    box.querySelector<HTMLElement>(".editing-section")!.textContent = n ? `Instruction ${Math.max(k, 1)} of ${n}` : "No instruction";
    return;
  }
  const sections = bill ? billSections(current.parse.sections[0]) : current.parse.sections;
  const at =
    lastView === "pm" && document.activeElement?.closest('[data-el="wysiwyg"]')
      ? (srcOf(pm.state.doc, pm.state.selection.head) ?? cm.state.selection.main.head)
      : cm.state.selection.main.head;
  let section = sections[0];
  for (const s of sections) {
    const first = textNodes([s])[0];
    if (first && first.span[0] <= at) section = s;
  }
  const kid = (name: string) => section?.children.find((c): c is XElement => c.kind === "element" && c.name === name);
  const num = plain(kid("num")).trim();
  const heading = plain(kid("heading")).trim();
  const label = section ? [num || "Unnumbered section", heading].filter(Boolean).join(" ") : "";
  const more = sections.length > 1 ? ` (${sections.indexOf(section) + 1} of ${sections.length})` : "";
  box.querySelector<HTMLElement>(".editing-section")!.textContent = label ? label + more : "No section";
}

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
  flushRender();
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

/** Milliseconds spent in each step of the last render, and in the last run of the checks. */
let timings = { parse: 0, view: 0, total: 0, checks: 0, sections: 0, parsed: 0 };

/** True while an edit made in the WYSIWYG view is being applied to the source. */
let fromView = false;
let renderFrame = 0;
const parser = new IncrementalParser();

/**
 * Edits typed in the source are rendered once per animation frame, so a burst of
 * keys costs one render. Edits from the WYSIWYG view and from commands render at
 * once: the view's next edit is mapped through the document this render builds.
 */
function scheduleRender(now: boolean) {
  if (now) {
    flushRender();
    render();
    return;
  }
  if (!renderFrame) renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    render();
  });
}

/** Renders a scheduled render now, if there is one. */
function flushRender() {
  if (!renderFrame) return;
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  render();
}

function render() {
  const t0 = performance.now();
  const text = cm.state.doc.toString();
  const title = $<HTMLInputElement>("title").value.trim() || "0";
  current = { parse: parser.parse(text, { title }) };
  version++;
  const t1 = performance.now();

  const doc = toDoc(current.parse.sections, current.parse.provisions, parser.origins);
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
  const t2 = performance.now();

  showEditing();
  requestChecks(text, title);
  lookUpLaw(text);
  scheduleChanges();
  const t3 = performance.now();
  scheduleValidation(title);
  timings = { ...timings, parse: t1 - t0, view: t2 - t1, total: t3 - t0, sections: parser.last.pieces, parsed: parser.last.parsed };
  showTimings();
}

/** The XML pane, the text check badge and the problems panel, for one checked version. */
function showChecked(c: CheckedVersion) {
  checked = c;
  $("xml").textContent = c.xml;
  const badge = $("check");
  badge.className = "badge " + (c.check.ok ? "ok" : "bad");
  badge.textContent = c.check.ok
    ? `Text check passed: ${c.check.textNodes} text nodes, ${c.tokens} markup tokens`
    : `Text check failed: ${c.check.failure?.reason}`;
  timings.checks = c.ms;
  showProblems(cm.state.doc.toString(), c.problems, c.version);
  showTimings();
  announceChecks();
  emit("checked", { text: cm.state.doc.toString(), xml: c.xml, ok: c.check.ok, failure: c.check.failure?.reason, problems: c.problems.map(toProblem) });
}

/** The version of the text the last render parsed; the checks shown are for `problemsVersion`. */
let version = 0;
let problemsVersion = -1;
let checksBusy = false;
let checksQueued: { version: number; text: string; title: string } | null = null;
const checks = typeof Worker === "undefined" ? null : new Worker(new URL("./checks.worker.ts", import.meta.url), { type: "module" });

/** Sends the text to the checks worker; while it is busy, only the newest text waits. */
function requestChecks(text: string, title: string) {
  const job = { version, text, title };
  if (!checks) {
    const t = performance.now();
    const c = compile(text, { title });
    showChecked({ version, xml: c.xml, check: c.check, tokens: c.parse.tokens.length, problems: problemsOf(c.parse, draftingChecks), ms: performance.now() - t });
    return;
  }
  if (checksBusy) checksQueued = job;
  else {
    checksBusy = true;
    checks.postMessage(job);
  }
}

checks?.addEventListener("message", (e: MessageEvent<CheckedVersion>) => {
  if (destroyed) return;
  checksBusy = false;
  if (checksQueued) {
    const next = checksQueued;
    checksQueued = null;
    checksBusy = true;
    checks.postMessage(next);
  } else if (e.data.version === version) {
    showChecked(e.data);
  }
});

function showTimings() {
  const t = timings;
  $("timings").textContent = `Render ${t.total.toFixed(1)} ms (parse ${t.parse.toFixed(1)}, view ${t.view.toFixed(1)}; ${t.parsed} of ${t.sections} ${t.sections === 1 ? "section" : "sections"} parsed) · XML, text check and problems ${t.checks.toFixed(1)} ms in a worker`;
}

let problems: DraftingDiagnostic[] = [];

/** Parser and drafting diagnostics: underlines and gutter marks in the source, and the problems panel. */
function showProblems(text: string, list_: DraftingDiagnostic[], forVersion: number) {
  problems = list_;
  problemsVersion = forVersion;
  const lineStarts = [0];
  for (const m of text.matchAll(/\r\n|\n|\r/g)) lineStarts.push((m.index ?? 0) + m[0].length);
  const lineOf = (at: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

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
    const line = lineOf(d.span[0]);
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
  const parsed = current.parse;
  validationTimer = setTimeout(async () => {
    schemaBadge.textContent = "Schema check: running (USLM 2.1.0)";
    try {
      const r = await validateWith(validateXML as never, schemaFiles, wholeDocument(parsed, title));
      if (run !== validationRun) return;
      schemaBadge.className = "badge " + (r.valid ? "ok" : "bad");
      schemaBadge.textContent = r.valid
        ? "Schema check passed: USLM 2.1.0"
        : `Schema check failed: ${r.errors[0]?.message.replace(/^.*?error : /, "") ?? "invalid"}`;
      schemaBadge.title = r.errors.map((e) => e.message).join("\n");
      announceChecks();
    } catch (e) {
      if (run !== validationRun) return;
      schemaBadge.className = "badge bad";
      schemaBadge.textContent = `Schema check could not run: ${(e as Error).message}`;
    }
  }, 900);
}

function flash(message: string) {
  const f = $("flash");
  say(message);
  f.textContent = message;
  f.hidden = false;
  setTimeout(() => (f.hidden = true), 3000);
}

/**
 * Status messages for assistive technology: the checks' outcome and the problem count,
 * read out a second after they settle and only when they differ from the last one read.
 */
let announced = "";
let announceTimer: ReturnType<typeof setTimeout> | undefined;
function say(message: string) {
  const region = $("announce");
  region.textContent = "";
  requestAnimationFrame(() => (region.textContent = message));
}
function announceChecks() {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    if (!checked) return;
    const schema = $("schema").classList.contains("bad") ? " Schema check failed." : "";
    const message = `${checked.check.ok ? "Text check passed" : "Text check failed"}. ${$("problem-count").textContent}.${schema}`;
    if (message === announced) return;
    announced = message;
    say(message);
  }, 1000);
}

$<HTMLInputElement>("title").oninput = () => scheduleRender(true);

// The structure toolbar.
$("source").addEventListener("focusin", () => (lastView = "cm"));
$("wysiwyg").addEventListener("focusin", () => (lastView = "pm"));
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const keyLabel = (k: string) => k.replace("Mod", isMac ? "⌘" : "Ctrl").replace("Shift", isMac ? "⇧" : "Shift").replace(/-/g, isMac ? "" : "+");
for (const c of COMMANDS) {
  const item = document.createElement("button");
  item.type = "button";
  item.dataset.command = c.name;
  item.title = c.title;
  item.innerHTML = `<span></span><kbd></kbd>`;
  item.querySelector("span")!.textContent = c.label;
  item.querySelector("kbd")!.textContent = keyLabel(c.key);
  item.onmousedown = (e) => e.preventDefault();
  item.onclick = () => {
    closeMenus();
    editorCommand(c.name);
  };
  $("insert-menu").append(item);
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

// The open box: one field for examples and for any section of the US Code.
const library = new Library(options.library || "");
const openSection = $<HTMLInputElement>("open-section") ?? document.createElement("input");
const openStatus = $("open-status") ?? document.createElement("span");
let hasLibrary = false;
/** The title the last section came from: a bare section number is read in it. */
let openTitleNum = "1";
let suggested = "";

/** Fills the box's suggestions: examples and titles, or the sections of the title being typed. */
async function suggest() {
  const typed = openSection.value;
  const m = /^\s*(\d+[a-zA-Z]?)\s*(?:\/|U\.?\s*S\.?\s*C\.?|USC)/i.exec(typed);
  const key = m ? `t${m[1].toLowerCase()}` : "top";
  if (key === suggested) return;
  suggested = key;
  const list = $("open-sections");
  const options: HTMLOptionElement[] = [];
  if (!m) {
    for (const k of examples.keys()) options.push(new Option(k, k));
    if (hasLibrary) for (const t of library.titles) options.push(new Option(`Title ${t.num}${t.name ? " — " + t.name : ""}`, `${t.num}/`));
    else for (const [n, b] of bundled) options.push(new Option(b.heading, `1/${n}`));
  } else {
    const num = m[1].toLowerCase();
    try {
      const sections = hasLibrary ? await library.sectionsOf(num) : num === "1" ? [...bundled].map(([n, b]): [string, string, string[]] => [n, b.heading, b.unsupported]) : [];
      for (const [n, h, u] of sections) options.push(new Option(`${h}${u.length ? " (partial)" : ""}`, `${num}/${n}`));
    } catch {
      // A title the library does not hold: no suggestions.
    }
  }
  if (suggested === key) list.replaceChildren(...options);
}

/** Counts loads: an open that resolves after a later load has started is dropped. */
let loads = 0;

const tooLong = (n: number) =>
  `${n.toLocaleString("en-US")} characters is more than the editor holds (${DOC_MAX.toLocaleString("en-US")}). Open a chapter or a section instead.`;

function load(text: string, status: string, title?: string) {
  loads++;
  if (text.length > DOC_MAX) {
    openStatus.textContent = tooLong(text.length);
    say(openStatus.textContent);
    return;
  }
  if (title) {
    openTitleNum = title;
    $<HTMLInputElement>("title").value = title;
  }
  cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text } });
  openStatus.textContent = status;
}

async function openSectionOf(num: string, number: string, updateHash = true) {
  openStatus.textContent = "Opening…";
  const ticket = ++loads;
  try {
    if (!hasLibrary) {
      const b = num === "1" ? bundled.get(number) : undefined;
      if (!b) throw new Error(num === "1" ? `Title 1 has no section ${number}.` : `Only Title 1 is available here.`);
      load(b.text, `1 U.S.C. ${number} (bundled USLM 2 sample).`, "1");
    } else {
      const o = await library.open(num, number);
      if (ticket !== loads) return;
      const from = o.title.release ? `, release point ${o.title.release}` : "";
      const partial = o.unsupported.length ? ` Printed in part: ${o.unsupported.join(", ")} kept as plain text.` : "";
      load(o.text, `${o.title.num} U.S.C. ${o.number} (${o.title.schema}${from}).${partial}`, o.title.num);
      number = o.number;
    }
    openSection.value = `${num}/${number}`;
    if (updateHash && options.hash) history.replaceState(null, "", `#t${num}/s${number}`);
  } catch (e) {
    if (ticket === loads) openStatus.textContent = (e as Error).message;
  }
}

openSection.addEventListener("input", () => void suggest());
openSection.addEventListener("focus", () => void suggest());
const openForm = $<HTMLFormElement>("open-form");
if (openForm) openForm.onsubmit = (ev) => {
  ev.preventDefault();
  const typed = openSection.value.trim();
  const example = examples.get(typed);
  if (example !== undefined) {
    load(example, typed);
    if (options.hash) history.replaceState(null, "", location.pathname + location.search);
    return;
  }
  const c = readCitation(typed);
  if (!c) {
    openStatus.textContent = "Type a title and section (42/1983), a citation (42 U.S.C. 1983) or a section number, or pick an example.";
    return;
  }
  const [title, number] = c;
  openSectionOf(title ?? openTitleNum, number);
};

const libraryReady: Promise<unknown> = !options.library
  ? Promise.resolve()
  : library.load().then(async (ok) => {
    if (destroyed) return;
    hasLibrary = ok;
    suggested = "";
    showEditing();
    const m = options.hash ? /^#t([0-9]+[a-z]?)\/s(.+)$/i.exec(location.hash) : null;
    if (m && !options.text && !options.xml) await openSectionOf(m[1].toLowerCase(), decodeURIComponent(m[2]), false);
  });

// The toolbar is one tab stop; the arrow keys, Home and End move along it.
const toolbarEl = $("toolbar");
const toolButtons = () => Array.from(toolbarEl.querySelectorAll<HTMLButtonElement>("button"));
toolButtons().forEach((b, i) => (b.tabIndex = i === 0 ? 0 : -1));
toolbarEl.addEventListener("keydown", (e) => {
  const buttons = toolButtons();
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const next = buttons[(to + buttons.length) % buttons.length];
  for (const b of buttons) b.tabIndex = b === next ? 0 : -1;
  next.focus();
});

$("skip").addEventListener("click", () => cm.focus());

// Menus: closed until opened, one open at a time; Escape or a click elsewhere closes them.
const menus = Array.from(root.querySelectorAll<HTMLDetailsElement>('[data-el="menubar"] details'));
function closeMenus(except?: HTMLDetailsElement) {
  for (const d of menus) if (d !== except) d.open = false;
}
for (const d of menus) d.addEventListener("toggle", () => d.open && closeMenus(d));
listen(document, "click", (e) => {
  if (!(e.target as Element).closest?.('[data-el="menubar"]')) closeMenus();
});
// Escape closes a problem's hover card wherever the keyboard focus is.
listen(document, "keydown", (e) => {
  if ((e as KeyboardEvent).key === "Escape" && root.querySelector(".cm-tooltip-hover")) cm.dispatch({ effects: closeHoverTooltips });
});
listen(document, "keydown", (e) => {
  if ((e as KeyboardEvent).key === "Escape" && menus.some((d) => d.open)) {
    const open = menus.find((d) => d.open)!;
    closeMenus();
    open.querySelector("summary")?.focus();
  }
});

/** The running head's two halves and a base for file names, from the title and the sections. */
function pageLabels() {
  flushRender();
  const bill = billOf(current.parse);
  if (bill) return billLabels(bill);
  const amendment = amendmentInfoOf(current.parse);
  if (amendment) return amendmentLabels(amendment);
  const title = titleNow();
  const named = library.titles.find((t) => t.num === title.toLowerCase());
  const head = `Title ${title}${named?.name ? `—${named.name}` : ""}`;
  const labels = current.parse.sections.map((s) => {
    const kid = (name: string) => s.children.find((c): c is XElement => c.kind === "element" && c.name === name);
    return { num: plain(kid("num")).trim(), heading: plain(kid("heading")).trim() };
  });
  const one = (l: { num: string; heading: string }) => [l.num || "Unnumbered section", l.heading].filter(Boolean).join(" ");
  const section = labels.length === 1 ? one(labels[0]) : labels.length ? `${labels[0].num} to ${labels[labels.length - 1].num}` : "";
  const value = (l?: { num: string }) => l?.num.replace(/^§+\s*/, "").replace(/\.$/, "").trim() ?? "";
  const file = `usc-t${title}` + (labels.length ? `-s${value(labels[0])}` + (labels.length > 1 ? `-${value(labels[labels.length - 1])}` : "") : "");
  return { head, section, file: file.replace(/[^\w.-]+/g, "_"), title: `${title} U.S.C. ${labels.map(value).join(", ")}`.trim() };
}

/** A measure's running head and file name: `119th Congress, H.R. 2347` and `BILLS-119hr2347`. */
function billLabels(bill: BillInfo, root: XElement = current.parse.sections[0]) {
  const find = (e: XElement, name: string): XElement | undefined => {
    for (const c of e.children) {
      if (c.kind !== "element" || c.name === "quotedContent") continue;
      if (c.name === name) return c;
      const r = find(c, name);
      if (r) return r;
    }
  };
  const number = (plain(find(root, "dc:type")) + plain(find(root, "docNumber"))).trim() || (bill.kind === "resolution" ? "Resolution" : "Bill");
  const congress = bill.congress ? `${bill.congress}${ordinal(Number(bill.congress))} Congress` : "";
  const head = [congress, number].filter(Boolean).join(", ");
  const n = billSections(root).length;
  const file = `BILLS-${bill.congress ?? "0"}${bill.type ?? (bill.kind === "resolution" ? "hres" : "hr")}${bill.number ?? "0"}`;
  return { head, section: `${n} section${n === 1 ? "" : "s"}`, file: file.replace(/[^\w.-]+/g, "_"), title: number };
}
/** An amendment's running head and file name: `Amendment to H.R. 2347` and `amendment-to-hr2347`. */
function amendmentLabels(a: NonNullable<ReturnType<typeof amendmentInfoOf>>) {
  const head = `${a.degree === "second" ? "Amendment to the amendment" : "Amendment"}${a.target ? ` to ${a.target}` : ""}${a.number ? ` (SA ${a.number})` : ""}`;
  const n = a.instructions.length;
  const file = `amendment${a.target ? `-to-${a.target.replace(/[ .]/g, "").toLowerCase()}` : ""}${a.number ? `-sa${a.number}` : ""}`;
  return { head, section: `${n} instruction${n === 1 ? "" : "s"}`, file, title: head };
}
const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

async function printNow() {
  const l = pageLabels();
  await printView(pm.dom, { head: l.head, section: l.section, title: l.file });
}

async function pdfNow(): Promise<Uint8Array> {
  const l = pageLabels();
  return makePdf(serializeSections(current.parse.sections), { head: l.head, title: l.title });
}

async function downloadPdf() {
  say("Making the PDF.");
  try {
    const bytes = await pdfNow();
    download(`${pageLabels().file}.pdf`, bytes, "application/pdf");
    say("PDF downloaded.");
  } catch (e) {
    flash(`The PDF could not be made: ${(e as Error).message}`);
  }
}

/** The typed text as a Word document: one paragraph a line, numbered lines, the typed text in a custom XML part. */
async function docxNow(): Promise<Uint8Array> {
  flushRender();
  const { toDocx } = await import("../core/docx.js");
  const r = await toDocx(cm.state.doc.toString(), { title: titleNow(), name: pageLabels().title });
  if (!r.check.ok) throw new Error(`the Word file did not read back as written: ${r.check.failure}`);
  return r.bytes;
}

async function downloadDocx() {
  say("Making the Word document.");
  try {
    const bytes = await docxNow();
    download(`${pageLabels().file}.docx`, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    say("Word document downloaded.");
  } catch (e) {
    flash(`The Word document could not be made: ${(e as Error).message}`);
  }
}

function download(name: string, text: string | Uint8Array, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Opens a typed-text file, or a USLM 2 file (`.xml`, or text that starts with `<`). */
async function openFile(file: File) {
  if (/\.docx$/i.test(file.name) || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    await openDocx(file.name, new Uint8Array(await file.arrayBuffer()));
    return;
  }
  const text = await file.text();
  loads++;
  if (/\.xml$/i.test(file.name) || /^\s*</.test(text)) {
    let r: ReturnType<typeof fromUslm>;
    try {
      r = fromUslm(text);
    } catch (e) {
      flash(`${file.name} is not USLM XML the editor can read: ${(e as Error).message}`);
      return;
    }
    if (!r.sections) {
      flash(`${file.name} holds no code section with an identifier.`);
      return;
    }
    const partial = r.unsupported.length ? ` Printed in part: ${r.unsupported.join(", ")} kept as plain text.` : "";
    load(r.text, `Opened ${file.name}: ${r.sections} section${r.sections === 1 ? "" : "s"}.${partial}`, r.title);
  } else {
    load(text, `Opened ${file.name}.`);
  }
  say(openStatus.textContent ?? "");
}
/**
 * Opens a Word document. A file with tracked changes first asks, in the open box's status line, whether
 * to accept or reject them; the status then says what the import changed.
 */
async function openDocx(name: string, bytes: Uint8Array, trackedChanges?: "accept" | "reject") {
  const ticket = ++loads;
  openStatus.textContent = `Reading ${name}…`;
  const { fromDocx } = await import("../core/docx-import.js");
  const r = await fromDocx(bytes, { trackedChanges, title: titleNow() });
  if (ticket !== loads) return;
  if (!r.ok && "needs" in r) {
    openStatus.textContent = `${name} has ${r.insertions} tracked insertion${r.insertions === 1 ? "" : "s"} and ${r.deletions} deletion${r.deletions === 1 ? "" : "s"}. `;
    for (const [label, how] of [["Accept all", "accept"], ["Reject all", "reject"], ["Cancel", ""]] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "open-choice";
      b.textContent = label;
      b.onclick = () => {
        if (how) void openDocx(name, bytes, how);
        else {
          openStatus.textContent = `${name} was not opened.`;
          say(openStatus.textContent);
        }
      };
      openStatus.append(b);
    }
    say(`${openStatus.firstChild?.textContent ?? ""}Accept all, Reject all or Cancel.`);
    (openStatus.querySelector("button") as HTMLButtonElement | null)?.focus();
    return;
  }
  if (!r.ok) {
    flash(`${name}: ${r.error}`);
    return;
  }
  const rep = r.report;
  const parts: string[] = [];
  if (rep.source === "own") parts.push("the typed text it was saved from");
  else if (rep.source === "own-edited") parts.push(`the typed text it was saved from, with ${rep.edited} paragraph${rep.edited === 1 ? "" : "s"} edited, ${rep.added} added and ${rep.removed} removed in Word`);
  else parts.push(`${rep.paragraphs} paragraph${rep.paragraphs === 1 ? "" : "s"}, one line each`);
  if (rep.labels.length) parts.push(`list labels written into ${rep.labels.length} line${rep.labels.length === 1 ? "" : "s"} (${rep.labels.slice(0, 3).map(([l, t]) => `${t} on line ${l}`).join(", ")}${rep.labels.length > 3 ? ", …" : ""})`);
  if (rep.tracked.applied) parts.push(`tracked changes ${rep.tracked.applied === "accept" ? "accepted" : "rejected"}`);
  if (rep.comments.length) parts.push(`${rep.comments.length} comment${rep.comments.length === 1 ? "" : "s"} dropped`);
  if (rep.trimmed.length) parts.push(`spaces at the start of ${rep.trimmed.length} line${rep.trimmed.length === 1 ? "" : "s"} dropped`);
  if (rep.empty) parts.push(`${rep.empty} empty paragraph${rep.empty === 1 ? "" : "s"} skipped`);
  const checked = r.check.ok ? "" : ` The text check against the Word paragraphs failed: ${r.check.failure}.`;
  load(r.text, `Opened ${name}: ${parts.join("; ")}.${checked}`, r.title);
  say(openStatus.textContent ?? "");
}

/**
 * Opens the measure an amendment amends: a PDF print gives page and line places, typed text (or a Word file
 * or USLM XML printed to typed text) gives structural places. The checks run against it from then on.
 */
async function openTarget(file: File) {
  const name = file.name;
  try {
    let target: AmendmentTarget;
    if (/\.pdf$/i.test(name) || file.type === "application/pdf") {
      const pdfjs = await import("pdfjs-dist");
      const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const print = await readPrint(new Uint8Array(await file.arrayBuffer()), pdfjs.getDocument as unknown as GetDocument);
      const lines = [...print.pages.values()].reduce((n, p) => n + p.size, 0);
      if (!lines) throw new Error("it has no numbered lines");
      target = { print, label: print.measure ?? name };
      openStatus.textContent = `Amendments are checked against ${name}: ${print.pages.size} pages, ${lines} numbered lines${print.measure ? ` of ${print.measure}` : ""}.`;
    } else {
      let text: string;
      if (/\.docx$/i.test(name)) {
        const { fromDocx } = await import("../core/docx-import.js");
        const r = await fromDocx(new Uint8Array(await file.arrayBuffer()), { trackedChanges: "accept" });
        if (!r.ok) throw new Error("error" in r ? r.error : "it could not be read");
        text = r.text;
      } else {
        text = await file.text();
        if (/^\s*</.test(text)) text = fromUslm(text).text;
      }
      const c = compile(text, {});
      if (c.kind === "code" || c.kind === "amendment") throw new Error("it is not a bill or resolution");
      const label = (c.bill && `${c.bill.type ? billLabels(c.bill, c.parse.sections[0]).title : name}`) || name;
      target = { measure: c.parse, label };
      openStatus.textContent = `Amendments are checked against ${name} (${label}): structural places only; open its PDF print for page and line places.`;
    }
    setAmendmentTarget(target);
    checks?.postMessage({ target });
    say(openStatus.textContent ?? "");
    scheduleRender(true);
  } catch (e) {
    flash(`${name} could not be used as the measure being amended: ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// The law a bill amends, and the changes the instructions make.

/** Sections of the Code by `title/section`: their typed text, or null when the library does not hold them. */
const lawCache = new Map<string, string | null>();
const lawPending = new Set<string>();

async function lawText(title: string, section: string): Promise<string | null> {
  await libraryReady;
  if (!hasLibrary) return title === "1" ? (bundled.get(section)?.text ?? null) : null;
  try {
    return (await library.open(title, section)).text;
  } catch {
    return null;
  }
}

/** Looks up the sections a bill's instructions amend; the checks and the Changes pane use them once they arrive. */
function lookUpLaw(text: string) {
  if (!billOf(current.parse)) return;
  for (const [title, section] of lawCitations(text)) {
    const key = `${title}/${section}`;
    if (lawCache.has(key) || lawPending.has(key)) continue;
    lawPending.add(key);
    void lawText(title, section).then((t) => {
      lawPending.delete(key);
      if (destroyed) return;
      lawCache.set(key, t);
      const all = Object.fromEntries(lawCache);
      setLaw(all);
      checks?.postMessage({ law: all });
      if (!lawPending.size) scheduleRender(true);
    });
  }
}

/** What the instructions in the editor do: to the Code for a bill, to the measure for an amendment. */
function changesNow(): Execution | string {
  flushRender();
  const text = cm.state.doc.toString();
  const amendment = amendmentInfoOf(current.parse);
  if (amendment) {
    const t = amendmentTarget();
    if (!t.measure) return "Open the measure this amends as typed text, a Word file or USLM XML (File › Open the measure being amended…) to see the changes it makes.";
    return executeAmendment(text, t.measure.input, t.print, t.label ?? "The measure");
  }
  if (!billOf(current.parse)) return "The changes a bill’s instructions make to the Code, or an amendment’s to its measure, are shown here.";
  if (!lawCitations(text).length) return "No instruction in this measure names a section of the Code (26 U.S.C. 104(a), or section 7 of title 1, United States Code).";
  return executeBill(text, lawSource);
}

let changesTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleChanges(now = false) {
  if (!panes.changes) return;
  clearTimeout(changesTimer);
  changesTimer = setTimeout(() => void showChanges(), now ? 0 : 300);
}

async function showChanges() {
  if (destroyed || !panes.changes) return;
  const box = $("changes");
  const r = changesNow();
  if (typeof r === "string") {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "changes-note", textContent: r }));
    return;
  }
  const { redline, redlineHtml } = await import("../core/redline.js");
  const parts: HTMLElement[] = [];
  const outcomeList = (list: Execution["outcomes"]) => {
    const ul = document.createElement("ul");
    ul.className = "changes-outcomes";
    for (const o of list) {
      const li = document.createElement("li");
      li.className = o.ok ? "ok" : "bad";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "changes-go";
      b.textContent = (o.ok ? "Done: " : "Not done: ") + o.message;
      b.title = "Select the instruction in the typed text";
      b.onclick = () => {
        cm.dispatch({ selection: { anchor: o.span[0], head: o.span[1] }, scrollIntoView: true });
        cm.focus();
      };
      li.append(b);
      ul.append(li);
    }
    return ul;
  };
  const loose = r.outcomes.filter((o) => !r.amended.some((a) => a.key === o.target));
  if (loose.length) {
    const sec = document.createElement("section");
    sec.append(Object.assign(document.createElement("h3"), { textContent: "Not looked up" }), outcomeList(loose));
    parts.push(sec);
  }
  for (const a of r.amended) {
    const sec = document.createElement("section");
    sec.className = "changes-target";
    const mine = r.outcomes.filter((o) => o.target === a.key);
    const red = redline(a.before, a.after, { title: a.title ?? "1", kind: a.kind === "code" ? "code" : "auto" });
    const { changed, added, removed } = red.stats;
    const sum = a.before === a.after ? "no change" : [changed && `${changed} line${changed === 1 ? "" : "s"} changed`, added && `${added} added`, removed && `${removed} removed`].filter(Boolean).join(", ");
    sec.append(Object.assign(document.createElement("h3"), { textContent: `${a.label} (${sum})` }), outcomeList(mine));
    const doc = document.createElement("div");
    doc.className = "redline";
    doc.innerHTML = redlineHtml(red.paragraphs);
    const tools = document.createElement("p");
    tools.className = "changes-tools";
    const word = Object.assign(document.createElement("button"), { type: "button", textContent: "Download as Word, tracked" });
    word.onclick = () => void downloadRedline([a]);
    const open = Object.assign(document.createElement("button"), { type: "button", textContent: "Open the text as amended" });
    open.onclick = () => load(a.after, `Opened ${a.label} as the instructions amend it.`, a.title);
    tools.append(word, open);
    sec.append(tools, doc);
    parts.push(sec);
  }
  box.replaceChildren(...parts);
}

/** The changes as one Word file, tracked: each amended text under its own heading. */
async function redlineNow(only?: Execution["amended"]): Promise<Uint8Array> {
  const r = changesNow();
  if (typeof r === "string") throw new Error(r);
  const { redline, redlineDocx } = await import("../core/redline.js");
  const paragraphs = (only ?? r.amended).flatMap((a) => [
    { style: "USLMUnit", runs: [{ text: a.label, style: { bold: true } }] },
    ...redline(a.before, a.after, { title: a.title ?? "1", kind: a.kind === "code" ? "code" : "auto" }).paragraphs,
  ]);
  if (!paragraphs.length) throw new Error("the instructions change nothing that is open");
  return redlineDocx(paragraphs, { name: `Changes made by ${pageLabels().title}`, lineNumbers: false });
}

async function downloadRedline(only?: Execution["amended"]) {
  say("Making the Word file of the changes.");
  try {
    const bytes = await redlineNow(only);
    const one = only?.length === 1 && only[0].kind === "code" ? only[0].key.split("/") : null;
    const name = one ? `usc-t${one[0]}-s${one[1]}-changes` : `${pageLabels().file}-changes`;
    download(`${name}.docx`, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    say("Word file of the changes downloaded.");
  } catch (e) {
    flash(`The changes could not be written: ${(e as Error).message}`);
  }
}
const targetPicker = Object.assign(document.createElement("input"), { type: "file", accept: ".pdf,.txt,.docx,.xml,application/pdf", hidden: true });
targetPicker.setAttribute("aria-hidden", "true");
targetPicker.dataset.el = "target-picker";
root.append(targetPicker);
targetPicker.addEventListener("change", () => {
  const f = targetPicker.files?.[0];
  targetPicker.value = "";
  if (f) void openTarget(f);
});

const filePicker = Object.assign(document.createElement("input"), {
  type: "file",
  accept: ".txt,.xml,.docx,text/plain,application/xml,text/xml,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  hidden: true,
});
filePicker.setAttribute("aria-hidden", "true");
filePicker.dataset.el = "file-picker";
root.append(filePicker);
filePicker.addEventListener("change", () => {
  const f = filePicker.files?.[0];
  filePicker.value = "";
  if (f) void openFile(f);
});

const actions: Record<string, () => void> = {
  new: () => load("§ 1. Heading\n(a) ", "New section.", undefined),
  open: () => openSection.focus(),
  "open-file": () => filePicker.click(),
  "open-target": () => targetPicker.click(),
  "save-text": () => download(`${pageLabels().file}.txt`, cm.state.doc.toString(), "text/plain"),
  "save-xml": () => {
    flushRender();
    download(`${pageLabels().file}.xml`, wholeDocument(current.parse, $<HTMLInputElement>("title").value.trim() || "0"), "application/xml");
  },
  undo: () => undo(cm),
  redo: () => redo(cm),
  find: () => openSearchPanel(cm),
  save: () => void emitSave(),
  print: () => void printNow().catch((e) => flash(`Printing failed: ${(e as Error).message}`)),
  "save-pdf": () => void downloadPdf(),
  "save-docx": () => void downloadDocx(),
  "save-redline": () => void downloadRedline(),
};
for (const b of root.querySelectorAll<HTMLElement>('[data-el="menubar"] [data-action]')) {
  b.addEventListener("click", () => {
    closeMenus();
    actions[b.dataset.action!]?.();
    if (b.dataset.action !== "open") cm.focus();
  });
}

// View: which panes and bars are shown.
const viewTargets: Record<PaneName, HTMLElement> = {
  source: root.querySelector('[data-pane="source"]')!,
  wysiwyg: root.querySelector('[data-pane="wysiwyg"]')!,
  xml: root.querySelector('[data-pane="xml"]')!,
  changes: root.querySelector('[data-pane="changes"]')!,
  toolbar: $("toolbar"),
  problems: root.querySelector('[data-pane="problems"]')!,
};
function applyView() {
  for (const name of Object.keys(viewTargets) as PaneName[]) viewTargets[name].hidden = !panes[name];
  for (const box of root.querySelectorAll<HTMLInputElement>("[data-view]")) box.checked = panes[box.dataset.view as PaneName];
  const shown = root.querySelectorAll("main > .pane:not([hidden])").length;
  root.querySelector("main")!.dataset.panes = String(shown);
  scheduleChanges(true);
}
for (const box of root.querySelectorAll<HTMLInputElement>("[data-view]")) {
  box.addEventListener("change", () => {
    panes[box.dataset.view as PaneName] = box.checked;
    applyView();
  });
}
applyView();

render();


const api: UslmEditor = {
  getText: () => cm.state.doc.toString(),
  setText(text, opts = {}) {
    load(text, opts.status ?? "", opts.title);
  },
  loadXml(xml, opts = {}) {
    const r = fromUslm(xml);
    load(r.text, opts.status ?? "", opts.title ?? r.title);
    return { unsupported: r.unsupported };
  },
  getXml: () => {
    flushRender();
    return current.parse.sections.length ? serializeSections(current.parse.sections) : "";
  },
  getDocument: documentXml,
  toPdf: pdfNow,
  toDocx: docxNow,
  toRedlineDocx: redlineNow,
  print: printNow,
  getTitle: titleNow,
  setTitle(title) {
    $<HTMLInputElement>("title").value = title;
    scheduleRender(true);
  },
  check: result,
  async validate() {
    const r = await validateWith(validateXML as never, schemaFiles, documentXml());
    return { valid: r.valid, errors: r.errors.map((e) => e.message) };
  },
  setReadOnly(value) {
    readOnly = value;
    cm.dispatch({ effects: editable.reconfigure([CMView.editable.of(!readOnly), CMState.readOnly.of(readOnly)]) });
    pm.setProps({ editable: () => !readOnly });
    root.classList.toggle("is-readonly", readOnly);
  },
  isReadOnly: () => readOnly,
  setPanes(p) {
    Object.assign(panes, p);
    applyView();
  },
  openSection: (title, section) => openSectionOf(title, section),
  focus: () => (lastView === "pm" ? pm.focus() : cm.focus()),
  on(type, fn) {
    (handlers[type] as Set<typeof fn>).add(fn);
    return () => (handlers[type] as Set<typeof fn>).delete(fn);
  },
  destroy() {
    destroyed = true;
    clearTimeout(validationTimer);
    if (renderFrame) cancelAnimationFrame(renderFrame);
    checks?.terminate();
    for (const c of cleanups) c();
    cm.destroy();
    pm.destroy();
    root.innerHTML = "";
    root.classList.remove("uslm-editor", "is-readonly");
  },
  debug: {
    cm,
    pm,
    library,
    /** The parse of the current text, and the XML and text check last returned by the worker. */
    get current() {
      flushRender();
      return { parse: current.parse, xml: checked?.xml ?? "", check: checked?.check ?? { ok: false } };
    },
    get problems() {
      return problems;
    },
    get timings() {
      return timings;
    },
    /** True when the problems shown are for the text in the source pane. */
    get settled() {
      flushRender();
      return problemsVersion === version;
    },
  },
};
if (readOnly) api.setReadOnly(true);
return api;
}
