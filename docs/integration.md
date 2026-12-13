# Embedding USLM Editor in another app

The editor is a module. A host app mounts it into an element, gives it text or
USLM XML, and receives text, XML and check results back through functions and
events. The editor has no login, no storage and no server calls of its own; the
host keeps all three. `examples/embed.html` and `examples/embed.ts` are a
working host page (`npm run dev`, then open `/examples/embed.html`).

## Install

The package is not on npm. Install it from GitHub; `npm install` runs the
`prepare` script, which builds `dist-lib/`:

```
npm install github:aih/text-to-uscode
```

| Import | What it is |
| --- | --- |
| `uslm-editor` | `mountEditor`, `toUslm`, `fromUslm` and the types |
| `uslm-editor/core` | `toUslm` and `fromUslm` alone: no DOM, for Node or a worker |
| `uslm-editor/style.css` | The editor's stylesheet; every rule is scoped to `.uslm-editor` |

The dependencies (CodeMirror, ProseMirror, xmldom, xmllint-wasm) are imports in
the built files, so the host's bundler installs and dedupes them. The checks run
in a module Web Worker that the bundle loads from `assets/`; a bundler that
handles `new Worker(new URL(…, import.meta.url))` (Vite, webpack 5, esbuild with
a plugin, Rollup) copies it. Without `Worker` the checks run on the main thread.

## Mount

```ts
import { mountEditor } from "uslm-editor";
import "uslm-editor/style.css";

const editor = mountEditor(document.getElementById("editor")!, {
  xml: await api.loadDraft(id),          // or text: "§ 1. …"
  heading: "",                           // no heading: the host has its own
  openBox: false,                        // no US Code picker
  onSave: (doc) => api.saveDraft(id, doc.document),
  onChecked: (r) => setBadge(r.ok, r.problems.length),
});
```

The element's contents are replaced. The editor fills the element's height, so
the element needs one (`height: 70vh`, a grid row, a flex child with
`min-height: 0`).

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `text` | — | Typed text to start with |
| `xml` | — | USLM 2 XML to start with: a `<uscDoc>` or one or more `<section>` elements |
| `title` | from `xml`, else `"1"` | Title number for `@identifier`s: `42` gives `/us/usc/t42/s1983` |
| `sample` | `true` | With neither `text` nor `xml`: start with the sample section, or with `false` an empty document |
| `readOnly` | `false` | No edits from the keyboard or the menus |
| `heading` | `"USLM Editor"` | Text at the top left; `""` for none |
| `menus` | `true` | File, Edit, Insert, View and Help |
| `openBox` | `true` | The box that opens examples and US Code sections |
| `panes` | typed text, as printed, problems | `{ source, wysiwyg, xml, toolbar, problems }`, each `true` or `false` |
| `library` | none | Base URL of a section library written by `npm run sections`; without one the open box offers Title 1 from the bundled sample |
| `hash` | `false` | Keep the open section in the address (`#t42/s1983`) and open it on load |
| `onChange` | — | `({ text })` on every change to the text |
| `onChecked` | — | `(result)` once the XML and checks for a change are computed |
| `onSave` | — | `(document)` on Ctrl/⌘-S and File › Save; the Save item and the shortcut exist only when this is given |

## Functions

| Call | Returns |
| --- | --- |
| `editor.getText()` | The typed text |
| `editor.setText(text, { title?, status? })` | Replaces the text (one undo step) |
| `editor.loadXml(xml, { title?, status? })` | Replaces the text with the XML printed as typed text; returns `{ unsupported }`, the elements the typed text cannot express yet (they are kept as plain text) |
| `editor.getXml()` | The sections as USLM 2 XML |
| `editor.getDocument()` | A whole USLM 2 document: `<uscDoc>` holding the sections, or for a bill or resolution the `<bill>` or `<resolution>` with its `meta` |
| `editor.toPdf()` | `Promise<Uint8Array>`: the sections as a PDF in the printed Code's layout, with the Tinos faces embedded |
| `editor.print()` | Opens the browser's print dialog for the As printed view, with a running head and page numbers; resolves when the dialog closes |
| `editor.check()` | `{ text, xml, ok, failure?, problems }`, computed now |
| `editor.validate()` | `Promise<{ valid, errors }>`: the document against the USLM 2.1.0 schema |
| `editor.getTitle()`, `editor.setTitle(n)` | The title number in `@identifier`s |
| `editor.setReadOnly(b)`, `editor.isReadOnly()` | Read-only mode |
| `editor.setPanes({ xml: true })` | Shows or hides panes and bars |
| `editor.openSection(title, section)` | Opens a section from the library |
| `editor.focus()` | Focuses the pane last used |
| `editor.on(type, handler)` | Adds a `change`, `checked` or `save` handler; returns a function that removes it |
| `editor.destroy()` | Stops the worker, removes listeners and empties the element |

`problems` entries are `{ severity, code, message, from, to }`; `from` and `to`
are offsets in the typed text (UTF-16 code units). `ok` is the text check: true
when the XML's text is exactly the typed text with the markup removed.

## Saving

Save what the host needs to reopen the draft. The typed text reopens exactly;
the XML reopens exactly when `fromUslm(xml).unsupported` is empty.

```ts
editor.on("save", async (doc) => {
  await fetch(`/api/drafts/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ text: doc.text, uslm: doc.document, title: doc.title, textCheck: doc.ok }),
  });
});
```

To refuse a save with errors, read `doc.ok` and `doc.problems` (severity
`error`) in the handler.

## On the server

```ts
import { toUslm, fromUslm } from "uslm-editor/core";

const r = toUslm(body.text, { title: body.title });
if (!r.ok) return reply.code(422).send({ error: r.failure });
await db.save(id, { text: body.text, uslm: r.document });
```

`toUslm(text, { title, kind? })` returns `{ xml, kind, document, ok, failure?,
problems, sections }`. `kind` is `code`, `bill`, `resolution` or `amendment`, read
from the text's first lines unless given; for a measure `document` is the
`<bill>`, `<resolution>` or `<amendment>` and `sections` counts its own sections. `fromUslm(xml)` returns `{ text, title?, unsupported, sections }`.
Both run in Node 18 or later; schema validation (`editor.validate`) runs in the
browser only.

`toDocx(text, { title?, kind?, name?, lineNumbers? })` returns
`Promise<{ bytes, paragraphs, check }>`: the `.docx`, each paragraph's text, and
whether the file read back as written. `fromDocx(bytes, { trackedChanges? })`
returns `{ ok: true, text, title?, report, check }`, or
`{ ok: false, needs: "tracked-changes", insertions, deletions, comments }` when
the file has tracked changes and `trackedChanges` (`"accept"` or `"reject"`) was
not given, or `{ ok: false, error }`. `editor.toDocx()` gives the editor's text as
a `.docx`. All three run in Node 18 or later.

`executeBill(text, law)` carries out a bill's instructions on the sections of the
Code they amend; `law(title, section)` returns a section's typed text, `null`
when there is none, or `undefined` to leave it unchecked. `lawCitations(text)`
lists the `[title, section]` pairs to look up. `executeAmendment(text, measure,
print?, label?)` carries out an amendment's instructions on the measure's typed
text, placing a page-and-line instruction by the measure's print. Both return
`{ amended, outcomes }`: for each text, `{ key, label, kind, before, after }`,
and for each instruction, `{ span, ok, code, message, target }`.
`redline(before, after, { title })` gives the paragraphs with words struck and
inserted marked; `redlineHtml(paragraphs)` writes them with `<del>` and `<ins>`,
and `redlineDocx(paragraphs, { author?, date? })` as a `.docx` with tracked
changes. `editor.toRedlineDocx()` gives the editor's changes as that file.

`printBill(root)` prints a USLM bill or resolution (the root `Element` of GPO's
file, as `@xmldom/xmldom` or the browser's `DOMParser` gives it) as typed text,
and returns `{ text, kind, unsupported }`: `unsupported` names the elements
written as plain lines, or left out, because the syntax has no form for them.

`toPdf(xml, { head?, title?, fonts? })` returns the bytes of a PDF. `head` is
the left of the running head (`Title 42—The Public Health and Welfare`);
`title` goes in the PDF's properties. `fonts` takes four TrueType, OpenType or
WOFF faces; without them the PDF uses the standard Times faces, which are not
embedded. The faces the editor embeds are in `@fontsource/tinos`:

```ts
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { toPdf } from "uslm-editor/core";

const require = createRequire(import.meta.url);
const face = (f: string) => readFile(require.resolve(`@fontsource/tinos/files/tinos-latin-${f}.woff`));
const [regular, bold, italic, boldItalic] = await Promise.all(["400-normal", "700-normal", "400-italic", "700-italic"].map(face));
const pdf = await toPdf(r.xml, { head: "Title 42", fonts: { regular, bold, italic, boldItalic } });
```

## Styling

Every rule is under `.uslm-editor`, the class the editor adds to its element.
The colours are custom properties on that element and can be set by the host:

```css
#editor.uslm-editor {
  --ink: #1b1b1b;
  --muted: #5c5c5c;
  --rule: #d6d6d6;
  --accent: #31509d;
}
```

## More than one editor

Each `mountEditor` call is independent: its own text, undo history, worker and
handlers. Elements inside the editor are found by `data-el` attributes rather
than ids, so two editors on one page do not collide.
