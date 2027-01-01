import { NextRequest, NextResponse } from "next/server";

// POST /api/vidbox { id, t?, folder? } → VidBox(/api/save)의 보관함에 영상 저장
// VidBox 비밀번호는 서버 환경변수 VIDBOX_KEY(= VidBox의 APP_PASSWORD)에만 두고 브라우저로 보내지 않음.
// 이 경로는 MyTube middleware(APP_PASSWORD 로그인)로 보호됨.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIDBOX_URL = (process.env.VIDBOX_URL || "https://vidbox-beta.vercel.app").replace(/\/+$/, "");

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; t?: unknown; folder?: unknown };
  const id = typeof body.id === "string" ? body.id : "";
  if (!/^[\w-]{11}$/.test(id)) return NextResponse.json({ error: "잘못된 영상입니다." }, { status: 400 });
  const t = typeof body.t === "number" && body.t > 0 ? Math.floor(body.t) : 0;
  const folder = typeof body.folder === "string" ? body.folder.trim().slice(0, 40) : "MyTube";

  const key = process.env.VIDBOX_KEY?.trim();
  if (!key) return NextResponse.json({ error: "VIDBOX_KEY가 설정되지 않았습니다.", code: "NO_KEY" }, { status: 503 });

  const url = `https://www.youtube.com/watch?v=${id}${t ? `&t=${t}s` : ""}`;
  const res = await fetch(`${VIDBOX_URL}/api/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-vidbox-key": key },
    body: JSON.stringify({ url, folder }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const text = res ? (await res.text().catch(() => "")).trim() : "";
  if (!res?.ok) {
    const msg =
      res?.status === 401
        ? "VidBox 비밀번호(VIDBOX_KEY)가 맞지 않습니다."
        : res?.status === 429
          ? "VidBox가 잠시 저장을 막았습니다. 10분 뒤 다시 시도해 주세요."
          : text.replace(/^[⚠️⛔\s]+/u, "") || "VidBox에 연결하지 못했습니다.";
    return NextResponse.json({ error: msg }, { status: res?.status === 401 ? 502 : (res?.status ?? 502) });
  }
  // VidBox 응답 예: "✅ VidBox에 저장했습니다\n영상 제목\n📁 MyTube"
  return NextResponse.json({ ok: true, message: text.split("\n")[0] || "✅ VidBox에 저장했습니다" });
}
