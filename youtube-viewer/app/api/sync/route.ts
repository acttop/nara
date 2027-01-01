import { NextRequest, NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { EMPTY_SYNC, mergeState, sanitize, type SyncState } from "@/lib/sync";

// 동기화 상태는 Upstash Redis 키 하나에 보관한다.
// 재생 중 5초마다 저장되는 진행률 때문에 Blob put()을 쓰면
// Advanced Operations 무료 한도(월 2,000건)를 금방 소진하므로 Redis로 옮겼다.
// (1인 사용 앱, 비밀번호 미들웨어로 보호됨)
const KEY = "mytube:state";
const PREV_KEY = "mytube:state:prev"; // 직전 상태 백업 (채널이 줄거나 이름이 바뀐 덮어쓰기 복구용)
// 기존 Blob 파일 경로 — Redis가 비어 있을 때 처음 한 번만 읽어 옮긴다.
const LEGACY_PATH = "mytube/state.json";

export const dynamic = "force-dynamic";

// Vercel Marketplace의 Upstash Redis 연결은 KV_REST_API_* 를,
// Upstash 직접 연결은 UPSTASH_REDIS_REST_* 를 넣어준다. 둘 다 지원한다.
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(command: (string | number)[]): Promise<unknown> {
  const res = await fetch(REDIS_URL!, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  const data = (await res.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function readLegacyBlob(): Promise<SyncState | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const r = await get(LEGACY_PATH, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return sanitize(JSON.parse(await new Response(r.stream).text()));
  } catch (e) {
    if ((e as Error)?.name === "BlobNotFoundError") return null;
    throw e;
  }
}

async function readStored(): Promise<{ state: SyncState; raw: string | null; fromLegacy: boolean }> {
  const raw = await redis(["GET", KEY]);
  if (typeof raw === "string" && raw) {
    return { state: sanitize(JSON.parse(raw)), raw, fromLegacy: false };
  }
  // Redis가 아직 비어 있으면 기존 Blob 상태를 옮겨 온다 (최초 1회).
  const legacy = await readLegacyBlob();
  if (legacy) return { state: legacy, raw: null, fromLegacy: true };
  return { state: EMPTY_SYNC, raw: null, fromLegacy: false };
}

/**
 * 읽은 값 그대로일 때만 교체(CAS). 두 기기가 동시에 동기화하면
 * 나중에 쓴 쪽이 먼저 쓴 쪽의 채널 추가·이름 변경을 통째로 덮는 경합을 막는다.
 * 채널 목록이 달라지는 교체면 직전 상태를 PREV_KEY에 백업한다.
 */
async function casSet(oldRaw: string | null, body: string, prevBody: string | null): Promise<boolean> {
  const script = `
local cur = redis.call('GET', KEYS[1])
if ARGV[1] == '' then
  if cur then return 0 end
elseif cur ~= ARGV[1] then
  return 0
end
if ARGV[3] ~= '' then redis.call('SET', KEYS[2], ARGV[3]) end
redis.call('SET', KEYS[1], ARGV[2])
return 1`;
  const r = await redis(["EVAL", script, 2, KEY, PREV_KEY, oldRaw ?? "", body, prevBody ?? ""]);
  return r === 1;
}

/** POST /api/sync  body: 이 기기의 상태 → 서버 상태와 병합해 저장하고 병합 결과를 돌려줌 */
export async function POST(req: NextRequest) {
  if (!REDIS_URL || !REDIS_TOKEN) {
    return NextResponse.json({ disabled: true, error: "동기화 저장소가 연결되지 않았습니다." }, { status: 503 });
  }
  let client: SyncState;
  try {
    client = sanitize(await req.json());
  } catch {
    return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });
  }
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { state: stored, raw, fromLegacy } = await readStored();
      const merged = mergeState(stored, client);
      const body = JSON.stringify(merged);
      if (!fromLegacy && body === JSON.stringify(stored)) {
        return NextResponse.json({ state: merged, saved: false, at: Date.now() });
      }
      const favChanged = JSON.stringify(stored.favorites) !== JSON.stringify(merged.favorites);
      const ok = await casSet(raw, body, favChanged && raw ? raw : null);
      if (ok) return NextResponse.json({ state: merged, saved: true, at: Date.now() });
      // 경합: 다른 기기가 먼저 썼다. 다시 읽어 병합부터 재시도한다.
    }
    return NextResponse.json({ error: "동기화 경합으로 저장하지 못했습니다. 다시 시도해 주세요." }, { status: 409 });
  } catch (e) {
    console.error("sync failed", e);
    return NextResponse.json({ error: "동기화 서버에 연결하지 못했습니다." }, { status: 502 });
  }
}
