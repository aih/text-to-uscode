/** The editor's public types: what a host page passes in and gets back. */

export type PaneName = "source" | "wysiwyg" | "xml" | "changes" | "toolbar" | "problems";

/** A drafting or parser finding, with its range in the typed text (UTF-16 offsets). */
export interface Problem {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  from: number;
  to: number;
}

/** The typed text, its XML and the result of the text check. */
export interface CheckedResult {
  text: string;
  /** The sections as USLM 2 XML, without a document wrapper. */
  xml: string;
  /** True when the XML holds exactly the typed text (`check.ts`). */
  ok: boolean;
  /** Why the text check failed, when it did. */
  failure?: string;
  problems: Problem[];
}

/** What `save` handlers receive. */
export interface SavedDocument extends CheckedResult {
  /** The title number used in `@identifier`s. */
  title: string;
  /** A whole USLM 2 document (`<uscDoc>`) holding the sections. */
  document: string;
}

export interface EditorEvents {
  /** Every change to the typed text, from either pane or the API. */
  change: (e: { text: string }) => void;
  /** After each change, once the XML and checks for it are computed (in a worker). */
  checked: (e: CheckedResult) => void;
  /** Ctrl/⌘-S or File › Save. Only offered when at least one handler is registered at mount. */
  save: (e: SavedDocument) => void;
}

export interface EditorOptions {
  /** Typed text to start with. */
  text?: string;
  /** USLM 2 XML to start with (a document or sections); printed to typed text. */
  xml?: string;
  /** Title number for `@identifier`s (`42` gives `/us/usc/t42/…`). Taken from `xml` when given. Default `1`. */
  title?: string;
  /** With neither `text` nor `xml`, start with the sample section (default) or, with `false`, an empty document. */
  sample?: boolean;
  readOnly?: boolean;
  /** Text of the heading at the top left; `""` for none. Default `USLM Editor`. */
  heading?: string;
  /** The File, Edit, Insert, View and Help menus. Default true. */
  menus?: boolean;
  /** The box that opens examples and sections of the US Code. Default true. */
  openBox?: boolean;
  /** Which panes and bars show at first. Default: typed text, as printed and problems. */
  panes?: Partial<Record<PaneName, boolean>>;
  /**
   * Base URL of a section library (`titles.json` and `t{N}/…`, written by
   * `npm run sections`). Without one, the open box offers Title 1 from the
   * bundled sample.
   */
  library?: string;
  /** Keep the open section in the address (`#t42/s1983`) and open it on load. Default false. */
  hash?: boolean;
  onChange?: EditorEvents["change"];
  onChecked?: EditorEvents["checked"];
  onSave?: EditorEvents["save"];
}

export interface UslmEditor {
  getText(): string;
  /** Replaces the typed text (one undo step). */
  setText(text: string, options?: { title?: string; status?: string }): void;
  /** Replaces the typed text with USLM 2 XML printed to typed text; lists what the printer could not express. */
  loadXml(xml: string, options?: { title?: string; status?: string }): { unsupported: string[] };
  /** The sections as USLM 2 XML. */
  getXml(): string;
  /** A whole USLM 2 document (`<uscDoc>`) holding the sections. */
  getDocument(): string;
  getTitle(): string;
  /** The sections as a PDF in the printed Code's layout, with embedded fonts and selectable text. */
  toPdf(): Promise<Uint8Array>;
  /** The typed text as a .docx: one paragraph a line, numbered lines, the typed text and the USLM in a custom XML part. */
  toDocx(): Promise<Uint8Array>;
  /**
   * The changes a bill's instructions make to the sections of the Code they amend, or an amendment's to the
   * measure it amends, as a Word file with tracked changes.
   */
  toRedlineDocx(): Promise<Uint8Array>;
  /** Opens the browser's print dialog for the As printed view, with a running head and page numbers. */
  print(): Promise<void>;
  setTitle(title: string): void;
  /** Parses the current text now and returns the XML, the text check and the problems. */
  check(): CheckedResult;
  /** Validates the document against the USLM 2.1.0 schema (libxml2 in WebAssembly). */
  validate(): Promise<{ valid: boolean; errors: string[] }>;
  setReadOnly(readOnly: boolean): void;
  isReadOnly(): boolean;
  setPanes(panes: Partial<Record<PaneName, boolean>>): void;
  /** Opens a section from the library (or the bundled Title 1). */
  openSection(title: string, section: string): Promise<void>;
  focus(): void;
  /** Adds a handler; returns a function that removes it. */
  on<K extends keyof EditorEvents>(type: K, handler: EditorEvents[K]): () => void;
  /** Removes the editor from its element and stops its worker. */
  destroy(): void;
  /** Internals for tests; not part of the stable API. */
  debug: Record<string, unknown>;
}
