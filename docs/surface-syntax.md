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
| table | `\|= `, `\|^ ` or `\| ` at the start of a table line, each ` \| ` between cells, a ` \|` that ends a line, and `\n` in a cell |

Consequences: a line cannot begin with a space or tab that is part of the text,
and a text node cannot contain a line break.

## Not yet in the syntax

`ref` other than a footnote reference, `sup` outside a footnote, `b`, `list`,
`quotedContent` that holds provisions or an `inline`, tables outside notes,
a heading inside a content, and a `content` holding a single `p`. The printer flattens these to their text and names them; such
sections do not round-trip (`docs/verification/`).
