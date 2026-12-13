/**
 * Lists GovInfo's USLM bill files (bulk data, `BILLS/uslm`) and downloads them.
 *
 *   npx vite-node scripts/fetch-bills.ts -- [--congress 117,118,119] [--out data/bills] [--max-bytes 2000000] [--list-only]
 *
 * Writes `{out}/listing.json`: every file GovInfo lists, with its Congress, session,
 * measure type, stage and size, and the counts by Congress, type and stage. Files up to
 * `--max-bytes` are downloaded into `{out}/{congress}/`, one request a second, and a file
 * already on disk is kept.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const congresses = opt("--congress", "117,118,119").split(",");
const out = opt("--out", "data/bills");
const maxBytes = Number(opt("--max-bytes", "2000000"));
const listOnly = args.includes("--list-only");
const BASE = "https://www.govinfo.gov/bulkdata/json/BILLS/uslm";

interface Entry {
  name: string;
  link: string;
  folder: boolean;
  size?: number;
  fileSize?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function list(url: string): Promise<Entry[]> {
  for (let k = 0; k < 4; k++) {
    const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "uslm-editor-corpus/1" } });
    if (r.ok) return ((await r.json()) as { files: Entry[] }).files;
    await sleep(2000 * (k + 1));
  }
  return [];
}

const files: { congress: string; session: string; type: string; stage: string; name: string; bytes: number; link: string }[] = [];
for (const congress of congresses) {
  for (const session of await list(`${BASE}/${congress}`)) {
    if (!session.folder) continue;
    for (const type of await list(session.link)) {
      if (!type.folder) continue;
      for (const f of await list(type.link)) {
        if (f.folder || !/\.xml$/.test(f.name)) continue;
        const stage = /^BILLS-\d+[a-z]+\d+([a-z]+)\.xml$/.exec(f.name)?.[1] ?? "";
        files.push({ congress, session: session.name, type: type.name, stage, name: f.name, bytes: Number(f.size ?? f.fileSize ?? 0), link: f.link });
      }
    }
  }
}

const count = (key: (f: (typeof files)[number]) => string) => files.reduce<Record<string, number>>((m, f) => ((m[key(f)] = (m[key(f)] ?? 0) + 1), m), {});
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, "listing.json"),
  JSON.stringify({ fetched: new Date().toISOString(), source: BASE, files: files.length, byCongress: count((f) => f.congress), byType: count((f) => f.type), byStage: count((f) => f.stage), list: files }, null, 2) + "\n",
);
console.log(`${files.length} files listed`, count((f) => f.congress), count((f) => f.stage));

if (!listOnly) {
  let got = 0;
  for (const f of files) {
    if (f.bytes > maxBytes) continue;
    const dir = join(out, f.congress);
    const path = join(dir, f.name);
    if (existsSync(path)) continue;
    mkdirSync(dir, { recursive: true });
    const url = f.link.replace("/bulkdata/json/", "/bulkdata/");
    const r = await fetch(url, { headers: { "User-Agent": "uslm-editor-corpus/1" } });
    if (r.ok) {
      writeFileSync(path, new Uint8Array(await r.arrayBuffer()));
      got++;
    } else console.warn(`${f.name}: HTTP ${r.status}`);
    await sleep(1000);
  }
  console.log(`${got} files downloaded into ${out}`);
}
