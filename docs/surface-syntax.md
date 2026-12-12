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

## Markup tokens

| Token | Example |
| --- | --- |
| line break | `\n`, `\r\n`, `\r` |
| indentation | spaces or tabs at the start of a line |
| level override | `{clause}` before a designator |
| continuation marker | `^ `, `^^ ` (the carets and one space) |

Consequences: a line cannot begin with a space or tab that is part of the text,
and a text node cannot contain a line break.

## Not yet in the syntax

`i`, `ref`, `footnote`, `sup`, `list`, `quotedContent`, `notes`, tables, a
heading whose dash is not `.—` inside an `inline`, and a `content` holding a
single `p`. The printer flattens these to their text and names them; such
sections do not round-trip (`docs/verification/`).
