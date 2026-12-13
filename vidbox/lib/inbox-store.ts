// 보관함 저장소. 운영: Vercel Blob(비공개). 로컬 개발·시험: INBOX_DIR 폴더(파일). 서버 전용.
import { del, get, list, put } from "@vercel/blob";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { sanitizeInboxItem, type InboxItem } from "./inbox.ts";

const PREFIX = "vidbox/inbox/";
const dir = () => process.env.INBOX_DIR;

export function inboxEnabled() {
  return !!(dir() || process.env.BLOB_READ_WRITE_TOKEN);
}

export async function putItem(item: InboxItem) {
  const name = `${item.savedAt}-${Math.random().toString(36).slice(2, 8)}.json`;
  const d = dir();
  if (d) {
    await mkdir(d, { recursive: true });
    await writeFile(path.join(d, name), JSON.stringify(item));
    return;
  }
  await put(PREFIX + name, JSON.stringify(item), { access: "private", addRandomSuffix: false, contentType: "application/json" });
}

export async function listItems(): Promise<(InboxItem & { id: string })[]> {
  const out: (InboxItem & { id: string })[] = [];
  const d = dir();
  if (d) {
    const files = await readdir(d).catch(() => [] as string[]);
    for (const f of files.filter((x) => x.endsWith(".json"))) {
      const it = sanitizeInboxItem(JSON.parse(await readFile(path.join(d, f), "utf8").catch(() => "null")));
      if (it) out.push({ ...it, id: PREFIX + f });
    }
  } else {
    const { blobs } = await list({ prefix: PREFIX, limit: 100 });
    for (const b of blobs) {
      try {
        const r = await get(b.pathname, { access: "private", useCache: false });
        if (!r || r.statusCode !== 200 || !r.stream) continue;
        const it = sanitizeInboxItem(JSON.parse(await new Response(r.stream).text()));
        if (it) out.push({ ...it, id: b.pathname });
      } catch {
        /* 깨진 파일은 건너뜀 */
      }
    }
  }
  return out.sort((a, b) => a.savedAt - b.savedAt);
}

/** 앱이 즐겨찾기로 옮긴 항목 지우기. 보관함 경로가 아닌 값은 무시. */
export async function removeItems(ids: string[]) {
  const ok = ids.filter((p) => p.startsWith(PREFIX) && /^[\w.-]+\.json$/.test(p.slice(PREFIX.length))).slice(0, 100);
  if (!ok.length) return 0;
  const d = dir();
  if (d) await Promise.all(ok.map((p) => rm(path.join(d, p.slice(PREFIX.length)), { force: true })));
  else await del(ok);
  return ok.length;
}
