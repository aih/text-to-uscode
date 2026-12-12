/**
 * The section picker: opens any section of the US Code printed at build time by
 * scripts/build-sections.ts into public/sections/.
 *
 * A title is chosen from a list; a section is typed as its number ("45f"), as a
 * citation ("16 U.S.C. 45f", "16 USC § 45f"), or picked from the suggestions.
 * The address keeps the open section as #t16/s45f, so a section can be linked.
 */

export interface TitleEntry {
  num: string;
  name: string;
  sections: number;
  schema: string;
  release: string;
}

/** [section number, heading, elements the printer flattened] */
export type SectionEntry = [string, string, string[]];

export interface Opened {
  title: TitleEntry;
  number: string;
  heading: string;
  unsupported: string[];
  text: string;
}

const CITATION_RE = /^\s*(\d+[a-zA-Z]?)\s*(?:U\.?\s*S\.?\s*C\.?(?:\s*A\.?)?|USC)?\s*(?:§+|sec(?:tion|\.)?)?\s*([0-9][0-9A-Za-z–-]*)\s*$/i;
const NUMBER_RE = /^\s*(?:§+|sec(?:tion|\.)?)?\s*([0-9][0-9A-Za-z–-]*)\s*(?:\s[—-]\s.*)?$/i;

/** A typed citation or section number, read as [title or null, section]. */
export function readCitation(input: string): [string | null, string] | null {
  const withTitle = /U\.?\s*S\.?\s*C|USC|\//i.test(input) ? CITATION_RE.exec(input.replace("/", " USC ")) : null;
  if (withTitle) return [withTitle[1].toLowerCase(), withTitle[2]];
  const bare = NUMBER_RE.exec(input);
  return bare ? [null, bare[1]] : null;
}

/** OLRC writes ranges in section numbers with an en dash; a keyboard types a hyphen. */
const norm = (s: string) => s.replace(/-/g, "–").toLowerCase();

export class Library {
  titles: TitleEntry[] = [];
  private sections = new Map<string, SectionEntry[]>();

  constructor(private base: string) {}

  async load(): Promise<boolean> {
    try {
      const r = await fetch(`${this.base}/index.json`);
      if (!r.ok) return false;
      this.titles = await r.json();
      return this.titles.length > 0;
    } catch {
      return false;
    }
  }

  async sectionsOf(num: string): Promise<SectionEntry[]> {
    let s = this.sections.get(num);
    if (!s) {
      const r = await fetch(`${this.base}/t${num}/index.json`);
      if (!r.ok) throw new Error(`Title ${num} is not in the library.`);
      s = (await r.json()) as SectionEntry[];
      this.sections.set(num, s);
    }
    return s;
  }

  async open(num: string, number: string): Promise<Opened> {
    const title = this.titles.find((t) => t.num === num.toLowerCase());
    if (!title) throw new Error(`Title ${num} is not in the library.`);
    const list = await this.sectionsOf(title.num);
    const k = list.findIndex((e) => norm(e[0]) === norm(number));
    if (k < 0) throw new Error(`Title ${title.num} has no section ${number}.`);
    const r = await fetch(`${this.base}/t${title.num}/${k}.txt`);
    if (!r.ok) throw new Error(`Section ${number} could not be read (HTTP ${r.status}).`);
    const [, heading, unsupported] = list[k];
    return { title, number: list[k][0], heading, unsupported, text: await r.text() };
  }
}
