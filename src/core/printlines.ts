/**
 * The lines of a bill print: for each page of a GPO bill PDF, the text of each
 * numbered line. The margin numbers and the words beside them come from
 * pdf.js's text positions; the running head, the page number and the footer
 * carry no margin number and are left out.
 *
 * GPO's prints set quotation marks as pairs of single marks (‘‘ ’’) and
 * hyphenate words at the end of a line; `normalizePrint` and `textFrom` undo
 * both, so typed text can be looked for in a print.
 */

export interface PrintLines {
  /** Lines by page, then by line number; page numbers are the PDF's pages from 1. */
  pages: Map<number, Map<number, string>>;
  /** The measure the print is of, from its first page (`H. R. 2347`), when found. */
  measure?: string;
}

/** pdf.js's `getDocument`, as the caller loads it (the legacy build in Node, the main build with its worker in a page). */
export type GetDocument = (src: { data: Uint8Array }) => {
  promise: Promise<{
    numPages: number;
    getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>;
  }>;
};

interface Item {
  str: string;
  transform: number[];
  width: number;
}

export async function readPrint(bytes: Uint8Array, getDocument: GetDocument): Promise<PrintLines> {
  const pdf = await getDocument({ data: bytes }).promise;
  const pages = new Map<number, Map<number, string>>();
  let measure: string | undefined;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const items = (await page.getTextContent()).items.filter((i): i is Item => typeof (i as Item).str === "string" && Array.isArray((i as Item).transform));
    if (p === 1) {
      const all = items.map((i) => i.str).join(" ");
      const m = /\b(H\. ?R\.|S\.|H\. ?RES\.|S\. ?RES\.|H\. ?J\. ?RES\.|S\. ?J\. ?RES\.|H\. ?CON\. ?RES\.|S\. ?CON\. ?RES\.) ?(\d+)\b/.exec(all);
      if (m) measure = `${m[1]} ${m[2]}`;
    }
    // Margin numbers: a number alone, left of the text column.
    const numbers = items.filter((i) => /^\d{1,2}$/.test(i.str.trim()) && i.transform[4] < 160);
    if (!numbers.length) continue;
    const left = Math.max(...numbers.map((i) => i.transform[4] + i.width));
    const lines = new Map<number, string>();
    for (const n of numbers) {
      const y = n.transform[5];
      const words = items
        .filter((i) => i !== n && Math.abs(i.transform[5] - y) < 2.5 && i.transform[4] > left)
        .sort((a, b) => a.transform[4] - b.transform[4]);
      let text = "";
      let end = -Infinity;
      for (const w of words) {
        // A gap wider than a few points between two items is a space pdf.js left out.
        if (text && w.transform[4] - end > 2 && !/\s$/.test(text) && !/^\s/.test(w.str)) text += " ";
        text += w.str;
        end = w.transform[4] + w.width;
      }
      lines.set(Number(n.str.trim()), text.replace(/\s+/g, " ").trim());
    }
    pages.set(p, lines);
  }
  return { pages, measure };
}

/** GPO's print forms as typed: ‘‘ → “, ’’ → ”, runs of spaces → one. */
export function normalizePrint(s: string): string {
  return s.replace(/‘‘/g, "“").replace(/’’/g, "”").replace(/``/g, "“").replace(/''/g, "”").replace(/\s+/g, " ");
}

/**
 * The text from page `page`, line `line` onward, as one string, with each line's offset in it. A word
 * hyphenated at the end of a line is joined (`in-` + `serting` → `inserting`).
 */
export function textFrom(print: PrintLines, page: number, line: number, count = 40): { text: string; starts: { page: number; line: number; at: number }[] } {
  let text = "";
  const starts: { page: number; line: number; at: number }[] = [];
  let p = page;
  let l = line;
  for (let k = 0; k < count; k++) {
    const lines = print.pages.get(p);
    if (!lines) break;
    const t = lines.get(l);
    if (t === undefined) {
      // Next page.
      p++;
      l = 1;
      if (!print.pages.get(p)) break;
      continue;
    }
    const s = normalizePrint(t);
    if (text && /[A-Za-z]-$/.test(text) && /^[A-Za-z]/.test(s)) text = text.slice(0, -1);
    else if (text) text += " ";
    starts.push({ page: p, line: l, at: text.length });
    text += s;
    l++;
  }
  return { text, starts };
}
