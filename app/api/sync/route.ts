import { createHash, randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { del, list, put } from "@vercel/blob";
import { SYNC_CODE_RE, mergeDocs, normalizeCode, type SyncDoc } from "@/lib/playlists";

// 기기 간 플레이리스트 동기화 (로그인 없이 "동기화 코드"로 연결)
// POST /api/sync            → 새 코드 발급
// GET  /api/sync?code=XXXX  → 저장된 문서 조회
// PUT  /api/sync {code,doc} → 서버 최신본과 병합 후 저장, 병합 결과 반환
// 저장소: Vercel Blob. 경로에는 코드 대신 해시를 사용하고, 매 저장마다 새 파일을 만들어 CDN 캐시 지연을 피한다.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const MAX_BYTES = 512 * 1024;

const empty = (): SyncDoc => ({ playlists: [], deleted: {} });
const prefixOf = (code: string) => `sync/${createHash("sha256").update(`nara-music:${code}`).digest("hex").slice(0, 32)}/`;

function codeFrom(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = normalizeCode(raw);
  return SYNC_CODE_RE.test(code) ? code : null;
}

function fail(status: number, message: string) {
  return NextResponse.json({ error: "sync_error", message }, { status });
}

async function readLatest(code: string): Promise<{ doc: SyncDoc | null; urls: string[] }> {
  const { blobs } = await list({ prefix: prefixOf(code), limit: 100 });
  if (!blobs.length) return { doc: null, urls: [] };
  const sorted = [...blobs].sort((a, b) => b.pathname.localeCompare(a.pathname));
  const res = await fetch(sorted[0].url, { cache: "no-store" });
  const doc = res.ok ? ((await res.json()) as SyncDoc) : null;
  return { doc, urls: sorted.map((b) => b.url) };
}

function isDoc(x: unknown): x is SyncDoc {
  const d = x as SyncDoc;
  return !!d && Array.isArray(d.playlists) && typeof d.deleted === "object" && d.deleted !== null;
}

export async function POST() {
  let c = "";
  for (let i = 0; i < 12; i++) c += ALPHABET[randomInt(ALPHABET.length)];
  return NextResponse.json({ code: normalizeCode(c) });
}

export async function GET(request: NextRequest) {
  const code = codeFrom(request.nextUrl.searchParams.get("code"));
  if (!code) return fail(400, "동기화 코드 형식이 올바르지 않습니다. (예: ABCD-EFGH-JKMN)");
  try {
    const { doc } = await readLatest(code);
    return NextResponse.json({ doc });
  } catch (e) {
    console.error("[sync] read failed:", e);
    return fail(503, "동기화 서버에 연결할 수 없습니다.");
  }
}

export async function PUT(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return fail(413, "플레이리스트가 너무 큽니다.");
  let body: { code?: string; doc?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "요청 형식이 올바르지 않습니다.");
  }
  const code = codeFrom(body.code);
  if (!code) return fail(400, "동기화 코드 형식이 올바르지 않습니다.");
  if (!isDoc(body.doc)) return fail(400, "플레이리스트 데이터가 올바르지 않습니다.");

  try {
    const { doc: current, urls } = await readLatest(code);
    const merged = mergeDocs(current ?? empty(), body.doc);
    const pathname = `${prefixOf(code)}${String(Date.now()).padStart(15, "0")}.json`;
    await put(pathname, JSON.stringify(merged), {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    });
    // 최신 2개만 남기고 정리
    const stale = urls.slice(1);
    if (stale.length) await del(stale).catch((e) => console.error("[sync] cleanup failed:", e));
    return NextResponse.json({ doc: merged });
  } catch (e) {
    console.error("[sync] write failed:", e);
    return fail(503, "동기화 서버에 저장할 수 없습니다.");
  }
}
