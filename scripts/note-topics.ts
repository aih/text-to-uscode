/**
 * Lists the `@topic` of every note in OLRC title files (USLM 1 or USLM 2) and
 * fails when one is not in TOPICS (src/core/notes.ts), the list the drafting
 * check `note-topic` reads. A file may be XML or a zip of XML files.
 *
 *   npx vite-node scripts/note-topics.ts [--out FILE.json] FILE|DIR…
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOPICS } from "../src/core/notes.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const o = args.indexOf("--out");
const out = o >= 0 ? args.splice(o, 2)[1] : "";

const files = (p: string): string[] =>
  statSync(p).isDirectory() ? readdirSync(p).sort().flatMap((f) => files(join(p, f))) : /\.(xml|zip)$/i.test(p) ? [p] : [];
const texts = (f: string): [string, string][] =>
  f.endsWith(".zip")
    ? execFileSync("unzip", ["-Z1", f]).toString().split("\n").filter((n) => n.endsWith(".xml")).map((n) => [`${f}:${n}`, execFileSync("unzip", ["-p", f, n], { maxBuffer: 1 << 30 }).toString()])
    : [[f, readFileSync(f, "utf8")]];

const counts = new Map<string, Map<string, number>>();
let read = 0;
for (const f of args.flatMap(files)) {
  for (const [name, xml] of texts(f)) {
    read++;
    // A note's topic: <note … topic="x"> in either schema.
    for (const m of xml.matchAll(/<note\b[^>]*?\btopic="([^"]*)"/g)) {
      const byFile = counts.get(m[1]) ?? new Map<string, number>();
      byFile.set(name, (byFile.get(name) ?? 0) + 1);
      counts.set(m[1], byFile);
    }
  }
}
const rows = [...counts].map(([topic, byFile]) => ({ topic, notes: [...byFile.values()].reduce((a, b) => a + b, 0), files: byFile.size, known: TOPICS.has(topic), first: [...byFile.keys()][0] }));
rows.sort((a, b) => b.notes - a.notes);
for (const r of rows) console.log(`${r.known ? "    " : "NEW "}${r.topic.padEnd(28)} ${String(r.notes).padStart(8)} notes in ${r.files} files`);
const missing = rows.filter((r) => !r.known);
// One annotation names them all: GitHub keeps at most ten per step.
if (missing.length) console.log(`::error::${missing.length} note topics in OLRC's files are not in TOPICS: ${missing.map((r) => r.topic).join(", ")}`);
for (const r of missing) console.log(`Note topic "${r.topic}" is in ${r.notes} notes of OLRC's files (first in ${r.first}) and not in TOPICS in src/core/notes.ts`);
console.log(`${read} files, ${rows.length} topics, ${missing.length} not in TOPICS`);
if (out) writeFileSync(out, JSON.stringify({ files: read, topics: rows.map(({ first, ...r }) => r) }, null, 2) + "\n");
process.exit(missing.length ? 1 : 0);
