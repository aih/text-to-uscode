# USLM Editor user guide

The USLM Editor turns typed statutory text into USLM 2 XML, the schema the
Office of the Law Revision Counsel (OLRC) uses for the US Code. The typed text
is the document; the XML is built from it after every edit, and the editor
checks that the XML holds every character of the typed text.

The page is at https://aih.github.io/text-to-uscode/. It runs in the browser and
sends the text nowhere.

## Opening text

The **Open** box under the menus opens a section of the US Code or an example.
It takes:

| Typed | Opens |
| --- | --- |
| `42/1983` | title 42, section 1983 |
| `42 U.S.C. 1983`, `42 USC § 1983` | the same |
| `1983` | section 1983 of the title last opened |
| an example's name | that example |

Its suggestions list the examples and the titles while it is empty, then the
sections of the title typed (`42/`) with their headings. A hyphen matches the en
dash OLRC uses in section numbers (`45a-1` opens `45a–1`). The page address
keeps the open section (`#t42/s1983`), so a section can be linked or
bookmarked.

The sections come from OLRC's current release point, which is in USLM 1. A
section's cross references and dates come through as plain text; the line
beside the box names anything else kept as plain text.

**File › Open a file…** (Ctrl+O, ⌘O on a Mac) opens a file from the computer:

- a typed-text file (`.txt`) opens as it is;
- a USLM 2 file (`.xml`, a whole title or one or more sections) is printed to
  typed text, and the Title box takes the title in its identifiers.

**File › New blank section** starts a section from `§ 1. Heading`.

The editor warns in the problems panel when a document passes 2,000,000
characters and does not open or accept a text longer than 10,000,000 characters.
The largest section of the Code, 42 U.S.C. 1395ww, is about 844,000 characters.
Open a chapter or a section at a time.

## Typing a section

One line is one element. The full syntax is in
[surface-syntax.md](surface-syntax.md); the lines used most:

```
§ 7. Definitions
In this section—
(1) the term “agency” means—
(A) an Executive agency; and
(B) a military department; and
(2) the term “person” has the meaning given in subsection (a).
(Pub. L. 118–1, § 2, Jan. 5, 2023, 137 Stat. 1.)
```

- `§ 7. Definitions` starts a section: its number and heading.
- `(a)`, `(1)`, `(A)`, `(i)`, `(I)`, `(aa)` start provisions. The editor works out
  the level from the designator and the provisions above it. Where a designator
  could be read at more than one level (`(i)` is a subsection after `(h)` and a
  clause after `(A)`), the As printed view underlines it and its tooltip lists
  the readings; `{clause}(i)` sets the level.
- `(a) In general.—The text.` gives the provision a heading.
- A line with no designator continues the provision above it. `^ text` is text
  after a list, one level up (`^^` two levels).
- A line in parentheses with `Pub. L.`, `Stat.`, `R.S.` or `ch.` and a number is
  the source credit.
- `*Federal Register*` is italic; `[^1 So in original.]` is a footnote and `[^1]`
  a reference to it; `{“quoted text”}` is quoted content; a backslash before
  `*`, `[`, `]`, `{`, `}`, `|` or `\` types that character.

### Notes and tables

After the source credit, `## Editorial Notes` is a cross heading and
`### Amendments` a note; the lines after a note are its paragraphs.
`### {codification} Prior law` gives the note OLRC's topic. Inside a note,
`|= ` is a table caption, `|^ ` a header row and `| ` a body row, with cells
separated by ` | `. See [surface-syntax.md](surface-syntax.md#notes).

### Commands

**Insert** and the toolbar (View › Toolbar) edit the text at the cursor:

| Command | Keys |
| --- | --- |
| New provision at the cursor's level | Ctrl+Enter |
| New subdivision | Shift+Ctrl+Enter |
| Indent (make it a subdivision of the provision before) | Ctrl+] |
| Outdent | Ctrl+[ |
| Heading | Shift+Ctrl+H |
| Italic | Ctrl+I |
| Footnote | Shift+Ctrl+F |

On a Mac, ⌘ takes the place of Ctrl. Each command is one edit and one undo step.
**Edit** has Undo, Redo and Find and replace.

## Views

**View** shows or hides each pane:

- **Typed text**: the document.
- **As printed**: the section laid out as the Code prints it. It can be edited;
  each edit there is made to the typed text.
- **USLM XML**: the XML built from the typed text (hidden at first).
- **Toolbar** and **Checks and problems**.

The line under the menus names the title and the section the cursor is in. The
Title box there sets the title number in the XML identifiers
(`/us/usc/t42/s1983`); opening a section sets it.

## Checks

The badges above the problems panel report:

- **Text check**: the XML holds the typed text exactly, less the markup:
  nothing is added, dropped or moved. A second
  checker in Python and a proof in Lean check the same rules; see the README.
- **Schema check**: the XML is valid USLM 2.1.0. It runs about a second after
  typing stops.

The problems panel lists errors, warnings and notes, each underlined in the
typed text. Clicking a row selects its text; a button beside a row applies its
fix. They include duplicate or skipped designators, a chapeau without a dash, a
list whose punctuation breaks its pattern, a reference to a subsection the
section lacks, unbalanced quotation marks and parentheses, straight quotation
marks, a hyphen in a Public Law number, a note topic OLRC does not use, and an
element OLRC never places where it is. The full list is in the README under
Drafting checks.

## Saving and printing

The editor keeps nothing after the tab closes. **File** saves copies to the
computer:

- **Download typed text** (`usc-t42-s1983.txt`);
- **Download USLM XML**, a whole USLM 2 document (`usc-t42-s1983.xml`);
- **Download PDF**, the As printed view with a running head, page numbers and
  selectable text;
- **Print…**, the same pages through the browser's print dialog (the running
  head and page numbers need Chrome or Edge 131 or later).

A downloaded typed-text or XML file opens again with **File › Open a file…**.
When the page is embedded in another application, **File › Save** and Ctrl+S
hand the text and XML to that application.

When a new version of the editor is deployed, a notice offers **Reload**; the
typed text and the title number are kept across that reload.

## Keyboard

- Tab moves between the menus, the Open box, the toolbar, the panes and the
  problems panel; **Skip to the typed text** is the first stop.
- The toolbar is one stop; the arrow keys, Home and End move along it.
- Escape closes a menu or a tooltip.

The accessibility statement is in [accessibility.md](accessibility.md).
