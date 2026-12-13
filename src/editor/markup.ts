/** The editor's markup, written into the element it is mounted on. */

export interface MarkupOptions {
  /** Text of the heading at the top left; empty for none. */
  heading: string;
  menus: boolean;
  openBox: boolean;
  /** A Save item in the File menu (shown when the host handles saving). */
  save: boolean;
  /** Panes and bars shown at first; the View menu toggles them. */
  panes: Record<"source" | "wysiwyg" | "xml" | "changes" | "toolbar" | "problems", boolean>;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function markup(o: MarkupOptions): string {
  const on = (pane: keyof MarkupOptions["panes"]) => (o.panes[pane] ? " checked" : "");
  return `
<button type="button" data-el="skip" class="skip">Skip to the typed text</button>
<header>
  ${o.heading ? `<h1>${esc(o.heading)}</h1>` : ""}
  <p data-el="editing" class="editing"><label class="editing-title" title="The title number in the XML identifiers, as in /us/usc/t42/s1983. Opening a section sets it.">Title <input data-el="title" value="1" size="3" inputmode="text" autocomplete="off" spellcheck="false" /></label><span class="editing-name"></span><span class="editing-section" aria-live="polite"></span></p>
  ${o.menus ? "" : "<!--"}<nav data-el="menubar" class="menubar" aria-label="Menus">
    <details class="menu">
      <summary>File</summary>
      <div class="menu-panel">
        <button type="button" data-action="new">New blank section</button>
        <button type="button" data-action="open">Open a section or example…</button>
        <button type="button" data-action="open-file">Open a file…</button>
        <button type="button" data-action="open-target">Open the measure being amended…</button>
        ${o.save ? '<button type="button" data-action="save">Save</button>' : ""}
        <button type="button" data-action="save-text">Download typed text</button>
        <button type="button" data-action="save-xml">Download USLM XML</button>
        <button type="button" data-action="save-pdf">Download PDF</button>
        <button type="button" data-action="save-docx">Download Word document</button>
        <button type="button" data-action="save-redline">Download the changes as Word, tracked</button>
        <button type="button" data-action="print">Print…</button>
      </div>
    </details>
    <details class="menu">
      <summary>Edit</summary>
      <div class="menu-panel">
        <button type="button" data-action="undo">Undo</button>
        <button type="button" data-action="redo">Redo</button>
        <button type="button" data-action="find">Find and replace</button>
      </div>
    </details>
    <details class="menu">
      <summary>Insert</summary>
      <div class="menu-panel" data-el="insert-menu"></div>
    </details>
    <details class="menu">
      <summary>View</summary>
      <div class="menu-panel">
        <label class="menu-check"><input type="checkbox" data-view="source"${on("source")} /> Typed text</label>
        <label class="menu-check"><input type="checkbox" data-view="wysiwyg"${on("wysiwyg")} /> As printed</label>
        <label class="menu-check"><input type="checkbox" data-view="xml"${on("xml")} /> USLM XML</label>
        <label class="menu-check"><input type="checkbox" data-view="changes"${on("changes")} /> Changes the instructions make</label>
        <label class="menu-check"><input type="checkbox" data-view="toolbar"${on("toolbar")} /> Toolbar</label>
        <label class="menu-check"><input type="checkbox" data-view="problems"${on("problems")} /> Checks and problems</label>
      </div>
    </details>
    <details class="menu">
      <summary>Help</summary>
      <div class="menu-panel">
        <a href="https://github.com/aih/text-to-uscode/blob/main/docs/surface-syntax.md" target="_blank" rel="noopener">Typed text syntax</a>
        <a href="https://github.com/aih/text-to-uscode/blob/main/docs/user-guide.md" target="_blank" rel="noopener">User guide</a>
      </div>
    </details>
  </nav>${o.menus ? "" : "-->"}
  ${o.openBox ? "" : "<!--"}<form data-el="open-form" role="search">
            <input data-el="open-section" aria-label="Open a section or example" placeholder="Open: 42/1983, 42 U.S.C. 1983 or an example" autocomplete="off" title="Type a title and section (42/1983), a citation (42 U.S.C. 1983), a section number in the open title, or pick an example" />
    <datalist data-el="open-sections"></datalist>
    <button type="submit">Open</button>
  </form>
  <span data-el="open-status" role="status"></span>${o.openBox ? "" : "-->"}
</header>
<div data-el="toolbar" role="toolbar" aria-label="Structure and inline commands"></div>
<main>
  <section class="pane" data-pane="source">
    <h2>Typed text</h2>
    <div data-el="source"></div>
  </section>
  <section class="pane" data-pane="wysiwyg">
    <h2>As printed (editable)</h2>
    <div data-el="wysiwyg" class="uslm"></div>
  </section>
  <section class="pane" data-pane="xml">
    <h2>USLM XML</h2>
    <pre data-el="xml" tabindex="0" aria-label="USLM XML"></pre>
  </section>
  <section class="pane" data-pane="changes">
    <h2>Changes</h2>
    <div data-el="changes" class="changes"></div>
  </section>
</main>
<footer data-pane="problems">
  <span data-el="check" class="badge"></span>
  <span data-el="schema" class="badge"></span>
  <span data-el="timings" class="timings"></span>
  <div data-el="flash" hidden></div>
  <p data-el="announce" class="visually-hidden" role="status"></p>
  <h2 class="problems-title">Problems: <span data-el="problem-count"></span></h2>
  <ul data-el="diagnostics"></ul>
</footer>`;
}
