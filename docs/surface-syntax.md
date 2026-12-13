# Surface syntax, version 0

The typed text is read one line at a time. Each line is one of the forms below.
Every character of a line ends up in a text node of the XML, except the
characters listed under [Markup tokens](#markup-tokens).

## Line forms

| Line | XML |
| --- | --- |
| `§ 2. “County” as including “parish”` | `<section identifier="/us/usc/t1/s2"><num value="2">§ 2. </num><heading>“County” as including “parish”</heading>` |
| `(a) In general.—The text.` | `<subsection identifier="…/a"><num value="a">(a) </num><heading class="smallCaps">In general<inline class="noSmallCaps">.—</inline></heading><content>The text.</content>` |
| `(1) The text.` | `<paragraph identifier="…/1"><num value="1">(1) </num><content>The text.</content>` |
| `{clause}(i) The text.` | a `clause`, whatever the designator would otherwise be read as |
| `^ after the list.` | `<continuation>after the list.</continuation>` in the provision one level above the innermost open one; `^^` goes two levels up |
| `§§ 19 to 19c. Repealed.` | `<section identifier="…/s19...19c" status="repealed"><num startValue="19" endValue="19c">§§ 19 to 19c. </num>…`; `§§ 10, 10a.` names 10 and 10a |
| `[§ 111. Repealed. …]` | a section whose number and heading OLRC prints in brackets |
| `(*l*) The text.` | `<num value="l">(<i>l</i>) </num>`: an italic designator, as OLRC sets (l) and (o) apart from (1) and (0) |
| `(Pub. L. 118–1, § 2, 137 Stat. 1.)` | `<sourceCredit>…</sourceCredit>`; a line in parentheses that contains `Stat.`, `Pub. L.`, `R.S.` or `ch.` followed by a number |
| any other line | a further body line of the innermost open provision |

A section heading that begins with `Repealed`, `Omitted`, `Transferred` or
`Renumbered` sets the section's `@status` to that word in lower case.

## Body lines

Text after a provision's designator and heading, and any plain lines after it,
are the provision's body. Body lines before the provision's first child are its
`chapeau`; otherwise they are its `content`. One body line is the element's
text. Several body lines are one `p` each.

## Levels

A designator's form gives the levels it can belong to:

| Level | Designators |
| --- | --- |
| subsection | `(a)` … `(z)`, `(aa)` … |
| paragraph | `(1)`, `(2)`, inserted `(1A)`, `(1B)` |
| subparagraph | `(A)` … `(Z)`, `(AA)` … |
| clause | `(i)`, `(ii)`, … (Roman numerals) |
| subclause | `(I)`, `(II)`, … |
| item | `(aa)`, `(bb)`, … |
| subitem | `(AA)`, `(BB)`, … |
| subsubitem | `(aaa)`, `(bbb)`, … |

Among the levels the form allows, the parser takes the first reading that
applies, in this order (`src/core/resolver.ts`):

1. the next designator after the innermost open provision, at its level;
2. the first designator of the level directly below the innermost open provision;
3. the next designator after an outer open provision, nearest first;
4. the first designator of a level more than one below the innermost open provision.

`(i)` after `(h)` is a subsection by reading 1. `(i)` after `(A)` is a clause by
reading 2. `(i)` after `(h)(1)` is a subsection by reading 3, and the clause
reading is reported as an alternative. A designator that skips positions at an
open level (`(d)` after `(a)`) is accepted at that level with a warning. A
designator no reading accepts is kept as body text with an error.

A designator with no text after it runs into the next one on its line:
`(a)(1) Text` is subsection (a) with paragraph (1) as its first child, and
`(b) Heading.—(1) Text` is subsection (b) with a heading and paragraph (1).

`@identifier` is the section's identifier followed by each designator on the
way down: `/us/usc/t1/s7/a/1/A`. The title number comes from the page's Title
field.

## Inline syntax

Inside any line of text (headings, body lines, continuations, source credits):

| Typed | XML |
| --- | --- |
| `*Federal Register*` | `<i>Federal Register</i>`; a `*` followed by a non-space opens, the next `*` preceded by a non-space closes. `A * B`, `* * *` and a `*` with no partner are text |
| `[^1]` | `<ref class="footnoteRef" idref="…">1</ref>` |
| `[^1 So in original.]` | `<footnote id="…"><num><sup>1</sup></num> So in original.</footnote>`; the white space after the label is the first character of the note's text. Brackets inside the note pair up |
| `{“parish”}` | `<quotedContent>“parish”</quotedContent>`; a `{` straight before `“` opens, the first `}` straight after a `”` closes |
| `\*`, `\[`, `\]`, `\{`, `\}`, `\\` | the character after the backslash |

A footnote reference takes the `id` of the footnote with the same label before
it in the section, or else the first one after it. Footnotes typed straight after
a designator (`(a) [^1][^1 Designation supplied.] Text`) are inside the `num`, as
OLRC writes them.

## Notes

Notes follow the source credit. A line beginning `## ` is a cross heading, a line
beginning `### ` is a note, and every line after it, up to the next note line or
§ line, is a paragraph of that note. Inside a note a line beginning `(a)` or
`(Pub. L.` is a paragraph, not a provision or a source credit.

```
(Pub. L. 116–9, title I, § 1101, Mar. 12, 2019, 133 Stat. 588.)
## Editorial Notes
### Amendments
2019—Pub. L. 116–9 substituted {“parish”} for {“county”}.
### {codification} Prior law
The section was enacted as part of title I.
```

```xml
<notes type="uscNote">
  <note topic="editorialNote" role="crossHeading"><heading>Editorial Notes</heading></note>
  <note topic="amendments"><heading>Amendments</heading><p>2019—Pub. L. 116–9 substituted
    <quotedContent>“parish”</quotedContent> for <quotedContent>“county”</quotedContent>.</p></note>
  <note topic="codification"><heading>Prior law</heading><p>The section was …</p></note>
</notes>
```

### Tables

Inside a note, a line beginning `|= `, `|^ ` or `| ` is a table line, and
consecutive table lines are one table:

| Typed | XML |
| --- | --- |
| `\|= Historical and Revision Notes` | `<xhtml:caption role="title">`; it starts a table. Further `\|= ` lines before the first row make the caption one `<p role="title">` per line, as OLRC writes a two-line caption |
| `\|^ *Revised*\n*Section* \| *Source*` | a row of `<xhtml:th>` cells in `<xhtml:thead>` |
| `\| 30503(a) \| 15:2043(a)(1).` | a row of `<xhtml:td>` cells in `<xhtml:tbody>` |

Cells are split at ` | `. A line ending ` |` ends with an empty cell. Inside a
cell `\|` is a bar and `\n` is a line break (`<br/>`); `\\n` is a backslash and
an `n`. The parser writes an `<xhtml:colgroup>` with one `<xhtml:col>` per column,
the first `role="stub"` and the others `role="reading"`. A row with a different
number of cells from the rows above it gets a warning. A paragraph of a note that
begins with a bar is written `\| …`.

```
### Historical and Revision Notes
|= Historical and Revision Notes
|^ *Revised*\n*Section* | *Source (U.S. Code)* | *Source (Statutes at Large)*
| 30503(a) | 15:2043(a)(1). | Oct. 25, 1992, Pub. L. 102–519, § 203, 106 Stat. 3391.
| 30503(b) | 15:2043(a)(2). |
In subsection (a), the words “for use in operating” are substituted.
```

A table round-trips by its content: caption, rows, cells, their text, italics,
line breaks and footnotes. OLRC's column widths, borders and the cell
attributes `stubHierarchy`, `leaders` and `leaderAlign`, and the `inline`
wrappers in its cells and captions, are not in the typed text and are left out
of the comparison (`canonical` in `src/core/xml.ts`). Tables outside notes,
`colspan`, `rowspan`, a `p` inside a cell and a `role="subtitle"` caption line
are not in the syntax yet.

The `@topic` follows from the heading: `Editorial Notes` → `editorialNote`,
`Statutory Notes and Related Subsidiaries` → `statutoryNotes`, `Executive
Documents` → `execDoc`; `Amendments` → `amendments`, `References in Text`,
`Codification`, `Prior Provisions`, `Effective Date`, `Effective Date of … Amendment`,
`Short Title`, `Short Title of … Amendment`, `Transfer of Functions`, `Change of
Name` and others in `src/core/notes.ts`; anything else → `miscellaneous`.
`### {topic} Heading` gives another topic, and `### {topic}` alone is a note with
no heading. A heading that begins with `{word} ` is written `\{word} …`.

## Bills and resolutions

A text whose first lines hold a Congress line (`119th CONGRESS`), a measure
number (`H. R. 2347`), a document title (`A BILL`), an enacting clause, a
`SECTION 1.` or `SEC. 2.` line, a division or title line, or a `Resolved,` clause
is a measure (`detectKind` in `src/core/bill.ts`). It is written as a `<bill>` or
a `<resolution>` instead of sections of the Code. `§` lines are not read in a
measure.

### Preface and long title

| Line | XML |
| --- | --- |
| `119th CONGRESS` | `<preface><congress value="119">119th CONGRESS</congress>` |
| `1st Session` | `<session value="1">1st Session</session>` |
| `H. R. 2347` | `<dc:type>H. R. </dc:type><docNumber>2347</docNumber>`; also `S.`, `H. RES.`, `S. RES.`, `H. J. RES.`, `S. J. RES.`, `H. CON. RES.`, `S. CON. RES.` |
| `IN THE HOUSE OF REPRESENTATIVES`, `IN THE SENATE OF THE UNITED STATES` | `<currentChamber>` |
| `March 25, 2025` | `<action><date>` |
| any other line before the document title | `<actionDescription>` in the same `<action>` |
| `A BILL`, `AN ACT`, `JOINT RESOLUTION`, `CONCURRENT RESOLUTION`, `RESOLUTION` | `<main><longTitle><docTitle>` |
| the line after it | `<officialTitle>` |
| `Be it enacted by …,` | `<enactingFormula>`; text after `, That ` starts an unnumbered first section |
| `TITLE I` alone, then a line in capitals | the unit's `num`, then its `heading` |
| `Whereas …`, `Now, therefore, …` | `<preamble><recital>` |
| `Resolved, ` or `Resolved by …, ` | `<resolvingClause>`; the rest of the line starts an unnumbered first section. `*Resolved by …,* That` and `*Be it enacted by …,* That` are the same clauses in italics |

The measure's identifier is `/us/bill/{congress}/{type}/{number}`, for example
`/us/bill/119/hr/2347`; without a preface it is `/us/bill/0/hr/0`.

### Sections and the levels above them

| Line | XML |
| --- | --- |
| `SECTION 1. SHORT TITLE.`, `SEC. 2. DEFINITIONS.` | `<section identifier="…/s2"><num value="2">SEC. 2. </num><heading>DEFINITIONS.</heading>` |
| `Sec. 101. In addition to …` (lower-case text after the number) | a section with no heading, the text as its content |
| `SEC. __. HEADING.` | a section whose number is not yet assigned: no `@value`, no identifier |
| `DIVISION A—…`, `TITLE I—…`, `Subtitle A—…`, `PART 1—…`, `Subpart A—…`, `CHAPTER 1—…`, `Subchapter A—…` | `<division>` … `<subchapter>` with `num` and `heading`; each one closes the units of its rank and below |

Identifiers nest: `/us/bill/119/hr/2347/tI/s101/a`. Lines under a section are
read as in a section of the Code: designators, headings, chapeaux, continuations.

### Table of contents

A line ending `table of contents … :` (`The table of contents for this Act is as
follows:`), or a section headed `TABLE OF CONTENTS.`, opens a table of contents. Each following line that begins `Sec. 1.`
or with a unit's designator (`TITLE I—`) is one `<referenceItem>`, with a
`<designator>` and a `<label>`; the table is placed in the content of the line
that opened it. The table ends at the first other line, or at a line whose
designator it already lists: `TITLE I—TAX PROVISIONS` after
`Sec. 101. …` starts the title itself.

### Amending instructions and quoted blocks

In a line that reads like an instruction (`is amended`, `striking`, `inserting`,
`adding`, `redesignating`, `repealed`), the editor marks:

| Text | XML |
| --- | --- |
| `is amended to read as follows` | `<amendingAction type="substitute">` |
| `is amended` | `<amendingAction type="amend">` |
| `is repealed` | `<amendingAction type="repeal">` |
| `striking`, `strike` | `<amendingAction type="delete">` |
| `inserting`, `insert` | `<amendingAction type="insert">` |
| `adding`, `add` | `<amendingAction type="add">` |
| `redesignating`, `redesignate` | `<amendingAction type="redesignate">` |
| `“…”` on one line | `“<quotedText>…</quotedText>”` |

In any line, `26 U.S.C. 104(a)(2)` is `<ref href="/us/usc/t26/s104/a/2">`,
`Public Law 115–123` and `Pub. L. 115–123` are `<ref href="/us/pl/115/123">`, and
`“…”` after `cited as` or `cited as the` is `<shortTitle role="act">`.

A quoted block is one or more lines that each begin with `“`, after a line that
ends `following:` or `follows:`, or after a line that leaves a `“` open. It runs
to the line that ends `”` followed by at most a few characters (`”.`, `”;
and`). The block is parsed as provisions of the law being amended: designators
keep their `“` (`<num value="A">“(A) </num>`), no element in it has an
identifier, and its first provision takes the level the instruction names
(`after subparagraph (D)` makes `“(E)` a subparagraph). The block is a
`<quotedContent>` in the instruction's line, and the characters after the
closing `”` are `<inline role="after-quoted-block">`. A block that reaches the
end of the text without its closing `”` is reported as `quote-unclosed`.

### Appropriations

Outside a section, a line in capitals (`AGRICULTURAL PROGRAMS`) is a major
heading, `<appropriations level="major"><heading>`. `{intermediate} Office of the
Secretary` and `{small} …` give the other two levels; `{major} ` names the first
explicitly. The lines that follow, up to the next heading, unit or section, are
the heading's `<content>`. In such a content, `*Provided*, That …` and
`*Provided further*, That …` each begin a `<proviso>` that runs to the next one or
to the end of the line.

### Documents

`toUslm` and **File › Download USLM XML** write the `<bill>` or `<resolution>`
with a `<meta>` block holding `dc:type` (`House Bill`), `docNumber`, `congress`
and `session`, and the measure's identifier on the root. The text check reads
the measure without `meta`, which holds no typed text.

## Amendments

A text whose first line is `AMENDMENT TO H.R. 9001`, `AMENDMENT IN THE NATURE OF
A SUBSTITUTE TO H.R. 9001`, `AMENDMENT TO THE AMENDMENT …` or `SA 12. …` is an
amendment (`parseAmendment` in `src/core/amendment.ts`). It is written as an
`<amendment>`.

| Line | XML |
| --- | --- |
| `AMENDMENT TO H.R. 9001` | `<amendPreface><docTitle>`; the measure named is the amendment's target, and `TO THE AMENDMENT` makes it a second-degree amendment |
| `SA 12. Mr. … submitted an amendment …` | a Senate amendment, number 12 |
| any other line before the first instruction (`OFFERED BY MS. SPONSOR OF OHIO`) | `<amendPreface><p>` |
| a line that begins `Page`, `On page`, `Beginning on page`, `At the end of`, `At the appropriate place`, `After`, `Before`, `In section …`, `In title …`, `Strike`, `Insert`, `Add` or `Redesignate` | `<amendmentInstruction><content>` in `<amendMain>` |
| the lines after an instruction that ends `following:` or `follows:`, to the next instruction | `<amendmentContent>` in that instruction |
| `Amend the title so as to read: “…”.` | `<officialTitleAmendment>` with the new title as `<officialTitle>` |

Inserted text that begins with `SEC.` or a unit line (`TITLE II—`) is read as
sections and units of a bill; other inserted text is read as provisions, its
first line taking the level of its designator. Inserted text carries no
identifiers. Within an instruction the editor reads:

| Text | Read as |
| --- | --- |
| `page 3, line 12`, `page 3, beginning on line 12` | the place the instruction starts |
| `through line 20`, `through page 4, line 2` | where `and all that follows through` ends |
| `strike “…”` | the text struck |
| `the first place it appears`, `each place it appears` | which occurrence |
| `section 101(a)`, `title I`, `subsection (b)` | the provision the instruction names |
| `is amended to read as follows`, `strike … and insert` | a substitution |

The instruction forms the editor carries out (`src/core/execute.ts`) are listed in
the user guide under Changes the instructions make.

`toUslm` and **File › Download USLM XML** write the `<amendment>` with an
`<amendMeta>` block holding `dc:type`, `amendmentNumber`, `amendDegree` and
`amendStage` (`proposed`).

## Markup tokens

| Token | Example |
| --- | --- |
| line break | `\n`, `\r\n`, `\r` |
| indentation | spaces or tabs at the start of a line |
| level override | `{clause}` before a designator |
| continuation marker | `^ `, `^^ ` (the carets and one space) |
| italics | the two `*` around italic text, and around an italic designator |
| footnote | the `[^` and `]` around a footnote or a footnote reference |
| escape | the `\` before `*`, `[`, `]`, `{`, `}`, `\|` or `\` |
| quoted content | the `{` and `}` around `“…”` |
| note | `## ` or `### ` at the start of a note line, and `{topic} ` after it |
| appropriations level | `{major} `, `{intermediate} ` or `{small} ` at the start of a line in a measure |
| table | `\|= `, `\|^ ` or `\| ` at the start of a table line, each ` \| ` between cells, a ` \|` that ends a line, and `\n` in a cell |

Consequences: a line cannot begin with a space or tab that is part of the text,
and a text node cannot contain a line break.

## Not yet in the syntax

In sections of the Code: `ref` other than a footnote reference, `sup` outside a footnote, `b`, `list`,
`quotedContent` that holds provisions or an `inline`, tables outside notes,
a heading inside a content, and a `content` holding a single `p`. The printer flattens these to their text and names them; such
sections do not round-trip (`docs/verification/`).
