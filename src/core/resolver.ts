/**
 * Assigns a provision level to a designator from the provisions open above it.
 *
 * The stack holds the open provisions, the section first. A designator is tried
 * against four readings, in this order, and the first that applies wins:
 *
 *   1. sibling  — it follows the innermost open provision at that provision's level;
 *   2. child    — it is the first designator of the level directly below the
 *                 innermost open provision;
 *   3. ancestor — it follows an outer open provision at that provision's level,
 *                 nearest first;
 *   4. skip     — it is the first designator of a level more than one below the
 *                 innermost open provision (a section holding paragraphs directly).
 *
 * When more than one reading applies, the others are returned as alternatives so
 * the editor can show the choice. A designator no reading accepts is resolved by
 * `gap` (same form, later position, at the nearest open level that uses the form)
 * with a warning, and otherwise is unresolved.
 */

import { type Level, LEVELS, depthOf, follows, isFirst, laterWithGap, orderAt } from "./designators.js";

export interface StackEntry {
  level: Level | "section";
  designator: string;
}

export type Rule = "sibling" | "child" | "ancestor" | "skip" | "gap" | "override";

export interface Resolution {
  level: Level;
  /** Index into the stack of the entry the new provision goes under. */
  parentIndex: number;
  rule: Rule;
  alternatives: { level: Level; rule: Rule }[];
}

interface Reading {
  level: Level;
  parentIndex: number;
  rule: Rule;
}

export function readings(stack: readonly StackEntry[], d: string): Reading[] {
  const out: Reading[] = [];
  const topIndex = stack.length - 1;
  const top = stack[topIndex];
  const topDepth = depthOf(top.level);

  // 1. sibling of the innermost open provision.
  if (top.level !== "section" && follows(top.level, top.designator, d)) {
    out.push({ level: top.level, parentIndex: topIndex - 1, rule: "sibling" });
  }
  // 2. first child at the next level down.
  const next = LEVELS[topDepth];
  if (next && isFirst(next, d)) {
    out.push({ level: next, parentIndex: topIndex, rule: "child" });
  }
  // 3. sibling of an outer open provision, nearest first.
  for (let i = topIndex - 1; i >= 1; i--) {
    const e = stack[i];
    if (e.level !== "section" && follows(e.level, e.designator, d)) {
      out.push({ level: e.level, parentIndex: i - 1, rule: "ancestor" });
    }
  }
  // 4. first child at a level further down.
  for (let k = topDepth + 1; k < LEVELS.length; k++) {
    if (isFirst(LEVELS[k], d)) {
      out.push({ level: LEVELS[k], parentIndex: topIndex, rule: "skip" });
    }
  }
  return out;
}

export function resolve(stack: readonly StackEntry[], d: string): Resolution | null {
  const all = readings(stack, d);
  if (all.length > 0) {
    const [first, ...rest] = all;
    return {
      ...first,
      alternatives: rest.map((r) => ({ level: r.level, rule: r.rule })),
    };
  }
  for (let i = stack.length - 1; i >= 1; i--) {
    const e = stack[i];
    if (e.level !== "section" && laterWithGap(e.level, e.designator, d)) {
      return { level: e.level, parentIndex: i - 1, rule: "gap", alternatives: [] };
    }
  }
  return null;
}

/** Where a provision of a forced level goes: under the innermost open entry shallower than it. */
export function placeForced(stack: readonly StackEntry[], level: Level): number {
  const depth = depthOf(level);
  for (let i = stack.length - 1; i >= 0; i--) {
    if (depthOf(stack[i].level) < depth) return i;
  }
  return 0;
}

/** Levels whose designator form accepts `d`, shallowest first. */
export function formsOf(d: string): Level[] {
  return LEVELS.filter((l) => orderAt(l, d) !== null);
}
