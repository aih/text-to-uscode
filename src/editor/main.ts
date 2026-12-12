/**
 * The standalone page (index.html): the editor mounted full window, with the
 * section library, the open section in the address, the build's commit in the
 * footer and the new-build notice.
 */

import { mountEditor } from "./editor.js";
import { restore, watchForUpdates } from "./update.js";
import "./app.css";

const held = restore();
const editor = mountEditor(document.getElementById("app")!, {
  library: `${import.meta.env.BASE_URL.replace(/\/$/, "")}/sections`,
  hash: !held,
  ...(held ? { text: held.text, title: held.title } : {}),
});
if (held) editor.setText(held.text, { title: held.title, status: "Reloaded with your text" });

watchForUpdates(__COMMIT__, document.getElementById("update")!, () => ({ text: editor.getText(), title: editor.getTitle() }));

// The build's commit, in the footer.
if (__COMMIT__) {
  const a = document.getElementById("build-commit") as HTMLAnchorElement;
  a.textContent = __COMMIT__.slice(0, 7);
  a.href = `https://github.com/aih/text-to-uscode/commit/${__COMMIT__}`;
  a.title = __COMMIT__;
}

// For the browser tests.
Object.assign(window, { __editor: editor.debug, __uslmEditor: editor });
