# Accessibility conformance

USLM Editor targets WCAG 2.2 level AA. Status: partially conformant. The
automated scan and the scripted checks below pass; no run with a screen reader
is recorded.

## How it is checked

`npm run a11y` runs in CI against the built site and writes
`docs/verification/a11y.json`.

- axe-core 4.14.1 with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and
  `wcag22aa`, over ten states at 1280 and 375 pixels wide: the default panes,
  every pane and the toolbar, each of the five menus open, problems listed,
  read-only, and the embedded example. 20 scans, 0 violations.
- Scripted checks for what axe does not test:

| Criterion | Check |
| --- | --- |
| 1.4.10 Reflow | No horizontal scrolling at 320 px wide and at 1280 px zoomed to 200%, with every pane and the toolbar shown and with each menu open; each menu's panel stays inside the window. |
| 1.4.12 Text spacing | With line height 1.5, letter spacing 0.12em, word spacing 0.16em and paragraph spacing 2em, no element that clips its overflow clips text, at both sizes. |
| 1.4.13 Content on hover or focus | A problem's hover card stays open while the pointer is on it, and Escape closes it wherever the keyboard focus is. |
| 2.4.1 Bypass blocks | The first tab stop is "Skip to the typed text", which moves focus into the typed text. |
| 2.4.7 Focus visible | The typed text and As printed panes draw a 2 px outline when focused. Menus, buttons and the toolbar draw one on `:focus-visible`. |
| 4.1.3 Status messages | A second after the checks settle, a `role="status"` region reads the text check's result and the problem count, and the schema check's failure; it speaks only when that sentence changes. Messages from commands ("Put the cursor in the text first.") go to the same region. |

## Keyboard

- Tab order: skip button, Title box, the five menus, the open box and its
  button, the toolbar, the typed text, As printed, the USLM XML, then each
  problem and its fix.
- Tab and Shift+Tab leave both editors; neither captures Tab.
- A menu opens with Enter or Space on its name; Tab moves through its items;
  Escape closes it and returns focus to its name.
- The toolbar is one tab stop. Left and Right move along it and wrap; Home and
  End go to the first and last command.
- Every toolbar and Insert command has a shortcut, listed in the Insert menu
  and in each button's `aria-keyshortcuts`.
- A problem's button moves the cursor to the problem in the typed text; its
  fix button applies the fix.

## WCAG 2.2 criteria new since 2.1

| Criterion | Status |
| --- | --- |
| 2.4.11 Focus not obscured | An open menu covers the panes below it while focus is inside the menu. The problems list scrolls the focused problem into view. |
| 2.5.7 Dragging movements | Nothing is dragged. |
| 2.5.8 Target size | Checked by axe; problem buttons are at least 24 px high. |
| 3.2.6 Consistent help | The Help menu is in the same place in every state. |
| 3.3.7 Redundant entry | No process asks for the same information twice. |
| 3.3.8 Accessible authentication | The editor has no sign-in. A host page that embeds it provides its own. |

## Limitations

- No pass with NVDA, JAWS or VoiceOver is recorded. How each reads the As
  printed view's boxes, headings and quoted text is unmeasured.
- The As printed view is one `role="textbox"`; its levels (subsection,
  paragraph, clause) are drawn by indentation and are not exposed as structure.
- The USLM XML pane is a `<pre>` that reads as one block of text.
- The problems list in the footer has a maximum height of 10rem and scrolls.
- A page that embeds the editor is responsible for its own conformance; the
  editor's styles are scoped to `.uslm-editor`.
