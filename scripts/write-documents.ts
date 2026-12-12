/** Writes the documents scripts/validate-native.sh validates into the directory given. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { serializeDocument } from "../src/core/serialize.js";
import { codeSections, parseXml } from "../src/core/xml.js";

const dir = process.argv.slice(2).filter((a) => a !== "--")[0];
const sections = codeSections(parseXml(readFileSync("fixtures/usc01.xml", "utf8")))
  .map((s) => printSection(s))
  .filter((p) => p.unsupported.length === 0)
  .flatMap((p) => compile(p.text, { title: "1" }).parse.sections);
writeFileSync(join(dir, "usc01-rebuilt.xml"), serializeDocument(sections, "1"));
