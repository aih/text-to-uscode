/**
 * The US Code profile rules: an element may sit only under a parent OLRC's USLM 2
 * titles put it under, and `@status` takes only the values they use. The rules are
 * `profile-rules.json`, written by `npm run profile` from OLRC's USLM 2 samples.
 */
import rules from "./profile-rules.json";
import type { XElement, XNode } from "./tree.js";

const PARENTS: Record<string, readonly string[]> = rules.parents;
const STATUS = new Set(rules.status);

export interface ProfileFinding {
  kind: "parent" | "status";
  element: XElement;
  parent: string;
  message: string;
}

export function profileFindings(sections: readonly XElement[]): ProfileFinding[] {
  const out: ProfileFinding[] = [];
  const walk = (e: XElement, parent: string) => {
    const allowed = PARENTS[e.name];
    if (!allowed)
      out.push({ kind: "parent", element: e, parent, message: `OLRC's US Code uses no ${e.name} element` });
    else if (!allowed.includes(parent))
      out.push({ kind: "parent", element: e, parent, message: `OLRC's US Code puts no ${e.name} directly in a ${parent}` });
    const st = e.attrs.status;
    if (st !== undefined && !STATUS.has(st))
      out.push({ kind: "status", element: e, parent, message: `status "${st}" is not one OLRC's US Code uses (${[...STATUS].join(", ")})` });
    for (const c of e.children as XNode[]) if (c.kind === "element") walk(c, e.name);
  };
  for (const s of sections) walk(s, "(top)");
  return out;
}
