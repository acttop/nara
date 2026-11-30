import { NextRequest, NextResponse } from "next/server";
import { get, put } from "@vercel/blob";
import { EMPTY_SYNC, mergeState, sanitize, type SyncState } from "@/lib/sync";

// 비공개 Blob 저장소 한 파일에 전체 상태를 보관 (1인 사용 앱, 비밀번호 미들웨어로 보호됨)
const PATH = "mytube/state.json";

export const dynamic = "force-dynamic";

async function readStored(): Promise<SyncState> {
  try {
    const r = await get(PATH, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return EMPTY_SYNC;
    return sanitize(JSON.parse(await new Response(r.stream).text()));
  } catch (e) {
    if ((e as Error)?.name === "BlobNotFoundError") return EMPTY_SYNC;
    throw e;
  }
}

/** POST /api/sync  body: 이 기기의 상태 → 서버 상태와 병합해 저장하고 병합 결과를 돌려줌 */
export async function POST(req: NextRequest) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json({ disabled: true, error: "동기화 저장소가 연결되지 않았습니다." }, { status: 503 });
  }
  let client: SyncState;
  try {
    client = sanitize(await req.json());
  } catch {
    return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });
  }
  try {
    const stored = await readStored();
    const merged = mergeState(stored, client);
    const body = JSON.stringify(merged);
    let saved = false;
    if (body !== JSON.stringify(stored)) {
      await put(PATH, body, {
        access: "private",
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: "application/json",
      });
      saved = true;
    }
    return NextResponse.json({ state: merged, saved, at: Date.now() });
  } catch (e) {
    console.error("sync failed", e);
    return NextResponse.json({ error: "동기화 서버에 연결하지 못했습니다." }, { status: 502 });
  }
}
