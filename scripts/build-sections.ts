/**
 * Prints every code section of OLRC title files (USLM 1 or USLM 2) to typed text
 * and writes them where the page's section picker reads them:
 *
 *   public/sections/index.json            [{ num, name, sections, schema, release }]
 *   public/sections/t{num}/index.json     [[number, heading, partial causes], …]
 *   public/sections/t{num}/{k}.txt        the typed text of the k-th section
 *
 *   npx vite-node scripts/build-sections.ts [--out DIR] [--release LABEL] [--append] FILE…
 *
 * Without --append the output directory is emptied first. With it, the titles
 * read are added to the index already there, replacing a title of the same
 * number, so a large release can be printed one title per process.
 *
 * In USLM 1 files OLRC breaks lines inside running text; those line breaks and
 * the indentation after them are read as one space before printing.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { printSection } from "../src/core/print.js";
import { parseXml } from "../src/core/xml.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : fallback;
};
const out = opt("--out", "public/sections");
const release = opt("--release", "");
const append = args.includes("--append");
args.splice(0, args.length, ...args.filter((a) => a !== "--append"));

interface TitleEntry {
  num: string;
  name: string;
  sections: number;
  schema: string;
  release: string;
}

const indexPath = join(out, "index.json");
if (!append) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const titles: TitleEntry[] = append && existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : [];

const titleKey = (n: string) => {
  const m = /^(\d+)([a-z]*)$/.exec(n);
  return m ? [Number(m[1]), m[2]] : [Infinity, n];
};

for (const file of args) {
  const doc = parseXml(readFileSync(file, "utf8"));
  const root = doc.documentElement;
  const ns = root.namespaceURI ?? "";
  const schema = ns.includes("xml.house.gov/schemas/uslm/1.0") ? "USLM 1" : "USLM 2";
  const elements = Array.from(doc.getElementsByTagName("*"));
  const titleEl = elements.find((e) => e.localName === "title" && e.hasAttribute("identifier"));
  const ident = root.getAttribute("identifier") ?? titleEl?.getAttribute("identifier") ?? "";
  const num = (/\/us\/usc\/t([0-9]+[a-zA-Z]?)/.exec(ident)?.[1] ?? basename(file).replace(/^usc0*|\.xml$/g, "")).toLowerCase();
  const heading = titleEl ? Array.from(titleEl.childNodes).find((c) => (c as Element).localName === "heading") : undefined;
  const name = (heading?.textContent ?? "").replace(/\s+/g, " ").trim();

  if (schema === "USLM 1") {
    // Line breaks inside running text are layout, not content.
    const walk = (n: Node) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /[\r\n]/.test((c as Text).data)) (c as Text).data = (c as Text).data.replace(/\s*[\r\n]+\s*/g, " ");
        else if (c.nodeType === 1) walk(c);
      }
    };
    walk(root);
  }

  const sections = elements.filter((e) => e.localName === "section" && e.hasAttribute("identifier"));
  const dir = join(out, `t${num}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const index: [string, string, string[]][] = [];
  sections.forEach((s, k) => {
    const p = printSection(s);
    const numEl = Array.from(s.childNodes).find((c) => (c as Element).localName === "num") as Element | undefined;
    const value = numEl?.getAttribute("value") ?? (numEl ? `${numEl.getAttribute("startValue")}–${numEl.getAttribute("endValue")}` : "");
    const head = Array.from(s.childNodes).find((c) => (c as Element).localName === "heading");
    index.push([value, (head?.textContent ?? "").replace(/\s+/g, " ").trim(), p.unsupported]);
    writeFileSync(join(dir, `${k}.txt`), p.text);
  });
  writeFileSync(join(dir, "index.json"), JSON.stringify(index));
  titles.splice(0, titles.length, ...titles.filter((t) => t.num !== num));
  // A title with no sections the printer reads (5a and 11a at 119-154) is left out of the list.
  if (sections.length) titles.push({ num, name, sections: sections.length, schema, release });
  console.log(`title ${num}: ${sections.length} sections (${schema})`);
}

titles.sort((a, b) => {
  const [x, y] = [titleKey(a.num), titleKey(b.num)];
  return x[0] === y[0] ? String(x[1]).localeCompare(String(y[1])) : (x[0] as number) - (y[0] as number);
});
writeFileSync(indexPath, JSON.stringify(titles));
