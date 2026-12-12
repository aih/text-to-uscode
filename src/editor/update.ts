/**
 * New builds. Each build writes `version.json` beside `index.html` with its
 * commit. The page reads it with the HTTP cache bypassed when it loads, every
 * five minutes, and when the tab comes back into view; a commit other than the
 * page's own shows a notice with a Reload button.
 *
 * Reloading keeps the work: the typed text and the title number are held in
 * `sessionStorage` across the reload and put back by `restore()`.
 */

const KEY = "uslm-editor:reload";
const EVERY = 5 * 60 * 1000;

export interface Held {
  text: string;
  title: string;
}

/** The text held across the last reload, removed from storage; null when there is none. */
export function restore(): Held | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as Held;
    return typeof v.text === "string" && typeof v.title === "string" ? v : null;
  } catch {
    return null;
  }
}

/** The commit `version.json` names, or null when it cannot be read. */
export async function deployedCommit(url = "version.json"): Promise<string | null> {
  try {
    const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return null;
    const v = (await r.json()) as { commit?: unknown };
    return typeof v.commit === "string" && v.commit ? v.commit : null;
  } catch {
    return null;
  }
}

/** Watch for a build other than `own`; `hold` gives the work to keep across the reload. */
export function watchForUpdates(own: string, notice: HTMLElement, hold: () => Held): void {
  if (!own) return;
  const button = notice.querySelector("button")!;
  const label = notice.querySelector<HTMLElement>("[data-commit]");
  button.addEventListener("click", () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(hold()));
    } catch {
      // Storage full or disabled: reload without the text.
    }
    location.reload();
  });
  let busy = false;
  const look = async () => {
    if (busy || !notice.hidden) return;
    busy = true;
    const commit = await deployedCommit();
    busy = false;
    if (commit && commit !== own) {
      if (label) label.textContent = commit.slice(0, 7);
      notice.hidden = false;
    }
  };
  look();
  setInterval(look, EVERY);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") look();
  });
}
