// 제목·요약·썸네일 조회(oEmbed·웹 글 메타데이터). 브라우저에서 직접 부르면 CORS로 막히는 곳이 있어 서버가 대신 묻는다.
import { NextResponse } from "next/server";
import { parseVideoUrl } from "@/lib/video";
import { fetchMeta } from "@/lib/server-fetch";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const v = parseVideoUrl(new URL(req.url).searchParams.get("url") ?? "");
  if (!v) return NextResponse.json({ title: null, desc: null, thumb: null, avail: { state: "unknown", reason: "" } });
  const m = await fetchMeta(v);
  return NextResponse.json(m, m.title ? { headers: { "Cache-Control": "public, max-age=86400" } } : undefined);
}
