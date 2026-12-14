# USLM Editor

A browser editor that turns typed statutory text into USLM 2 XML, with a check
on every keystroke that the XML holds exactly the text that was typed. A
drafter types a section of the US Code, a bill, a resolution or an amendment
in a plain-text syntax; the page shows the text as the Code prints it, the USLM
XML, and the results of the text check and the drafting checks. Documents open
from typed text, USLM XML and Word, download as those and as PDF, and a bill's
or an amendment's instructions can be carried out on the text they amend and shown as
a redline. The editor also runs as an embeddable module and as two functions,
`toUslm` and `fromUslm`, with no page.

![The prototype page](docs/screenshot.png)

## The page

Deployed at https://aih.github.io/text-to-uscode/ by `.github/workflows/pages.yml` on a push to `main` that changes a file the site is built from (`src/`, `public/`, `scripts/`, `fixtures/`, `package.json` and the like); a push that changes only documentation does not deploy. CI (`.github/workflows/ci.yml`) runs on a push or pull request under the same rule, with `tests/`, `e2e/` and `checker/` added. Locally: `npm install && npm run dev`, then open the address Vite prints.

The [user guide](docs/user-guide.md) describes the page for a drafter; Help › User guide links to it.

- **Typed text** ([CodeMirror](https://codemirror.net/)) is the document of record. The syntax is in
  [docs/surface-syntax.md](docs/surface-syntax.md).
- **As printed** ([ProseMirror](https://prosemirror.net/)) shows the parsed USLM laid out as the Code prints
  it, and is editable. Typing, deleting and pasting inside a line become the same
  edit to the typed text. Enter inserts a line break in the typed text, and
  Backspace or Delete at the edge of a line removes the character beside it in
  the typed text. The view is rebuilt from a fresh parse after each edit. A
  designator with more than one reading is underlined; its tooltip lists the
  readings.
- **Word**: File › Download Word document writes the typed text as a `.docx`
  (`src/core/docx.ts`, with [docx](https://docx.js.org/)): one paragraph a typed line, the
  markup tokens left out and their meaning kept as Word formatting and a
  paragraph style per level (`USLM Level 1` … `USLM Level 8`), lines numbered on
  each page, and a custom XML part (`customXml/item1.xml`, namespace
  `urn:aih:text-to-uscode:draft:1`) holding the typed text, its SHA-256, the USLM
  document and each paragraph's source ranges. The file is read back after it is
  written and every paragraph compared. File › Open a file… reads a `.docx` with
  the editor's own reader (`src/core/ooxml.ts`, fflate and xmldom) and
  `src/core/docx-import.ts`: the editor's own file gives back its typed text,
  with edits made in Word merged into the typed lines; another file is read a
  paragraph to a line with list labels written in; tracked changes are accepted
  or rejected on request; comments are dropped and listed; text boxes are
  refused. Each import is checked by printing the typed text's lines as Word
  paragraphs and comparing them with the paragraphs read. The tests read the
  exported files with [mammoth](https://github.com/mwilliamson/mammoth.js) as a
  second reader.
- **Bills and resolutions**: a text that begins like a measure (`119th CONGRESS`,
  `H. R. 2347`, `A BILL`, `SEC. 1.`, `Resolved,`) is written as a USLM `<bill>` or
  `<resolution>` with its preface, long title, enacting or resolving clause,
  divisions to subchapters, table of contents, amending instructions and quoted
  blocks, and appropriations headings and provisos (`src/core/bill.ts`; syntax in
  [docs/surface-syntax.md](docs/surface-syntax.md#bills-and-resolutions)).
- **Changes**: View › Changes the instructions make carries out a bill's
  instructions on the sections of the Code they amend, and an amendment's on
  its measure, and shows each amended text as a redline; the amended text
  downloads as a Word file with tracked changes (`src/core/execute.ts`,
  `src/core/redline.ts`).
- **Amendments**: a text that begins `AMENDMENT TO H.R. 9001` is written as a USLM
  `<amendment>`, its instructions as `<amendmentInstruction>` with the inserted
  text as `<amendmentContent>` (`src/core/amendment.ts`). **File › Open the
  measure being amended…** reads the measure from a GPO PDF print, text, Word or
  XML, and the checks test each page and line, struck phrase and named provision
  against it ([docs/surface-syntax.md](docs/surface-syntax.md#amendments)).
- The **menus** (File, Edit, Insert, View, Help) start closed. File starts a
  blank section, opens a typed-text or USLM XML file (Ctrl+O), downloads the typed text, the XML or a PDF under the section's name (`usc-t42-s1983.xml`), and prints. Edit has Undo, Redo and Find and replace. View shows or
  hides each pane, the toolbar and the checks; the USLM XML pane and the toolbar
  start hidden. Below 700 px wide the panes stack.
- **Insert** (and the toolbar, from View) runs these commands at the cursor of
  the pane last used. Each is one edit to the typed text and one undo step.

  | Command | Keys | Edit |
  | --- | --- | --- |
  | New provision | Ctrl+Enter (⌘Enter) | The next designator at the cursor's level, after the provision's subdivisions and before the source credit |
  | New subdivision | Shift+Ctrl+Enter | The first designator one level down, or the next after the subdivisions already there |
  | Indent | Ctrl+] | Relabels the provision as the next subdivision of the provision before it |
  | Outdent | Ctrl+[ | Relabels the last subdivision of a provision as the next provision at its parent's level |
  | Heading | Shift+Ctrl+H | Inserts `Heading.—` after the designator, with `Heading` selected |
  | Italic | Ctrl+I | Wraps the selection in `*…*` |
  | Footnote | Shift+Ctrl+F | Inserts `[^N Footnote text.]`, numbered after the section's last footnote |

  Where the plain designator would be read at another level, the command writes
  a level override before it (`{subsection}(i)` after a subparagraph). Indent and
  Outdent apply to a provision without subdivisions. A command that cannot apply
  says why in a message.
- **USLM XML** is the parser's output. It, the text check and the problems
  panel are computed in a Web Worker after each edit; the main thread parses
  only the section the edit is in and rebuilds the As printed view. The line
  beside the badges gives both times for the last edit. Edits typed in the
  source render once per animation frame.
- The last line carries the copyright and the commit the page was built from,
  linked to that commit on GitHub (`GITHUB_SHA` in the Pages workflow, else
  `git rev-parse HEAD`, injected by `vite.config.ts`).
- **New builds.** Asset file names carry a content hash, and each build writes
  `version.json` with its commit. The page reads `version.json` without the
  HTTP cache when it opens, every five minutes and when its tab comes back into
  view. When the commit there is not the page's own, a notice at the top offers
  **Reload**; the typed text and title number are kept across the reload
  (`src/editor/update.ts`).
- The **text check** badge reports the check below. The **schema check** badge
  reports validation against USLM 2.1.0 with libxml2 compiled to WebAssembly
  (xmllint-wasm). It starts 0.9 seconds after the last edit and takes a few
  seconds, most of it compiling the schema.
- The line under the menus names the title and the section the cursor is in
  (`Title 42 — THE PUBLIC HEALTH AND WELFARE › § 1983. Civil action for
  deprivation of rights`), with its place among the sections when the text
  holds more than one. The title number is a box in that line: it is the title
  in the XML's identifiers (`/us/usc/t42/s1983`), opening a section sets it, and
  a new draft takes whatever is typed there.
- The **Open** box opens examples and sections of the US Code. It takes a title
  and section (`42/1983`), a citation (`42 U.S.C. 1983`, `42 USC § 1983`), a
  section number in the title last opened (`1983`), or an example's name. Its
  suggestions follow what is typed: the examples and the titles while the box is
  empty, then the sections of the title typed (`42/`), each with its heading. A
  hyphen matches OLRC's en dash (`45a-1`). The address keeps the open section
  (`#t16/s45f`), so a section can be linked. The sections come from a library
  that the deploy prints from OLRC's current release point
  (`scripts/fetch-release.sh`, then `npm run sections` per title file); titles
  with no printable sections (5a and 11a) are left out. The current release
  points are USLM 1; printed from USLM 1, a section's cross references and dates
  become plain text, and the line beside the box names what was kept as plain
  text. Where no library is deployed (`npm run dev` without `npm run sections`),
  the box opens Title 1 from `fixtures/usc01.xml`.

## Embedding

The editor is also a module for other apps: `mountEditor(element, options)` with
functions to load text or USLM XML and read back text, XML and check results,
`change`, `checked` and `save` events, read-only mode and configurable menus
and panes. `toUslm` and `fromUslm` convert without a page, for a back end.
`npm run build:lib` writes the package to `dist-lib/`. Integration steps:
[docs/integration.md](docs/integration.md); a working host page:
`examples/embed.html`.

## Print and PDF

- **File › Print…** prints the As printed view on US Letter pages. The running
  head has the title at the left and the section at the right (the first and
  last section numbers for more than one); the foot has "Page 1 of 3". The
  print happens in a hidden frame, so a host page's own print styles do not
  apply. The running head and page numbers need Chrome or Edge 131 or later;
  other browsers print the text without them.
- Tables in notes print in the As printed view, in Print and in the PDF, with a
  ruled cell for each cell and columns sized to their content.
- **File › Download PDF** saves `usc-t1-s7.pdf` (the title and the first and
  last section numbers). `src/core/pdf.ts` lays the USLM out with
  [pdf-lib](https://pdf-lib.js.org/): bold designators, subdivision headings in
  small caps, one 1.5 em step of indent per level, a bare designator run into
  its first subdivision (`(d)(1)`), the source credit, then the notes with
  centred headings. The Tinos faces (SIL Open Font License 1.1) are embedded with a text map,
  so the text can be selected, searched and copied. A character outside the
  faces' Latin set prints as `?`. pdf-lib and the fonts load the first time a
  PDF is made.
- `editor.toPdf()` and `editor.print()` do the same from a host page, and
  `toPdf(xml, options)` from `uslm-editor/core` runs in Node
  ([docs/integration.md](docs/integration.md)).

## Accessibility

`npm run a11y` (in CI) runs axe-core against WCAG 2.2 A and AA over ten states
of the editor at 1280 and 375 pixels wide (20 scans, 0 violations), then
scripted checks for reflow at 320 px and 200% zoom, text spacing, the skip
button, focus outlines, the toolbar's arrow keys, Escape on a problem's hover
card and the status message for the checks. The last run is
`docs/verification/a11y.json`. The keyboard map, the WCAG 2.2 criteria and the
limitations are in [docs/accessibility.md](docs/accessibility.md).

## Timings

`node e2e/timings.mjs URL OUT FILE…` types one character in the middle of each
file nine times and records the medians in `docs/verification/timings.json`:

| Document | Characters | Edit to updated view | Parse | View | Worker | Edit to checks shown |
| --- | --- | --- | --- | --- | --- | --- |
| Title 1, 39 sections | 34,654 | 2.6 ms | 0.4 ms | 0.6 ms | 6.7 ms | 12.0 ms |
| 49 U.S.C. 13902 | 20,473 | 3.7 ms | 1.2 ms | 1.5 ms | 6.6 ms | 13.6 ms |
| 49 U.S.C. 5309, the largest sample section | 57,505 | 8.4 ms | 3.6 ms | 3.5 ms | 19.4 ms | 30.8 ms |
| Title 49, 200 sections | 808,236 | 12.7 ms | 7.0 ms | 2.2 ms | 167.7 ms | 207.7 ms |

Headless Chromium in a cloud container. The 16 ms budget is met on every
document. The As printed view keeps the ProseMirror nodes of every section and
provision an edit did not change (`toDoc` in `src/editor/pm.ts`): a textblock's
source ranges are stored relative to its first one, so a node that only moved
in the source is the same node, and its DOM is not redrawn. Before that (PR 8)
the view took 20.2 ms on 49 U.S.C. 5309 and 189.2 ms on 200 sections.

Title 42 from OLRC's current release (119-154), measured in CI by the `Timings`
workflow (`.github/workflows/timings.yml`) with `scripts/title-texts.ts`, which
prints a title's sections as typed text; results in
`docs/verification/timings-42.json`:

| Document | Characters | Edit to updated view | Parse | View | Worker | Edit to checks shown |
| --- | --- | --- | --- | --- | --- | --- |
| 42 U.S.C. 1395y, the 20th largest section | 169,733 | 17.3 ms | 9.7 ms | 5.1 ms | 46.4 ms | 62.6 ms |
| 42 U.S.C. 1395ww, the largest section | 844,321 | 65.3 ms | 39.0 ms | 22.3 ms | 277.4 ms | 386.8 ms |
| Title 42, first 1,000 sections | 6,724,417 | 51.1 ms | 35.0 ms | 5.8 ms | 665.7 ms | 928.2 ms |
| Title 42, all 8,482 sections | 55,603,191 | — | — | — | — | — |

The whole of Title 42 in one document crashes the Chromium renderer with an
8 GB heap. A GitHub runner is slower than the container above: 49 U.S.C. 13902
there is about 1.5 times its time here. Parse time per keystroke grows with the
size of the document even when one section is parsed again (`sectionCuts`,
piece keys and the shift of later pieces in `src/core/incremental.ts`).
The editor refuses to open, paste or type a text longer than 10,000,000
characters (`DOC_MAX` in `src/core/drafting.ts`) and says so in the open box's
status line. The editor is meant for one section or one chapter at a time.

## The text check

`src/core/check.ts`. The parser returns, with the XML, the input range of every
text node and the list of markup tokens (line breaks, indentation, `{level}`
overrides, `^` continuation markers). The check reads the XML back with
`@xmldom/xmldom` and confirms that every text node holds only characters XML 1.0
allows, that there are as many text nodes as ranges, that each text node equals
the input over its range, that the ranges are in order without overlap, and that
the ranges and tokens together cover the input exactly once. If it passes, the
XML's text is the input with the tokens removed.

## The second checker

`checker/certcheck.py` checks the same certificate under the same rules, in
Python with the standard library only: expat reads the XML, and offsets are
compared as UTF-16 code units. It shares no code with the editor.
`scripts/certificates.ts` prints each code section of a title file to typed
text, parses it back and writes one JSON line per section with the typed text,
the XML, the certificate and the source section:

```
npm run certificates -- OUTDIR FILE.xml|DIR …
python3 checker/certcheck.py OUTDIR/*.jsonl --out docs/verification/certificates.json
python3 checker/textstream.py OUTDIR/*.jsonl --out docs/verification/text-stream.json
npm run --silent certificates -- - DIR --no-source | python3 checker/certcheck.py -
```

`checker/textstream.py` compares the source section with the editor's output.
Its text stream is uscode-redesign's (ADR-0101): every text node outside
`sourceCredit`, `notes`, `meta`, `toc`, `docNumber` and `docPublicationName`.
On the samples:

| File | Certificates | Pass | Printable sections | Text stream, word for word | All text, whitespace aside |
| --- | --- | --- | --- | --- | --- |
| usc01 (USLM 2) | 39 | 39 | 35 | 35 | 35 |
| usc16 (USLM 2) | 5,028 | 5,028 | 4,656 | 4,656 | 4,656 |
| usc49 (USLM 2) | 1,350 | 1,350 | 1,071 | 1,071 | 1,071 |
| usc16 (USLM 1) | 5,095 | 5,095 | — | — | — |

The editor drops the whitespace-only text nodes between block elements of the
source, so the whole text matches with whitespace removed and the text stream
matches with each run of whitespace read as one space. Of the sections printed
in part, 3, 271 and 240 also keep their whole text. CI runs
`python3 -m unittest discover -s checker` and the second checker over
`fixtures/` in CI. The `Release scan` workflow
(`.github/workflows/release-scan.yml`) runs on the 1st of January and July and
on demand: it checks every note topic of OLRC's current release against
`TOPICS` (`npm run topics`) and every section's certificate with the second
checker, and opens an issue when either fails. At release point 119-154, 60,493 of 60,493 certificates pass
across 54 titles (USLM 1, read with each line break in running text as one
space; Titles 5a, 11a, 28a and 50a hold no sections with an identifier).

## The proof

`proof/Check.lean` models the text check in Lean 4 (version in
`proof/lean-toolchain`) over lists of code units, text nodes, ranges and
tokens, and proves `check_sound`: when the check passes, the text nodes
concatenated are the input with every position a token covers removed. The
proof uses Lean's core library only and depends on the axioms `propext`,
`Classical.choice` and `Quot.sound`. Reading the XML into text nodes, rule 0 and
the TypeScript and Python code are outside the model; the file's header lists
what it covers. The `Proof` workflow checks it when a file under `proof/`
changes.

```
cd proof && lean Check.lean
```

## Drafting checks

`src/core/drafting.ts` runs on every parse. The checks change neither the tree
nor the XML. Each finding is underlined in the typed text, marked in its gutter
and listed in the problems panel under the badges; clicking a row selects its
text, and a button beside a row applies its fix as an edit to the typed text.

| Check | Severity | Fix offered |
| --- | --- | --- |
| A designator no level accepts (from the parser) | Error | — |
| A second provision with the same designator under one parent | Error | — |
| A designator that skips positions (from the parser) | Warning | — |
| A designator that more than one level accepts | Note | `{level}` for each reading |
| A provision with one subdivision only | Warning | — |
| A provision with no text and no subdivisions | Warning | — |
| A chapeau that ends with neither `—` nor `:` | Warning | `—` |
| After a chapeau ending in `—`, list items that break the list's style: `;` after each item and `; and` or `; or` after the one before the last, or `.` after every item | Warning | the expected ending |
| Headings on some of a provision's subdivisions and not others (repealed and omitted ones aside) | Warning | — |
| `subsection (g)`, `paragraph (2) of subsection (b)` and the like naming a provision the section lacks | Warning | — |
| An unclosed `“` or `(`, or an unopened `”` or `)`, on one line | Warning | — |
| A straight quotation mark or apostrophe | Note | the curly mark |
| `Pub. L. 118-1` with a hyphen | Note | an en dash |
| More than one space between words | Note | one space |
| A note `{topic}` OLRC does not use (`TOPICS` in `src/core/notes.ts`, checked against the current release by the `Release scan` workflow) | Note | — |
| A note with a heading and no text (a heading over notes of its own topic aside) | Note | — |
| A source credit typed after the notes, with none before them | Warning | — |
| A document longer than 2,000,000 characters (`DOC_WARN`) | Warning | — |
| An element under a parent OLRC never puts it under, or a status OLRC does not use (the US Code profile) | Note | — |

A measure (a bill or resolution, `src/core/bill.ts`) gets these checks as well:

| Check | Severity | Fix offered |
| --- | --- | --- |
| A section number used twice in the measure | Error | — |
| A section number lower than the one before it | Warning | — |
| A section number more than one above the one before it under the same parent | Note | — |
| `SEC. __.`: a section with no number yet | Note | — |
| A section with no heading where others have one | Note | — |
| A table of contents that lists a section the measure lacks, lacks a section the measure has, or gives a heading that differs from the section's | Warning | — |
| An enacting clause in other words than 1 U.S.C. 101's | Note | 1 U.S.C. 101's wording |
| A long title that does not begin with a verb (`To`, `Making`, `Recognizing`, …), or a bill's that does not end with a period | Note | — |

An amendment (`src/core/amendment.ts`) gets these:

| Check | Severity | Fix offered |
| --- | --- | --- |
| An instruction whose page and line come before the previous instruction's | Warning | — |
| `through page N, line M` before the instruction's own place | Error | — |
| A title amendment that strikes and inserts in place of restating the title | Warning | — |
| An instruction with a page and line while no print of the measure is open | Note | — |
| A page and line the print of the measure does not have | Error | — |
| Struck text that is not on the line named | Warning | — |
| Struck text that begins more than once on the line named, with no occurrence given | Warning | — |
| A division, title, section or lower provision the measure does not have | Warning | — |

The text inserted by an instruction is checked as a bill's sections are.

Instructions are also carried out (`src/core/execute.ts`): a bill's against the
sections of the Code the editor has looked up, an amendment's against the
measure's text when it is open.

| Check | Severity | Fix offered |
| --- | --- | --- |
| Struck or anchoring words that are not in the provision named | Warning | — |
| Struck words that appear more than once there, with no occurrence given | Warning | — |
| A provision the law or the measure does not have | Warning | — |
| A section of the Code the section library does not hold | Note | — |
| An instruction in a form the editor does not carry out | Note | — |
| A quoted block with nothing after its closing `”` | Warning | — |


In a section that holds an amending instruction or a quoted block, references
are not checked: they name provisions of the law being amended. Text inside a
quoted block is not checked for balance.

A reference followed by `of section`, `of title`, `of such` and similar words is
to another provision and is not checked; references and quotation marks in the
source credit and the notes are not checked. On enacted law, which is the
baseline, the checks report on 281 of the 4,656 printable sections of Title 16
and 54 of the 523 of Title 49; 152 of those 335 have a designator with two readings
(`docs/verification/drafting.json`, written by
`npx vite-node scripts/drafting-report.ts FILE:TITLE… --out PATH`).

## Results

| Set | Sections | Printable | Round-trip | Check failures |
| --- | --- | --- | --- | --- |
| `usc01.xml` | 39 | 35 | 35 | 0 |
| `usc16.xml` | 5,028 | 4,656 | 4,658 | 0 |
| `usc49.xml` | 1,350 | 1,071 | 1,075 | 0 |
| All three | 6,417 | 5,762 | 5,768 (89.9%) | 0 |

A section is printable when the printer can write it without flattening an
element the syntax does not cover yet. Round-trip means the section, printed and
parsed again, equals OLRC's XML, notes included, after removing `id`, `idref`,
`style` and `class`, replacing `inline` elements inside a heading by their
content, and removing whitespace between the children of the section, `notes`
and `note`. A table is compared by its content (caption, rows, cells, their text
and inline markup); its column group and layout attributes are left out. Every printable section round-trips; four that the printer flags
round-trip as well. Before notes were in the syntax (PR 8) the counts left the
notes out and were 6,313 printable and 6,318 round-trip. Before tables in notes
(PR 14), Title 49 had 523 printable sections. Most sections that do not print
now have quoted text that holds whole provisions or quoted text wrapped in an
`inline`
(`docs/verification/usc16-summary.json`, `usc49-summary.json`).
Reports: `docs/verification/`. `usc16.xml` and `usc49.xml` are not committed;
they are in `aih/uscode-redesign` under `samples/uslm2/USLM2/`.

### Bills from GovInfo

GovInfo publishes USLM for enrolled measures from the 117th Congress on
(`https://www.govinfo.gov/bulkdata/json/BILLS/uslm/{congress}`). On 2026-12-13 it
listed 957 files for the 117th, 118th and 119th Congresses, all enrolled; there
are no simple resolutions (`hres`, `sres`) in USLM. `scripts/fetch-bills.ts`
downloads the 944 files of 2 MB or less, and `scripts/bills-report.ts` prints
each to typed text (`printBill`), parses it, writes it to Word and imports it
again. GPO's sample H.R. 2157 of the 116th Congress, from `aih/statutes-at-large`,
is in the set as well.

| Type | Files | All four |
| --- | --- | --- |
| `hr` | 495 | 412 |
| `s` | 325 | 277 |
| `hconres` | 45 | 43 |
| `hjres` | 36 | 35 |
| `sconres` | 29 | 25 |
| `sjres` | 15 | 15 |
| All | 945 | 807 (85.4%) |

Each file is counted for the text check on the printed text (945), the words
kept (915: the text of the source's preface and main equals the parsed text,
white space aside), the structure kept (810: divisions to subclauses, sections,
quoted blocks, tables of contents and appropriations headings, with their
designators, in document order) and the Word round trip (945: the file reads
back as written and imports as the same text). 824 print without flattening an
element, the enrolled dateline and signatures aside, which the syntax leaves
out. Of the 138 that lose words or structure, 44 have a quoted block whose
provisions the parser places differently, 30 lose words (most of them text in a
quoted block after a provision, which GPO prints without a quotation mark), 27
have a table of contents the parser does not find (inserted by an amendment, or
under a lead other than `table of contents …:`), 15 have a designator read at
the other level (`(i)` as a clause or a subsection) and 22 other differences
(`docs/verification/bills-docx.json`).

## Build log

`BUILDLOG.md` records, for each piece of work, when it was asked for, when its
pull request opened and when it merged.
`bash scripts/build-times.sh` prints GitHub's timestamps for every pull request.

## Commands

```
npm run dev                 the page on Vite's dev server
npm test                    vitest: resolver, parser, check, properties, corpus, schema
npm run typecheck
npm run sections -- fixtures/usc01.xml && npm run build && npm run preview &   npm run e2e    browser checks with Playwright
npm run corpus -- FILE [--title N] [--out FILE]     round-trip report for a USLM 2 file
npm run bills:fetch -- [--congress 117,118,119]   GovInfo's USLM bills into data/bills
npm run bills -- DIR|FILE… [--out FILE]     printed, parsed, Word and back, per bill
npm run sections -- [--append] [--release LABEL] FILE…   print title files to public/sections for the picker
bash scripts/fetch-release.sh [--label-only] [DIR]     OLRC's current all-titles XML zip into DIR (default data/release)
npm run validate:native     the rebuilt usc01.xml sections against the full schema with system xmllint
USLM2_SAMPLES=DIR npm test  also runs the usc16.xml and usc49.xml round trips
npm run profile -- FILE… [--out FILE] [--rules FILE]     the US Code profile of USLM 2 title files
bash scripts/currency.sh [DIR]     a newer USLM schema in usgpo/uslm, or a USLM 2 title in OLRC's release
```

## Tests

- `tests/resolver.test.ts`: designator forms and the level readings, including
  `(i)` after `(h)`, after `(A)` and after `(h)(1)`.
- `tests/parse.test.ts`: each line form, identifiers, `@status`, diagnostics,
  CRLF and indentation.
- `tests/check.test.ts`: the check rejects an added, dropped, changed or moved
  character, an extra text node, uncovered input, an overlapping token and XML
  that is not well formed.
- `tests/properties.test.ts`: fast-check. The check passes on 3,000 generated
  inputs built from markup fragments, Unicode and binary strings; inputs with
  characters XML cannot carry are reported instead. On 1,500 generated
  sections, printing and parsing again gives the same tree wherever the print is
  exact. On 300 generated bills, resolutions and amendments the check passes,
  and on 60 the text written to Word imports as the same text.
- `tests/corpus.test.ts`: the `usc01.xml` round trip; `usc16.xml` and
  `usc49.xml` when `USLM2_SAMPLES` is set.
- `tests/bills-corpus.test.ts`: GovInfo's H.R. 4250 (117th) and GPO's H.R. 2157
  (116th), printed to typed text, parsed, written to Word and imported.
- `tests/schema.test.ts`: the rebuilt `usc01.xml` sections and a typed section
  validate against USLM 2.1.0; a section with both `content` and subsections
  does not.
- `e2e/editor.e2e.mjs`: typing, Enter, Backspace and undo in the WYSIWYG view,
  an edit in the source pane, loading an example.

## ProseMirror

The printed view is built on [ProseMirror](https://prosemirror.net/), the
open-source rich-text editing toolkit by Marijn Haverbeke, who also wrote
CodeMirror. Its ongoing development is sponsored by Posit, The New York Times,
Tiptap, Scripto, Asana, BlockNote, Box, Desmos, The Guardian, Yarn, Fellow and
Sunsama (listed on [prosemirror.net](https://prosemirror.net/) in December
2026). The New York Times uses a collaborative ProseMirror editor in article
production
([forum post by its developers](https://discuss.prosemirror.net/t/how-we-went-about-prosemirror-collab-at-the-new-york-times/2119)).
Tiptap and BlockNote are editor frameworks built on it.

## Schema files

`schema/uslm-2.1.0/` is the USLM 2.1.0 set from
[usgpo/uslm](https://github.com/usgpo/uslm) (`main`), with the senate.gov import
pointed at the local `uslm-meta-senate.xsd`. libxml2 2.13, which xmllint-wasm
builds, fails to compile MathML 3's content models, so the browser and the
vitest run use `uslm-2.1.0-browser.xsd`, which imports `mathml3-stub.xsd` in
place of MathML 3. `npm run validate:native` uses the unmodified set with the
system xmllint (libxml2 2.9).

## US Code profile

The schema allows far more than OLRC writes. `npm run profile` measures what
OLRC's USLM 2 titles use inside code sections: each element's parents,
attributes and class values with counts, the `@status` values, how a `num`'s
text relates to its `@value`, and the form of each `@identifier`. On the three
samples (`docs/verification/profile.json`): 6,417 sections, 45 element names,
status `omitted`, `renumbered`, `repealed` and `transferred`, 79,545 of 79,598
`num` texts equal to their `@value` once the punctuation around the designator
is removed (the rest carry a footnote or a word such as `parcel 1`), and 65,128
of 65,128 identifiers in the form `/us/usc/t{title}/…`.

`src/core/profile-rules.json` is the part the editor checks: each element's
parents and the `@status` values. The drafting check `profile` notes an
element under a parent OLRC never puts it under (`OLRC's US Code puts no item
directly in a section`) and a status OLRC does not use. Every printable
section of the three samples rebuilds inside the profile
(`tests/profile.test.ts`).

```
npm run profile -- usc01.xml usc16.xml usc49.xml --out docs/verification/profile.json --rules src/core/profile-rules.json
```

`scripts/currency.sh` fails when usgpo/uslm has a USLM schema newer than the
one in `schema/`, or has changed that one in place, and when a title of OLRC's
current release is in USLM 2. It runs in the `Release scan` workflow.

## Limitations

- The drafting checks read one section at a time; a reference to another
  section is not checked.
- Measures: bills, resolutions, appropriations and amendments to a measure are
  typed, checked and carried out. Instructions that name a place by page and
  line are carried out one strike or insert at a time; `through page N, line M`
  ranges and instructions in other forms are listed as not carried out.
- An enrolled measure's dateline and signatures have no form in the syntax and
  are left out when GovInfo's USLM is printed. A table of contents inserted by
  an amendment (`adding at the end the following:` and the items), text in a
  quoted block after a provision that GPO prints without a quotation mark and a
  designator GPO reads at the other level are where the 138 bills that do not
  round-trip differ (Bills from GovInfo, above).
- A print is read from the PDF's text layer: the margin line numbers and the
  words beside them. GPO's `‘‘ ’’` are read as `“ ”` and a word hyphenated at a
  line end is joined.
- A Word file the editor did not write gives back no markup that has no Word
  formatting: `{intermediate} `, `{clause}`, `^ ` and the like are lost, and the
  lines are read as the parser reads any typed line.
  A measure is parsed whole on each edit, not section by section.
- The syntax covers sections and ranges of sections, the subsection-to-subsubitem
  ladder, headings, chapeaux, content, continuations, source credits, notes,
  italics, footnotes, inline quoted content and tables in notes. Tables outside
  notes, lists and quoted content that holds provisions are not in it yet.
- A WYSIWYG command that changes structure without a text edit (dragging,
  ProseMirror's own join and lift commands) is refused with a message.
- Undo is the source pane's history, shared by both views.
- The page reparses the whole text on every edit.
- Schema validation compiles the schema on each run.
