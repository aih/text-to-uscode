/**
 * A Word document (.docx) → typed text.
 *
 * A file the editor wrote carries the typed text in its custom XML part. When
 * the body still holds the text it was written with, that typed text is the
 * result, character for character. When the body was edited in Word, each
 * paragraph is matched to the line it was written from; an unchanged paragraph
 * keeps its typed line, an edited one has only the changed run of characters
 * replaced in its typed line (its indentation, `*` and other tokens are kept),
 * and a new paragraph becomes a new line.
 *
 * Any other file is read one paragraph to a line: italics become `*…*`, a label
 * Word draws for a numbered list (`(a)`, `1.`) is written into the text, and
 * spaces at the start of a paragraph are dropped. Tracked changes are accepted
 * or rejected as the caller says; comments are dropped and listed; a file with
 * text boxes is refused.
 *
 * Every result is checked: the typed text is parsed, its lines are printed as
 * Word paragraphs (`visibleLines`), and each must equal the paragraph it came
 * from, less what the report says was changed.
 */

import { type CompileOptions } from "./index.js";
import { type VisibleLine, visibleLines } from "./docx.js";
import { type DocxContent, type DocxParagraph, type DocxRun, paragraphText, readDocx, sha256 } from "./ooxml.js";

export interface DocxImportOptions extends CompileOptions {
  /** What to do with tracked changes. Without it, a file that has any returns `needs: "tracked-changes"`. */
  trackedChanges?: "accept" | "reject";
}

export interface DocxImportReport {
  /** `own`: written by the editor and unchanged; `own-edited`: written by the editor and edited in Word; `word`: any other file. */
  source: "own" | "own-edited" | "word";
  paragraphs: number;
  /** Paragraphs of an own file that were edited, added or removed in Word. */
  edited: number;
  added: number;
  removed: number;
  /** Labels Word drew for numbered lists, written into the text: [line number from 1, label]. */
  labels: [number, string][];
  /** Paragraphs whose leading spaces or tabs were dropped. */
  trimmed: number[];
  /** Empty paragraphs skipped. */
  empty: number;
  /** Tracked insertions and deletions, and what was done with them. */
  tracked: { insertions: number; deletions: number; applied?: "accept" | "reject" };
  /** The text of each comment dropped. */
  comments: string[];
  /** Tables whose cells were read as paragraphs. */
  tables: number;
}

export type DocxImportResult =
  | { ok: true; text: string; title?: string; report: DocxImportReport; check: { ok: boolean; failure?: string } }
  | { ok: false; needs: "tracked-changes"; insertions: number; deletions: number; comments: number }
  | { ok: false; error: string };

export async function fromDocx(bytes: Uint8Array, options: DocxImportOptions = {}): Promise<DocxImportResult> {
  let content: DocxContent;
  try {
    content = readDocx(bytes);
  } catch (e) {
    return { ok: false, error: `This is not a Word document the editor can read: ${(e as Error).message}` };
  }
  if (content.textBoxes) return { ok: false, error: `The document has ${content.textBoxes} text box${content.textBoxes === 1 ? "" : "es"}. Move their text into the body and open it again.` };

  const insertions = content.paragraphs.reduce((n, p) => n + p.runs.filter((r) => r.change === "ins").length + (p.mark === "ins" ? 1 : 0), 0);
  const deletions = content.paragraphs.reduce((n, p) => n + p.runs.filter((r) => r.change === "del").length + (p.mark === "del" ? 1 : 0), 0);
  if ((insertions || deletions) && !options.trackedChanges) return { ok: false, needs: "tracked-changes", insertions, deletions, comments: content.comments.length };

  const paragraphs = resolveChanges(content.paragraphs, options.trackedChanges ?? "accept");
  const report: DocxImportReport = {
    source: "word",
    paragraphs: paragraphs.length,
    edited: 0,
    added: 0,
    removed: 0,
    labels: [],
    trimmed: [],
    empty: 0,
    tracked: { insertions, deletions, ...(insertions || deletions ? { applied: options.trackedChanges } : {}) },
    comments: content.comments,
    tables: content.tables,
  };

  const draft = content.draft;
  if (draft && draft.sha256 === (await sha256(draft.text))) {
    const now = paragraphs.map((p) => paragraphText(p));
    const title = draft.title || undefined;
    const opts = { ...options, title: options.title ?? title };
    if ((await sha256(now.join("\n"))) === draft.visibleSha256) {
      report.source = "own";
      return { ok: true, text: draft.text, title, report, check: check(draft.text, opts, now, report) };
    }
    report.source = "own-edited";
    const text = mergeEdits(draft.text, draft.map, now, report);
    return { ok: true, text, title, report, check: check(text, opts, now, report) };
  }

  // Any other Word file.
  const counters = new Map<string, number[]>();
  const lines: string[] = [];
  const expected: string[] = [];
  paragraphs.forEach((p) => {
    let label = "";
    if (p.numbered) {
      const levels = content.numbering.get(p.numbered.numId) ?? [];
      const count = counters.get(p.numbered.numId) ?? [];
      count[p.numbered.level] = (count[p.numbered.level] ?? (levels[p.numbered.level]?.start ?? 1) - 1) + 1;
      count.length = p.numbered.level + 1;
      counters.set(p.numbered.numId, count);
      label = listLabel(levels, count);
    }
    const runs = p.runs.map((r) => ({ ...r }));
    // Leading spaces and tabs would be read as indentation.
    let lead = 0;
    while (runs.length && /^[ \t]/.test(runs[0].text)) {
      const m = /^[ \t]+/.exec(runs[0].text)![0];
      lead += m.length;
      runs[0].text = runs[0].text.slice(m.length);
      if (!runs[0].text) runs.shift();
    }
    const plain = runs.map((r) => r.text).join("");
    if (!plain && !label) {
      report.empty++;
      return;
    }
    if (lead) report.trimmed.push(lines.length + 1);
    if (label) report.labels.push([lines.length + 1, label]);
    for (const part of typed(label ? [{ text: `${label} ` }, ...runs] : runs).split("\n")) lines.push(part);
    for (const part of ((label ? `${label} ` : "") + plain).split("\n")) expected.push(part);
  });
  const text = lines.join("\n");
  return { ok: true, text, report, check: check(text, options, expected, report) };
}

/** Paragraphs with tracked changes applied: the runs to keep, and paragraphs joined where a paragraph mark goes. */
function resolveChanges(paragraphs: DocxParagraph[], how: "accept" | "reject"): DocxParagraph[] {
  const drop = how === "accept" ? "del" : "ins";
  const out: DocxParagraph[] = [];
  let carry: DocxParagraph | null = null;
  for (const p of paragraphs) {
    const runs: DocxRun[] = p.runs.filter((r) => r.change !== drop).map(({ change: _change, ...r }) => r);
    const merged: DocxParagraph = carry ? { ...carry, runs: [...carry.runs, ...runs] } : { ...p, runs };
    // A paragraph mark that is dropped joins this paragraph to the next.
    if (p.mark === drop) carry = merged;
    else {
      out.push(merged);
      carry = null;
    }
  }
  if (carry) out.push(carry);
  return out;
}

const ESCAPE_RE = /[*\\]/g;

/** Word runs as typed text: italics as `*…*`, `*` and `\` escaped, `[^`, `{` and `|` at a line's start escaped. */
function typed(runs: { text: string; italic?: boolean }[]): string {
  let out = "";
  for (const r of runs) {
    const t = r.text.replace(ESCAPE_RE, (c) => `\\${c}`);
    if (r.italic && /\S/.test(r.text)) {
      const m = /^(\s*)(.*?)(\s*)$/s.exec(t)!;
      out += `${m[1]}*${m[2]}*${m[3]}`;
    } else out += t;
  }
  return out
    .split("\n")
    .map((l) => l.replace(/^([{|])/, "\\$1").replace(/\[\^/g, "\\[^"))
    .join("\n");
}

const ROMAN: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
function roman(n: number): string {
  let s = "";
  for (const [v, r] of ROMAN) while (n >= v) {
    s += r;
    n -= v;
  }
  return s;
}
function letters(n: number): string {
  // Word repeats the letter: a … z, aa … zz.
  const c = String.fromCharCode(97 + ((n - 1) % 26));
  return c.repeat(Math.floor((n - 1) / 26) + 1);
}
function formatNumber(n: number, format: string): string {
  switch (format) {
    case "lowerLetter": return letters(n);
    case "upperLetter": return letters(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "bullet": case "none": return "";
    default: return String(n);
  }
}

/** The label Word draws for a list paragraph: `lvlText` with `%1`, `%2`, … replaced by the counters. */
export function listLabel(levels: { format: string; text: string }[], count: number[]): string {
  const level = levels[count.length - 1];
  if (!level || level.format === "bullet" || level.format === "none") return "";
  return level.text.replace(/%(\d)/g, (_, d: string) => formatNumber(count[Number(d) - 1] ?? 1, levels[Number(d) - 1]?.format ?? "decimal"));
}

/**
 * The typed text an own file's edited body stands for. Paragraphs are matched to the lines they were
 * written from by a longest common subsequence of their texts; an unmatched pair at the same place is an
 * edit of that line, the rest are added or removed lines.
 */
function mergeEdits(source: string, map: number[][], now: string[], report: DocxImportReport): string {
  const written = map.map((r) => visibleOf(source, r));
  const lineEnd = (k: number) => {
    const next = map[k + 1];
    if (!next) return source.length;
    let e = next[0];
    // Back over the line break.
    if (source[e - 1] === "\n") e--;
    if (source[e - 1] === "\r") e--;
    return e;
  };
  const lineOf = (k: number) => source.slice(map[k][0], lineEnd(k));

  // LCS over paragraph texts.
  const n = written.length;
  const m = now.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = written[i] === now[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && written[i] === now[j]) {
      out.push(lineOf(i));
      i++;
      j++;
    } else if (i < n && j < m && dp[i + 1][j + 1] >= Math.max(dp[i + 1][j], dp[i][j + 1])) {
      // The same place in both: an edited paragraph.
      out.push(editLine(source, map[i], lineEnd(i), written[i], now[j]));
      report.edited++;
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) {
      out.push(typed([{ text: now[j] }]));
      report.added++;
      j++;
    } else {
      report.removed++;
      i++;
    }
  }
  return out.join("\n");
}

function visibleOf(source: string, ranges: number[]): string {
  let s = "";
  for (let k = 1; k < ranges.length; k += 2) s += source.slice(ranges[k], ranges[k] + ranges[k + 1]);
  return s;
}

/** A typed line with the characters that changed between `before` and `after` (its visible texts) replaced. */
function editLine(source: string, ranges: number[], end: number, before: string, after: string): string {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  // Source offset of visible character k (or the end of the line's last visible character for k = length).
  const offsets: number[] = [];
  for (let k = 1; k < ranges.length; k += 2) for (let o = 0; o < ranges[k + 1]; o++) offsets.push(ranges[k] + o);
  const start = ranges[0];
  const from = p < offsets.length ? offsets[p] : offsets.length ? offsets[offsets.length - 1] + 1 : end;
  const toK = before.length - s;
  const to = toK < offsets.length ? (toK > p ? offsets[toK - 1] + 1 : from) : offsets.length ? offsets[offsets.length - 1] + 1 : end;
  const middle = typed([{ text: after.slice(p, after.length - s) }]);
  return source.slice(start, from) + middle + source.slice(to, end);
}

/** The typed text's lines, printed as Word paragraphs, against the paragraphs read. */
function check(text: string, options: CompileOptions, expected: string[], report: DocxImportReport): { ok: boolean; failure?: string } {
  const { lines } = visibleLines(text, options);
  const got = lines.map((l: VisibleLine) => l.text);
  void report;
  const a = got.filter((l) => l !== "");
  const b = expected.filter((l) => l !== "");
  if (a.length !== b.length) return { ok: false, failure: `${a.length} lines with text, ${b.length} paragraphs with text` };
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return { ok: false, failure: `line ${k + 1} reads “${a[k].slice(0, 60)}”, the paragraph “${b[k].slice(0, 60)}”` };
  return { ok: true };
}
