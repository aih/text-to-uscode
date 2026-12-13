/**
 * The US Code profile of USLM 2: what OLRC's USLM 2 titles use inside code
 * sections. For each element (xhtml table elements as `xhtml:…`), the parents it
 * appears under, its attributes and its class values, with counts; the `@status`
 * values; how a `num`'s text relates to its `@value`; and whether each
 * `@identifier` has the US Code form.
 *
 *   npm run profile -- FILE.xml … [--out docs/verification/profile.json] [--rules src/core/profile-rules.json]
 *
 * --rules writes the part the editor checks against: each element's parents and
 * the `@status` values.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { codeSections, parseXml } from "../src/core/xml.js";

const XHTML = "http://www.w3.org/1999/xhtml";
const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (k: string) => {
  const i = args.indexOf(k);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const out = opt("--out");
const rulesOut = opt("--rules");
const files = args;

type Counts = Record<string, number>;
const bump = (c: Counts, k: string) => (c[k] = (c[k] ?? 0) + 1);
const sorted = (c: Counts) => Object.fromEntries(Object.entries(c).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const elements: Record<string, { count: number; parents: Counts; attributes: Counts; classes: Counts }> = {};
const status: Counts = {};
const num = { withValue: 0, matching: 0, differing: [] as { identifier: string; text: string; value: string }[], withoutValue: 0 };
const identifiers = { total: 0, usCodeForm: 0, other: [] as string[] };
let sectionCount = 0;
const IDENT = /^\/us\/usc\/t[0-9]+[a-z]?(\/[a-zA-Z0-9.–-]+)+$/;
const nameOf = (e: Element) => (e.namespaceURI === XHTML ? `xhtml:${e.localName}` : e.localName);
// `(a)`, `§ 12.`, `“(3)`, `Sec. 2.`, `CHAPTER 1—` → the designator.
const bare = (s: string) => s.replace(/^[\s“"‘(\[]*(§+|Sec\.|SECTION|CHAPTER|SUBCHAPTER|PART|SUBPART|TITLE|DIVISION|SUBTITLE)?\s*/i, "").replace(/[\s)\].—–:-]*$/, "");

for (const f of files) {
  const doc = parseXml(readFileSync(f, "utf8"));
  for (const s of codeSections(doc)) {
    sectionCount++;
    const walk = (e: Element, parent: string) => {
      const n = nameOf(e);
      const row = (elements[n] ??= { count: 0, parents: {}, attributes: {}, classes: {} });
      row.count++;
      bump(row.parents, parent);
      for (const a of Array.from(e.attributes)) {
        if (a.name.startsWith("xmlns")) continue;
        bump(row.attributes, a.name);
        if (a.name === "class") for (const c of a.value.split(/\s+/).filter(Boolean)) bump(row.classes, c);
        if (a.name === "status") bump(status, a.value);
        if (a.name === "identifier") {
          identifiers.total++;
          if (IDENT.test(a.value)) identifiers.usCodeForm++;
          else if (identifiers.other.length < 20) identifiers.other.push(a.value);
        }
      }
      if (e.localName === "num") {
        const v = e.getAttribute("value");
        if (v === null) num.withoutValue++;
        else {
          num.withValue++;
          if (bare(e.textContent ?? "") === v) num.matching++;
          else if (num.differing.length < 25)
            num.differing.push({ identifier: (e.parentNode as Element).getAttribute("identifier") ?? "", text: e.textContent ?? "", value: v });
        }
      }
      for (let c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) walk(c as Element, n);
    };
    walk(s, "(top)");
  }
}

const profile = {
  files: files.map((f) => basename(f)),
  sections: sectionCount,
  elementNames: Object.keys(elements).length,
  status: sorted(status),
  num,
  identifiers,
  elements: Object.fromEntries(
    Object.keys(elements)
      .sort()
      .map((k) => [k, { count: elements[k].count, parents: sorted(elements[k].parents), attributes: sorted(elements[k].attributes), classes: sorted(elements[k].classes) }]),
  ),
};
if (out) writeFileSync(out, JSON.stringify(profile, null, 2) + "\n");
if (rulesOut) {
  const rules = {
    source: profile.files,
    status: Object.keys(profile.status),
    parents: Object.fromEntries(Object.entries(profile.elements).map(([k, v]) => [k, Object.keys(v.parents)])),
  };
  writeFileSync(rulesOut, JSON.stringify(rules, null, 1) + "\n");
}
console.log(
  `${sectionCount} sections, ${profile.elementNames} element names, status ${Object.keys(status).join(" ")}; num/@value ${num.matching} of ${num.withValue} match; identifiers ${identifiers.usCodeForm} of ${identifiers.total} in US Code form`,
);
