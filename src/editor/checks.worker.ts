/**
 * The checks, off the main thread: for each version of the typed text, the XML,
 * the text check of that XML against the text, and the problems panel's list.
 * The page parses on its own thread only what the WYSIWYG view needs.
 */

import { type AmendmentTarget, setAmendmentTarget } from "../core/amendment.js";
import { draftingChecks } from "../core/drafting.js";
import { setLaw } from "../core/execute.js";
import { IncrementalParser } from "../core/incremental.js";
import { compile } from "../core/index.js";
import { problemsOf } from "../core/problems.js";
import type { CheckedVersion } from "./checked.js";

const parser = new IncrementalParser();

self.onmessage = (e: MessageEvent<{ version: number; text: string; title: string } | { target: AmendmentTarget } | { law: Record<string, string | null> }>) => {
  // The sections of the Code a bill's instructions are carried out against; it does not answer.
  if ("law" in e.data) {
    setLaw(e.data.law);
    return;
  }
  // What amendments are checked against; it does not answer.
  if ("target" in e.data) {
    setAmendmentTarget(e.data.target);
    return;
  }
  const { version, text, title } = e.data;
  const t0 = performance.now();
  const c = compile(text, { title }, parser);
  const problems = problemsOf(c.parse, draftingChecks);
  const out: CheckedVersion = { version, xml: c.xml, check: c.check, tokens: c.parse.tokens.length, problems, ms: performance.now() - t0 };
  self.postMessage(out);
};
