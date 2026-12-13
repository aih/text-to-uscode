/**
 * Certificates for every code section of USLM title files, for the second checker
 * (`checker/certcheck.py`). Each section is printed to typed text and parsed back;
 * one JSON line per section holds the typed text, the XML, the certificate and the
 * source section's XML.
 *
 *   npx vite-node scripts/certificates.ts -- OUTDIR FILE.xml|DIR … [--no-source]
 *
 * With OUTDIR `-` the lines go to standard output, each with its file's name, for
 * `python3 checker/certcheck.py -`; --no-source leaves out the source section.
 *
 * USLM 1 files are read as scripts/title-texts.ts reads them: a line break inside
 * running text is one space.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { parseXml, serialize } from "../src/core/xml.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const withSource = !args.includes("--no-source");
const [dir, ...inputs] = args.filter((a) => a !== "--no-source");
const toStdout = dir === "-";
if (!toStdout) mkdirSync(dir, { recursive: true });
const files = inputs.flatMap((p) =>
  statSync(p).isDirectory()
    ? readdirSync(p).filter((f) => /^usc\d+a?\.xml$/i.test(f)).sort().map((f) => join(p, f))
    : [p],
);
for (const file of files) {
  const t0 = performance.now();
  const doc = parseXml(readFileSync(file, "utf8"));
  const root = doc.documentElement;
  const uslm1 = (root.namespaceURI ?? "").includes("xml.house.gov/schemas/uslm/1.0");
  if (uslm1) {
    const walk = (n: Node) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /[\r\n]/.test((c as Text).data)) (c as Text).data = (c as Text).data.replace(/\s*[\r\n]+\s*/g, " ");
        else if (c.nodeType === 1) walk(c);
      }
    };
    walk(root);
  }
  const name = basename(file, ".xml").toLowerCase();
  const title = name.replace(/^usc0*/, "") || "0";
  const lines: string[] = [];
  const file_ = `${name}${uslm1 ? "-uslm1" : ""}`;
  for (const s of Array.from(doc.getElementsByTagName("*"))) {
    if (s.localName !== "section" || !s.hasAttribute("identifier")) continue;
    const printed = printSection(s);
    const c = compile(printed.text, { title });
    lines.push(
      JSON.stringify({
        file: file_,
        id: s.getAttribute("identifier"),
        input: printed.text,
        xml: c.xml,
        spans: c.certificate.spans,
        tokens: c.certificate.tokens.map((t) => t.span),
        unsupported: printed.unsupported,
        checkOk: c.check.ok,
        source: withSource ? serialize(s) : undefined,
      }),
    );
  }
  // One line at a time, waiting when the pipe is full: a whole title in one write fails with ENOBUFS.
  if (toStdout) {
    for (const l of lines) if (!process.stdout.write(l + "\n")) await new Promise((ok) => process.stdout.once("drain", ok));
  } else writeFileSync(join(dir, `${file_}.jsonl`), lines.join("\n") + "\n");
  console.error(`${name}: ${lines.length} certificates in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
