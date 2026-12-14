import { NextRequest, NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { EMPTY_SYNC, mergeState, sanitize, type SyncState } from "@/lib/sync";

// 동기화 상태는 Upstash Redis 키 하나에 보관한다.
// 재생 중 5초마다 저장되는 진행률 때문에 Blob put()을 쓰면
// Advanced Operations 무료 한도(월 2,000건)를 금방 소진하므로 Redis로 옮겼다.
// (1인 사용 앱, 비밀번호 미들웨어로 보호됨)
const KEY = "mytube:state";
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

async function readStored(): Promise<{ state: SyncState; fromLegacy: boolean }> {
  const raw = await redis(["GET", KEY]);
  if (typeof raw === "string" && raw) {
    return { state: sanitize(JSON.parse(raw)), fromLegacy: false };
  }
  // Redis가 아직 비어 있으면 기존 Blob 상태를 옮겨 온다 (최초 1회).
  const legacy = await readLegacyBlob();
  if (legacy) return { state: legacy, fromLegacy: true };
  return { state: EMPTY_SYNC, fromLegacy: false };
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
    const { state: stored, fromLegacy } = await readStored();
    const merged = mergeState(stored, client);
    const body = JSON.stringify(merged);
    let saved = false;
    // 바뀐 게 없으면 쓰지 않는다. 단, Blob에서 옮겨 온 첫 회에는 Redis에 반드시 쓴다.
    if (fromLegacy || body !== JSON.stringify(stored)) {
      await redis(["SET", KEY, body]);
      saved = true;
    }
    return NextResponse.json({ state: merged, saved, at: Date.now() });
  } catch (e) {
    console.error("sync failed", e);
    return NextResponse.json({ error: "동기화 서버에 연결하지 못했습니다." }, { status: 502 });
  }
}
