import { describe, expect, it } from "vitest";
import { readCitation } from "../src/editor/library.js";

describe("readCitation", () => {
  it.each([
    ["45f", [null, "45f"]],
    ["§ 45f", [null, "45f"]],
    ["45f — Violations of park regulations", [null, "45f"]],
    ["16 U.S.C. 45f", ["16", "45f"]],
    ["16 USC § 45f", ["16", "45f"]],
    ["42 U.S.C. § 1983", ["42", "1983"]],
    ["5a U.S.C. 3", ["5a", "3"]],
    ["16/45f", ["16", "45f"]],
    ["42/1983", ["42", "1983"]],
    ["42 / 1983", ["42", "1983"]],
    ["5a/3", ["5a", "3"]],
    ["16 U.S.C. 45a–1", ["16", "45a–1"]],
    ["16 U.S.C. 45a-1", ["16", "45a-1"]],
  ])("%s", (input, expected) => {
    expect(readCitation(input)).toEqual(expected);
  });

  it("refuses text that names no section", () => {
    expect(readCitation("national parks")).toBeNull();
  });
});
