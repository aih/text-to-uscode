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

## Drafting a bill or resolution

A text that begins like a measure is read as one: a Congress line
(`119th CONGRESS`), a measure number (`H. R. 2347`), `A BILL`, an enacting
clause, `SECTION 1.` or `SEC. 2.`, a `TITLE I—` line, or `Resolved,`. The XML is
then a `<bill>` or `<resolution>`, and the line under the menus names the
measure (`119th Congress, H. R. 2347`) in place of the Title box. The Open box
lists three examples: a bill that amends the law, a simple resolution and an
appropriations bill.

A bill is typed as it prints:

```
119th CONGRESS
1st Session
H. R. 2347
IN THE HOUSE OF REPRESENTATIVES
A BILL
To amend the Internal Revenue Code of 1986 to …
Be it enacted by the Senate and House of Representatives of the United States of America in Congress assembled,
SECTION 1. SHORT TITLE.
This Act may be cited as the “Example Act”.
TITLE I—TAX PROVISIONS
SEC. 101. EXCLUSION.
(a) In General.—Section 104(a)(2) of the Internal Revenue Code of 1986 (26 U.S.C. 104(a)(2)) is amended by striking “physical” and inserting the following:
“on account of—
“(A) physical injuries, or
“(B) any act described in section 2.”.
```

- `SEC. 101.` lines start sections; `DIVISION`, `TITLE`, `Subtitle`, `PART`,
  `Subpart`, `CHAPTER` and `Subchapter` lines start the levels above them.
  `SEC. __.` is a section whose number is still to be assigned.
- After a line that ends `table of contents for this Act is as follows:`, the
  `Sec. 1. …` and `TITLE I—…` lines are the table of contents.
- Lines that begin `“` after a line ending `following:` are a quoted block: the
  text being inserted into the law, read as that law's provisions. The block ends
  at the line that ends `”.` (or `”;`, `”; and`).
- In an instruction, `is amended`, `striking`, `inserting`, `adding` and
  `redesignating` are marked as amending actions and `“…”` as quoted text. U.S.
  Code citations (`26 U.S.C. 104(a)(2)`) and Public Law numbers become links in the XML.
- In an appropriations bill, a line in capitals outside a section is a major
  heading; `{intermediate} ` or `{small} ` before a line makes it a lower
  heading. `*Provided*, That …` begins a proviso.

The full syntax is in [surface-syntax.md](surface-syntax.md#bills-and-resolutions).

The problems panel adds checks for measures: a section number repeated, out of
order or skipped; a section with no number yet; sections with and without
headings; a table of contents that lists a section the bill lacks, misses one it
has, or gives a heading that differs from the section's; an enacting clause that
differs from 1 U.S.C. 101 (with the standard wording as its fix); and a long
title that does not begin with a verb or, in a bill, does not end with a period.
References in an amending instruction name provisions of the law being amended,
so they are not checked against the bill.

Downloads of a measure are named for it (`BILLS-119hr2347.xml`, `.txt`, `.pdf`).
The XML download is the whole measure with a `meta` block.

## Drafting an amendment

A text whose first line is `AMENDMENT TO H.R. 9001` (or `AMENDMENT IN THE
NATURE OF A SUBSTITUTE TO …`, `AMENDMENT TO THE AMENDMENT …`, or a Senate
`SA 12.` line) is read as an amendment to that measure. The line under the menus
names it (`Amendment to H.R. 9001`) and, with the cursor in an instruction, says
which (`Instruction 2 of 4`). The Open box lists an example.

```
AMENDMENT TO H.R. 9001
OFFERED BY MS. SPONSOR OF OHIO
In section 101(a), strike “on account of personal physical injuries or physical sickness” and insert “on account of personal injuries”.
At the end of section 101, add the following:
(c) Regulations.—The Secretary of the Treasury shall issue regulations to carry out this section.
Page 2, line 4, strike “physical” and insert “bodily”.
Amend the title so as to read: “A bill to amend …”.
```

- Each line that begins `Page`, `At the end of`, `In section`, `Strike`,
  `Insert` and the like starts an instruction.
- Lines after an instruction that ends `following:` are the text it inserts, up
  to the next instruction. `SEC.` and `TITLE` lines there are read as a bill's
  sections and titles; `(c)` and the like as provisions.
- `Amend the title so as to read: “…”.` replaces the long title.

**File › Open the measure being amended…** takes the measure as a GPO PDF print
(from GovInfo, saved to your computer), a text file, a Word file or USLM XML.
With a print open, the problems panel checks each `page N, line M` against the
print: a line the print does not have, a struck phrase that is not on that line,
or one that begins there more than once. With any form of the measure open, it
checks that `section 101(a)`, `title I` and the like exist in it. Without one,
a note on the first instruction says the places are not checked. The panel also
reports instructions out of page-and-line order, a `through` place before its
start, and a title amendment that strikes and inserts in place of restating
the title.

Downloads of an amendment are named for its target
(`amendment-to-hr9001.xml`, `.txt`, `.pdf`, `.docx`).

## Changes the instructions make

**View › Changes the instructions make** opens a fourth pane. For a bill, it
lists each section of the Code an instruction names (`26 U.S.C. 104(a)(2)`, or
`section 7 of title 1, United States Code`), with each instruction marked
**Done** or **Not done** and why, and the section as amended: struck words in
red and crossed out, inserted words in green and underlined. The sections come
from the section library; without one, Title 1 is available. For an amendment,
the pane shows the measure as amended, once the measure is open as text, Word or
XML through **File › Open the measure being amended…**; a page-and-line
instruction is placed by the print when one is open.

Clicking an instruction's line selects it in the typed text. **Download as Word,
tracked** saves the amended text as a Word file whose changes are tracked
changes; **File › Download the changes as Word, tracked** saves every amended
text in one file. **Open the text as amended** replaces the typed text with it.

The editor carries out striking and inserting quoted words (with `each place it
appears`, `the first place it appears`, `and all that follows through`, and
`the period at the end`), inserting quoted words before or after others,
inserting or adding a quoted block, striking a provision, redesignating
provisions, `is amended to read as follows:`, `is repealed`, an amendment in
the nature of a substitute, and a title amendment. An instruction in another
form is listed as not carried out. The problems panel reports an instruction
whose words are not in the provision it names, appear more than once with no
occurrence given, or name a provision the law or measure does not have.

## Views

**View** shows or hides each pane:

- **Typed text**: the document. Selecting a whole word of two or more letters
  highlights its other occurrences in green.
- **As printed**: the section laid out as the Code prints it. It can be edited;
  each edit there is made to the typed text.
- **USLM XML**: the XML built from the typed text (hidden at first).
- **Changes the instructions make**: a bill's or amendment's instructions
  carried out, as a redline (hidden at first).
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
- **Download Word document** (`.docx`): one paragraph a typed line, with the
  markup turned into Word formatting (italics, bold designators, small-capital
  headings, an indent per level, a quoted block one step further in), lines
  numbered on each page, and the typed text kept inside the file;
- **Print…**, the same pages through the browser's print dialog (the running
  head and page numbers need Chrome or Edge 131 or later).

A downloaded typed-text or XML file opens again with **File › Open a file…**.

**File › Open a file…** also opens a Word document (`.docx`):

- A file the editor saved opens as the typed text it was saved from. Paragraphs
  edited in Word replace only the characters that changed in their lines, so
  indentation, `*` and the other markup stay; paragraphs added in Word become new
  lines and paragraphs deleted remove their lines.
- Any other Word file opens one paragraph to a line. Italics become `*…*`. The
  labels Word draws for numbered lists (`(a)`, `1.`) are written into the text.
  Spaces and tabs at the start of a paragraph and empty paragraphs are dropped.
- A file with tracked changes asks first: **Accept all**, **Reject all** or
  **Cancel**.
- Comments are dropped. A file with text boxes is not opened.

The line beside the Open box says what the import did: list labels written in,
tracked changes accepted or rejected, comments dropped, lines trimmed. The
editor then checks that each line, printed as Word would show it, matches its
paragraph, and says so if one does not.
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
