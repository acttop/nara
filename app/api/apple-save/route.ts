import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { del, list, put } from "@vercel/blob";

// 애플뮤직 저장 요청 큐 (음악 찾기 → Muse가 주기 확인으로 Apple Music에 플레이리스트 생성)
// POST /api/apple-save {playlistId,name,tracks:[{title,artist,album}]} → 요청 등록
// GET  /api/apple-save            → 대기 중 요청 목록 (곡 목록 포함, 처리용)
// GET  /api/apple-save?id=XXXX    → 요청 1건 상태
// PUT  /api/apple-save {id,status,appleUrl?,excluded?,note?} → 완료/실패/취소 표시
// 저장소: Vercel Blob. 요청마다 새 파일을 만들어 CDN 캐시 지연을 피한다 (sync와 같은 방식).
// 개인용 앱이라 별도 인증은 없고, 곡 제목/아티스트만 담는다. 크기·곡 수 상한으로 남용을 줄인다.

interface SaveTrack {
  title: string;
  artist: string;
  album: string;
  appleId?: number; // iTunes 카탈로그 곡 ID (있으면 검색 없이 바로 추가 시도)
}
interface SaveRequest {
  id: string;
  playlistId: string;
  name: string;
  tracks: SaveTrack[];
  trackCount: number;
  status: "pending" | "processing" | "done" | "failed" | "cancelled";
  appleUrl?: string;
  existingAppleUrl?: string; // 재저장 시 업데이트할 기존 애플뮤직 플레이리스트 (새로 만들지 않음)
  excluded?: string[];
  note?: string;
  createdAt: number;
  updatedAt: number;
}

const PREFIX = "apple-save/";
const MAX_BYTES = 128 * 1024;
const MAX_TRACKS = 100;
const MAX_PENDING = 5;
const ID_RE = /^[a-z0-9]{16}$/;

function fail(status: number, message: string) {
  return NextResponse.json({ error: "apple_save_error", message }, { status });
}

async function readAll(): Promise<{ req: SaveRequest; url: string; pathname: string }[]> {
  const { blobs } = await list({ prefix: PREFIX, limit: 100 });
  const sorted = [...blobs].sort((a, b) => b.pathname.localeCompare(a.pathname));
  const out: { req: SaveRequest; url: string; pathname: string }[] = [];
  for (const b of sorted) {
    try {
      const res = await fetch(b.url, { cache: "no-store" });
      if (!res.ok) continue;
      const req = (await res.json()) as SaveRequest;
      if (req && typeof req.id === "string") out.push({ req, url: b.url, pathname: b.pathname });
    } catch {
      /* 깨진 파일은 건너뜀 */
    }
  }
  // 같은 id는 가장 최근 파일만
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(x.req.id) ? false : (seen.add(x.req.id), true)));
}

async function writeReq(req: SaveRequest) {
  const pathname = `${PREFIX}${String(Date.now()).padStart(15, "0")}-${req.id}.json`;
  await put(pathname, JSON.stringify(req), {
    access: "public",
    addRandomSuffix: false,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
}

function cleanTracks(x: unknown): SaveTrack[] | null {
  if (!Array.isArray(x) || !x.length || x.length > MAX_TRACKS) return null;
  const tracks: SaveTrack[] = [];
  for (const t of x) {
    const o = t as Record<string, unknown>;
    const title = typeof o?.title === "string" ? o.title.trim().slice(0, 200) : "";
    const artist = typeof o?.artist === "string" ? o.artist.trim().slice(0, 200) : "";
    if (!title || !artist) return null;
    const appleId = typeof o?.appleId === "number" && Number.isInteger(o.appleId) && o.appleId > 0 ? o.appleId : undefined;
    tracks.push({ title, artist, album: typeof o?.album === "string" ? o.album.trim().slice(0, 200) : "", ...(appleId ? { appleId } : {}) });
  }
  return tracks;
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  try {
    const all = await readAll();
    if (id) {
      if (!ID_RE.test(id)) return fail(400, "요청 id 형식이 올바르지 않습니다.");
      const found = all.find((x) => x.req.id === id);
      return NextResponse.json({ request: found?.req ?? null });
    }
    // 대기 중 + 처리 중이지만 10분 넘게 멈춘 요청(작업자 중단 대비 재처리 대상)
    const staleBefore = Date.now() - 10 * 60 * 1000;
    return NextResponse.json({
      requests: all
        .filter((x) => x.req.status === "pending" || (x.req.status === "processing" && x.req.updatedAt < staleBefore))
        .map((x) => x.req),
    });
  } catch (e) {
    console.error("[apple-save] read failed:", e);
    return fail(503, "저장 요청 서버에 연결할 수 없습니다.");
  }
}

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return fail(413, "플레이리스트가 너무 큽니다.");
  let body: { playlistId?: unknown; name?: unknown; tracks?: unknown; existingAppleUrl?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "요청 형식이 올바르지 않습니다.");
  }
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
  const playlistId = typeof body.playlistId === "string" ? body.playlistId.slice(0, 64) : "";
  const tracks = cleanTracks(body.tracks);
  if (!name || !playlistId || !tracks) return fail(400, "플레이리스트 이름과 곡 목록이 필요합니다.");

  try {
    const all = await readAll();
    const pending = all.filter((x) => x.req.status === "pending" || x.req.status === "processing");
    const key = (t: SaveTrack[]) => t.map((x) => `${x.title}\u0000${x.artist}`).join("\u0000");
    const dup = pending.find(
      (x) => x.req.playlistId === playlistId && x.req.name === name && key(x.req.tracks) === key(tracks),
    );
    if (dup) return NextResponse.json({ request: dup.req });
    // 같은 플레이리스트의 대기 요청은 1개만 (중복 클릭·남용 방지)
    if (pending.some((x) => x.req.playlistId === playlistId)) {
      return fail(429, "이 플레이리스트는 이미 저장 대기 중입니다.");
    }
    if (pending.length >= MAX_PENDING) return fail(429, "대기 중인 저장 요청이 너무 많습니다. 잠시 뒤 다시 시도해주세요.");
    // 재저장 업데이트 대상: 클라이언트가 보낸 기존 주소 우선, 없으면 같은 플레이리스트의 최근 완료 주소
    const sent = typeof body.existingAppleUrl === "string" ? body.existingAppleUrl.slice(0, 500) : "";
    const prevDone = all
      .filter((x) => x.req.playlistId === playlistId && x.req.status === "done" && x.req.appleUrl)
      .sort((a, b) => b.req.updatedAt - a.req.updatedAt)[0]?.req.appleUrl;
    const existingAppleUrl = /^https:\/\/music\.apple\.com\//.test(sent) ? sent : prevDone;
    const now = Date.now();
    const req: SaveRequest = {
      id: randomBytes(8).toString("hex"),
      playlistId,
      name,
      tracks,
      trackCount: tracks.length,
      status: "pending",
      ...(existingAppleUrl ? { existingAppleUrl } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await writeReq(req);
    return NextResponse.json({ request: req });
  } catch (e) {
    console.error("[apple-save] write failed:", e);
    return fail(503, "저장 요청을 등록할 수 없습니다.");
  }
}

export async function PUT(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return fail(413, "요청이 너무 큽니다.");
  let body: { id?: unknown; status?: unknown; appleUrl?: unknown; excluded?: unknown; note?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "요청 형식이 올바르지 않습니다.");
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = body.status;
  if (!ID_RE.test(id)) return fail(400, "요청 id 형식이 올바르지 않습니다.");
  if (status !== "pending" && status !== "processing" && status !== "done" && status !== "failed" && status !== "cancelled") return fail(400, "상태 값이 올바르지 않습니다.");

  try {
    const all = await readAll();
    const found = all.find((x) => x.req.id === id);
    if (!found) return fail(404, "저장 요청을 찾을 수 없습니다.");
    // 처리 선점: 다른 작업자가 이미 처리 중이면 중복 생성 방지 (10분 지난 멈춘 건 재선점 허용)
    if (status === "processing" && found.req.status === "processing" && found.req.updatedAt >= Date.now() - 10 * 60 * 1000) {
      return fail(409, "이미 처리 중인 요청입니다.");
    }
    if (status === "processing" && found.req.status !== "pending" && found.req.status !== "processing") {
      return fail(409, "이미 끝난 요청입니다.");
    }
    const next: SaveRequest = {
      ...found.req,
      status,
      appleUrl: typeof body.appleUrl === "string" ? body.appleUrl.slice(0, 500) : found.req.appleUrl,
      excluded: Array.isArray(body.excluded)
        ? body.excluded.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 200)).slice(0, MAX_TRACKS)
        : found.req.excluded,
      note: typeof body.note === "string" ? body.note.slice(0, 300) : found.req.note,
      updatedAt: Date.now(),
    };
    await writeReq(next);
    // 같은 id의 옛 파일 정리 (최신본만 남김)
    const stale = all.filter((x) => x.req.id === id).map((x) => x.url);
    if (stale.length) await del(stale).catch((e) => console.error("[apple-save] cleanup failed:", e));
    return NextResponse.json({ request: next });
  } catch (e) {
    console.error("[apple-save] update failed:", e);
    return fail(503, "저장 요청 상태를 바꿀 수 없습니다.");
  }
}
