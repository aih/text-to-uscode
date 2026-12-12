/**
 * Notes after a section's source credit, as OLRC sets them in USLM:
 *
 *   <notes type="uscNote">
 *     <note topic="editorialNote" role="crossHeading"><heading>Editorial Notes</heading></note>
 *     <note topic="amendments"><heading>Amendments</heading><p>2019—…</p></note>
 *   </notes>
 *
 * In typed text a note begins with a line `## Heading` (a cross heading such as
 * "Editorial Notes") or `### Heading` (a note), and each line after it is a
 * paragraph of the note. The note's `@topic` follows from its heading
 * (`topicFor`); `### {topic} Heading` names a different one, and `### {topic}`
 * alone is a note with no heading.
 */

/** Topics OLRC gives the cross headings, by heading text. */
const CROSS: Record<string, string> = {
  "Editorial Notes": "editorialNote",
  "Statutory Notes and Related Subsidiaries": "statutoryNotes",
  "Executive Documents": "execDoc",
};

/** Topics of notes, by heading; tried in order. */
const NOTE: [RegExp, string][] = [
  [/^Amendments?$/, "amendments"],
  [/^References in Text$/, "referencesInText"],
  [/^Codification$/, "codification"],
  [/^Historical and Revision Notes?$/, "historicalAndRevision"],
  [/^Prior Provisions?$/, "priorProvisions"],
  [/^Effective Date of .*Amendments?$/, "effectiveDateOfAmendment"],
  [/^Effective Dates?$/, "effectiveDate"],
  [/^Short Title of .*Amendments?$/, "shortTitleOfAmendment"],
  [/^Short Titles?$/, "shortTitle"],
  [/^Transfer of Functions$/, "transferOfFunctions"],
  [/^Change of Name$/, "changeOfName"],
  [/^Definitions?$/, "definitions"],
  [/^Savings Provisions?$/, "savings"],
  [/^Separability$/, "separability"],
  [/^Repeals?$/, "repeals"],
  [/^Termination Date$/, "terminationDate"],
  [/^Executive Order No\./, "executiveOrder"],
];

/** The topic a note's heading implies. */
export function topicFor(heading: string, cross: boolean): string {
  if (cross) return CROSS[heading] ?? "miscellaneous";
  for (const [re, topic] of NOTE) if (re.test(heading)) return topic;
  return "miscellaneous";
}

/** `## `, `### `, an optional `{topic}`, then the heading. */
export const NOTE_LINE_RE = /^(#{2,3})( |$)(?:\{([A-Za-z]+)\}( |$))?/;

/**
 * Every `@topic` OLRC gives a note, in USLM 1 and USLM 2. USLM 1 files write a
 * cross heading's topic as `editorialNotes` as well as `editorialNote`.
 * `npm run topics -- FILE…` lists the topics of OLRC's files and fails on one
 * missing here; CI runs it over every title of the current release point.
 */
export const TOPICS = new Set([
  "amendments", "appropriations", "changeOfName", "constitutionality", "courtRules", "codification", "crossReferences", "definitions", "delegationOfFunctions", "derivation",
  "dispositionOfSections", "editorialNote", "editorialNotes", "effectiveDate", "effectiveDateOfAmendment", "enacting", "execDoc",
  "executiveMemo", "executiveOrder", "executiveProclamation", "historical", "historicalAndRevision", "miscellaneous", "priorProvisions",
  "prospectiveAmendment", "referencesInText", "removalDescription", "reorganizationPlan", "repeals", "retroactiveDate", "savings",
  "separability", "shortTitle", "shortTitleOfAmendment", "similarProvisions", "statutoryNotes", "terminationDate",
  "transferOfFunctions", "transferOfFunctionsDate",
]);
