import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { corpusReport } from "../src/core/corpus.js";
import { ROOT } from "./helpers.js";

describe("OLRC USLM 2 corpus round trip", () => {
  it("usc01.xml: every section passes the check; every printable section round-trips", () => {
    const r = corpusReport(join(ROOT, "fixtures/usc01.xml"), "1");
    expect(r.sections).toBe(39);
    expect(r.checkFailures).toEqual([]);
    expect(r.supportedButFailed).toEqual([]);
    expect(r.supported).toBeGreaterThanOrEqual(29);
  });

  // The two large samples are not committed; point USLM2_SAMPLES at a directory holding
  // OLRC's usc16.xml and usc49.xml (uscode-redesign keeps them under samples/uslm2/USLM2).
  const dir = process.env.USLM2_SAMPLES;
  for (const t of ["16", "49"]) {
    const path = dir ? join(dir, `usc${t}.xml`) : "";
    it.skipIf(!dir || !existsSync(path))(`usc${t}.xml round trip`, () => {
      const r = corpusReport(path, t);
      expect(r.checkFailures).toEqual([]);
      expect(r.supportedButFailed).toEqual([]);
    }, 300_000);
  }
});
