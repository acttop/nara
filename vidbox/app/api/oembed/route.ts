// 영상 제목·썸네일 조회(oEmbed). 브라우저에서 직접 부르면 CORS로 막히는 곳이 있어 서버가 대신 묻는다.
// 정해진 oEmbed 주소로만 요청하므로 임의 주소를 서버가 대신 여는 일(SSRF)은 없다.
import { NextResponse } from "next/server";
import { parseVideoUrl } from "@/lib/video";

export const runtime = "nodejs";

const ENDPOINT: Record<string, string> = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
  dailymotion: "https://www.dailymotion.com/services/oembed?format=json&url=",
};

export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("url") ?? "";
  const v = parseVideoUrl(url);
  if (!v || !ENDPOINT[v.provider]) return NextResponse.json({ title: null }, { status: 200 });
  try {
    const r = await fetch(ENDPOINT[v.provider] + encodeURIComponent(v.url), {
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 86400 },
    });
    if (!r.ok) return NextResponse.json({ title: null });
    const j = (await r.json()) as { title?: string; thumbnail_url?: string; author_name?: string };
    const thumb = typeof j.thumbnail_url === "string" && j.thumbnail_url.startsWith("https://") ? j.thumbnail_url : null;
    return NextResponse.json(
      { title: typeof j.title === "string" ? j.title.slice(0, 300) : null, author: j.author_name ?? null, thumb },
      { headers: { "Cache-Control": "public, max-age=86400" } },
    );
  } catch {
    return NextResponse.json({ title: null });
  }
}
