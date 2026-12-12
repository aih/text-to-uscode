/**
 * Edits in the WYSIWYG view, expressed as edits to the typed source.
 *
 * A transaction that changes the document is accepted when it is a single
 * replacement whose ends both sit in textblocks. Its ends are converted to source
 * offsets through the textblocks' segments and the inserted content becomes the
 * inserted source text, with textblock boundaries written as line breaks. Anything
 * else (a structural step from a built-in command) is refused; the commands that
 * change structure are defined here as source edits instead.
 */

import type { Node as PMNode } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import { toSource } from "./pm.js";

/** Converts a document position to a source offset; `null` when it has none. */
export type SourceOf = (doc: PMNode, pos: number) => number | null;

export interface SourceEdit {
  from: number;
  to: number;
  insert: string;
}

export function editFromTransaction(before: PMNode, tr: Transaction, srcOf: SourceOf = toSource): SourceEdit | null {
  if (tr.steps.length !== 1) return null;
  const step = tr.steps[0];
  if (!(step instanceof ReplaceStep)) return null;
  const { from, to, slice } = step as unknown as { from: number; to: number; slice: { content: PMNode["content"] } };
  const a = srcOf(before, from);
  const b = srcOf(before, to);
  if (a === null || b === null || b < a) return null;
  const insert = slice.content.size ? slice.content.textBetween(0, slice.content.size, "\n", "\n") : "";
  return { from: a, to: b, insert };
}

/** Enter: a line break in the source at the cursor (replacing a selection). */
export function enterEdit(state: EditorState, srcOf: SourceOf = toSource): SourceEdit | null {
  const a = srcOf(state.doc, state.selection.from);
  const b = srcOf(state.doc, state.selection.to);
  if (a === null || b === null) return null;
  return { from: Math.min(a, b), to: Math.max(a, b), insert: "\n" };
}

/** Backspace or Delete with an empty selection at a textblock edge: remove the source code unit beside it. */
export function edgeDelete(state: EditorState, forward: boolean, source: string, srcOf: SourceOf = toSource): SourceEdit | null {
  const sel = state.selection;
  if (!sel.empty) return null;
  const $c = sel.$from;
  if (!$c.parent.isTextblock) return null;
  const atEdge = forward ? $c.parentOffset === $c.parent.content.size : $c.parentOffset === 0;
  if (!atEdge) return null;
  const at = srcOf(state.doc, sel.from);
  if (at === null) return null;
  if (forward) {
    if (at >= source.length) return null;
    const n = source.startsWith("\r\n", at) ? 2 : 1;
    return { from: at, to: at + n, insert: "" };
  }
  if (at === 0) return null;
  const n = at >= 2 && source.slice(at - 2, at) === "\r\n" ? 2 : 1;
  return { from: at - n, to: at, insert: "" };
}
