/**
 * Typed text of a title file's sections, for e2e/timings.mjs: the largest section,
 * the 20th largest, the first N sections, and the whole title, one file each.
 *
 *   npx vite-node scripts/title-texts.ts FILE.xml OUTDIR [N]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { printSection } from "../src/core/print.js";
import { codeSections, parseXml } from "../src/core/xml.js";

const [file, dir, n = "1000"] = process.argv.slice(2).filter((a) => a !== "--");
mkdirSync(dir, { recursive: true });
const name = basename(file, ".xml");
const t0 = performance.now();
const sections = codeSections(parseXml(readFileSync(file, "utf8"))).map((s) => ({
  id: s.getAttribute("identifier") ?? "",
  text: printSection(s).text,
}));
console.log(`${name}: ${sections.length} sections printed in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
const bySize = [...sections].sort((a, b) => b.text.length - a.text.length);
const num = (id: string) => id.replace(/^.*\/s/, "");
const write = (label: string, text: string) => {
  const path = join(dir, `${label}.txt`);
  writeFileSync(path, text);
  console.log(`${path}: ${text.length} characters`);
};
write(`${name}, largest section (s${num(bySize[0].id)})`, bySize[0].text);
if (bySize[19]) write(`${name}, 20th largest section (s${num(bySize[19].id)})`, bySize[19].text);
write(`${name}, first ${Math.min(Number(n), sections.length)} sections`, sections.slice(0, Number(n)).map((s) => s.text).join("\n"));
write(`${name}, all ${sections.length} sections`, sections.map((s) => s.text).join("\n"));
