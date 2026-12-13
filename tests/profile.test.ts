import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draftingChecks } from "../src/core/drafting.js";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { parse } from "../src/core/parse.js";
import { profileFindings } from "../src/core/profile.js";
import rules from "../src/core/profile-rules.json";
import { el } from "../src/core/tree.js";
import { codeSections, parseXml } from "../src/core/xml.js";

const profile = (lines: string[]) => draftingChecks(parse(lines.join("\n"), { title: "1" })).filter((d) => d.code === "profile");

describe("US Code profile", () => {
  it("is measured from OLRC's three USLM 2 samples", () => {
    expect(rules.source).toEqual(["usc01.xml", "usc16.xml", "usc49.xml"]);
    expect(rules.status).toEqual(["omitted", "renumbered", "repealed", "transferred"]);
    expect(rules.parents.section).toEqual(["(top)", "quotedContent", "subtitle", "title"]);
  });

  it("finds nothing in an ordinary section", () => {
    expect(profile(["§ 7. Definitions", "(a) In general.—The term—", "(1) one; and", "(2) two."])).toEqual([]);
  });

  it("notes an item placed directly in a section", () => {
    const ds = profile(["§ 7. Definitions", "{item}(aa) Text."]);
    expect(ds.map((d) => d.message)).toEqual(["OLRC's US Code puts no item directly in a section"]);
    expect(ds[0].severity).toBe("info");
  });

  it("notes a status value OLRC does not use", () => {
    const s = el("section", { identifier: "/us/usc/t1/s1", status: "suspended" }, []);
    expect(profileFindings([s]).map((f) => f.kind)).toEqual(["status"]);
  });
});

describe("the editor's output on OLRC's sections", () => {
  const dir = process.env.USLM2_SAMPLES;
  const files = ["fixtures/usc01.xml", ...(dir ? [`${dir}/usc16.xml`, `${dir}/usc49.xml`] : [])];
  for (const f of files) {
    it(`keeps every printable section of ${f.split("/").pop()} in the profile`, () => {
      const doc = parseXml(readFileSync(f, "utf8"));
      const bad: string[] = [];
      for (const s of codeSections(doc)) {
        const p = printSection(s);
        if (p.unsupported.length) continue;
        const fs = profileFindings(compile(p.text, { title: "1" }).parse.sections);
        if (fs.length) bad.push(`${s.getAttribute("identifier")}: ${fs[0].message}`);
      }
      expect(bad).toEqual([]);
    }, 120_000);
  }
});
