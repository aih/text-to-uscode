/**
 * A host page that embeds the editor: it owns sign-in and storage, loads a draft
 * into the editor, and saves what the editor gives back. In a real app the
 * import is `from "uslm-editor"` and the stylesheet `uslm-editor/style.css`.
 */
import { mountEditor, type SavedDocument } from "../src/index.js";

// Stand-ins for the host's back end. A real host sends its session token.
const backend = {
  async load(id: string): Promise<{ xml: string }> {
    log(`GET /api/drafts/${id}`);
    return {
      xml: `<section xmlns="http://schemas.gpo.gov/xml/uslm" identifier="/us/usc/t42/s1983"><num value="1983">§ 1983. </num><heading>Civil action for deprivation of rights</heading><content>Every person who, under color of any statute, ordinance, regulation, custom, or usage, of any State or Territory or the District of Columbia, subjects, or causes to be subjected, any citizen of the United States or other person within the jurisdiction thereof to the deprivation of any rights, privileges, or immunities secured by the Constitution and laws, shall be liable to the party injured in an action at law, suit in equity, or other proper proceeding for redress.</content><sourceCredit>(R.S. § 1979; Pub. L. 96–170, § 1, Dec. 29, 1979, 93 Stat. 1284.)</sourceCredit></section>`,
    };
  },
  async save(id: string, doc: SavedDocument): Promise<void> {
    log(`PUT /api/drafts/${id} (${doc.document.length} bytes of USLM, text check ${doc.ok ? "passed" : "failed"}, ${doc.problems.length} problems)`);
  },
};

const log = (line: string) => {
  const el = document.getElementById("log")!;
  el.textContent += `${new Date().toISOString().slice(11, 19)} ${line}\n`;
  el.scrollTop = el.scrollHeight;
};
const status = document.getElementById("status")!;

const editor = mountEditor(document.getElementById("editor")!, {
  heading: "",
  openBox: false,
  sample: false,
  panes: { problems: true },
  onSave: (doc) => void backend.save("draft-1", doc).then(() => (status.textContent = "Saved")),
  onChecked: (r) => (status.textContent = r.ok ? `${r.problems.length} problems` : `Text check failed: ${r.failure}`),
});
editor.on("change", () => (status.textContent = "Unsaved changes"));

document.getElementById("load")!.onclick = async () => {
  const { xml } = await backend.load("draft-1");
  const { unsupported } = editor.loadXml(xml, { status: "Loaded draft-1" });
  log(`loaded draft-1${unsupported.length ? `; not expressible as typed text: ${unsupported.join(", ")}` : ""}`);
};
document.getElementById("save")!.onclick = async () => {
  const r = editor.check();
  await backend.save("draft-1", { ...r, title: editor.getTitle(), document: editor.getDocument() });
  status.textContent = "Saved";
};
(document.getElementById("readonly") as HTMLInputElement).onchange = (e) => editor.setReadOnly((e.target as HTMLInputElement).checked);

Object.assign(window, { __host: { editor } });
