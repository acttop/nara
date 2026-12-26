// 보관함 저장소. 운영: Upstash Redis(KV_REST_API_*) 우선, 없으면 Vercel Blob(비공개).
// 로컬 개발·시험: INBOX_DIR 폴더(파일). 서버 전용.
// 2026-12-26: Blob 저장소들이 무료 한도 초과로 정지돼 Redis로 옮겼다.
import { del, get, list, put } from "@vercel/blob";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { sanitizeInboxItem, type InboxItem } from "./inbox.ts";

const PREFIX = "vidbox/inbox/";
const dir = () => process.env.INBOX_DIR;
const redisUrl = () => process.env.KV_REST_API_URL;
const redisToken = () => process.env.KV_REST_API_TOKEN;
const useRedis = () => !!(redisUrl() && redisToken());

// 앱이 열릴 때·화면으로 돌아올 때마다 보관함을 확인하면 저장소 조회가 쌓여
// 무료 한도를 넘긴다(2026-12-26 Blob 정지). 빈 결과는 10분간 기억해
// 그 사이 확인은 저장소를 부르지 않는다. 단축어로 새로 저장하면(putItem)
// 기억을 지우므로 다음 확인에서 바로 받아 간다.
const EMPTY_CACHE_MS = 10 * 60 * 1000;
let emptyUntil = 0;

export function inboxEnabled() {
  return !!(dir() || useRedis() || process.env.BLOB_READ_WRITE_TOKEN);
}

async function redis(commands: string[][]): Promise<unknown[]> {
  const r = await fetch(`${redisUrl()}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${redisToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const j = (await r.json()) as { result?: unknown; error?: string }[];
  return j.map((x) => {
    if (x.error) throw new Error(x.error);
    return x.result;
  });
}

export async function putItem(item: InboxItem) {
  const name = `${item.savedAt}-${Math.random().toString(36).slice(2, 8)}.json`;
  const d = dir();
  if (d) {
    await mkdir(d, { recursive: true });
    await writeFile(path.join(d, name), JSON.stringify(item));
    return;
  }
  if (useRedis()) {
    // 30일 지나면 자동 삭제(앱이 안 가져간 항목 정리)
    await redis([["SET", PREFIX + name, JSON.stringify(item), "EX", String(30 * 24 * 3600)]]);
  } else {
    await put(PREFIX + name, JSON.stringify(item), { access: "private", addRandomSuffix: false, contentType: "application/json" });
  }
  emptyUntil = 0;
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
    if (Date.now() < emptyUntil) return [];
    if (useRedis()) {
      const keys: string[] = [];
      let cursor = "0";
      do {
        const [next, batch] = (await redis([["SCAN", cursor, "MATCH", PREFIX + "*", "COUNT", "100"]]))[0] as [string, string[]];
        cursor = next;
        keys.push(...batch);
      } while (cursor !== "0" && keys.length < 100);
      if (keys.length) {
        const values = (await redis([["MGET", ...keys.slice(0, 100)]]))[0] as (string | null)[];
        values.forEach((v, i) => {
          if (!v) return;
          try {
            const it = sanitizeInboxItem(JSON.parse(v));
            if (it) out.push({ ...it, id: keys[i] });
          } catch {
            /* 깨진 항목은 건너뜀 */
          }
        });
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
    emptyUntil = out.length ? 0 : Date.now() + EMPTY_CACHE_MS;
  }
  return out.sort((a, b) => a.savedAt - b.savedAt);
}

/** 앱이 즐겨찾기로 옮긴 항목 지우기. 보관함 경로가 아닌 값은 무시. */
export async function removeItems(ids: string[]) {
  const ok = ids.filter((p) => p.startsWith(PREFIX) && /^[\w.-]+\.json$/.test(p.slice(PREFIX.length))).slice(0, 100);
  if (!ok.length) return 0;
  const d = dir();
  if (d) await Promise.all(ok.map((p) => rm(path.join(d, p.slice(PREFIX.length)), { force: true })));
  else {
    if (useRedis()) await redis([["DEL", ...ok]]);
    else await del(ok);
    // 방금 비웠으니 한동안 다시 조회하지 않는다. 새 저장이 오면 putItem이 지운다.
    emptyUntil = Date.now() + EMPTY_CACHE_MS;
  }
  return ok.length;
}
