/**
 * Provision levels below a section and the designators each level uses.
 *
 * The ladder is the US Code's: (a) subsection, (1) paragraph, (A) subparagraph,
 * (i) clause, (I) subclause, (aa) item, (AA) subitem, (aaa) subsubitem.
 */

export const LEVELS = [
  "subsection",
  "paragraph",
  "subparagraph",
  "clause",
  "subclause",
  "item",
  "subitem",
  "subsubitem",
] as const;

export type Level = (typeof LEVELS)[number];

/** Depth below the section: subsection 1 … subsubitem 8. The section is 0. */
export function depthOf(level: Level | "section"): number {
  return level === "section" ? 0 : LEVELS.indexOf(level) + 1;
}

export function isLevel(name: string): name is Level {
  return (LEVELS as readonly string[]).includes(name);
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

/** Value of a lower-case Roman numeral written in canonical form, else null. */
export function romanValue(s: string): number | null {
  if (!/^[ivxlcdm]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]];
    const next = i + 1 < s.length ? ROMAN[s[i + 1]] : 0;
    total += v < next ? -v : v;
  }
  return toRoman(total) === s ? total : null;
}

export function toRoman(n: number): string {
  const table: [number, string][] = [
    [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
    [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
  ];
  let out = "";
  for (const [v, r] of table) {
    while (n >= v) {
      out += r;
      n -= v;
    }
  }
  return out;
}

/** `a` → 1, `z` → 26; a run of one repeated letter (`aa`, `aaa`) → [index, repeats]. */
function repeatedLetter(s: string, lower: boolean): [number, number] | null {
  const re = lower ? /^([a-z])\1*$/ : /^([A-Z])\1*$/;
  const m = re.exec(s);
  if (!m) return null;
  const base = lower ? 97 : 65;
  return [m[1].charCodeAt(0) - base + 1, s.length];
}

/**
 * Position of a designator in its level's sequence, or null when the level does not
 * use that form. Inserted designators (`1A` after `1`) are ordered after their base:
 * `[base, suffix]`, suffix 0 when there is none.
 */
export function orderAt(level: Level, d: string): [number, number] | null {
  switch (level) {
    case "subsection": {
      const r = repeatedLetter(d, true);
      return r ? [(r[1] - 1) * 26 + r[0], 0] : null;
    }
    case "paragraph": {
      const m = /^(\d+)([A-Z]*)$/.exec(d);
      if (!m) return null;
      return [Number(m[1]), suffixValue(m[2])];
    }
    case "subparagraph": {
      const r = repeatedLetter(d, false);
      return r ? [(r[1] - 1) * 26 + r[0], 0] : null;
    }
    case "clause": {
      const v = romanValue(d);
      return v === null ? null : [v, 0];
    }
    case "subclause": {
      const v = d === d.toUpperCase() ? romanValue(d.toLowerCase()) : null;
      return v === null ? null : [v, 0];
    }
    case "item": {
      const r = repeatedLetter(d, true);
      return r && r[1] === 2 ? [r[0], 0] : null;
    }
    case "subitem": {
      const r = repeatedLetter(d, false);
      return r && r[1] === 2 ? [r[0], 0] : null;
    }
    case "subsubitem": {
      const r = repeatedLetter(d, true);
      return r && r[1] === 3 ? [r[0], 0] : null;
    }
  }
}

function suffixValue(s: string): number {
  let v = 0;
  for (const ch of s) v = v * 27 + (ch.charCodeAt(0) - 64);
  return v;
}

/** True when `d` can directly follow `last` as a sibling at `level`. */
export function follows(level: Level, last: string, d: string): boolean {
  const a = orderAt(level, last);
  const b = orderAt(level, d);
  if (!a || !b) return false;
  if (b[1] === 0) return b[0] === a[0] + 1;
  return b[0] === a[0] && b[1] > a[1];
}

/** True when `d` is the first designator of `level` (`a`, `1`, `A`, `i`, `I`, `aa`, `AA`, `aaa`). */
export function isFirst(level: Level, d: string): boolean {
  const o = orderAt(level, d);
  return o !== null && o[0] === 1 && o[1] === 0;
}

/** Same form and a later position, with a gap: accepted last, with a warning. */
export function laterWithGap(level: Level, last: string, d: string): boolean {
  const a = orderAt(level, last);
  const b = orderAt(level, d);
  if (!a || !b) return false;
  return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]);
}
