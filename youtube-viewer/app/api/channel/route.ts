import { NextRequest, NextResponse } from "next/server";
import { apiKey, fetchText } from "@/lib/server";
import { parseChannelFeed, parseChannelInput, parseChannelPage, type Channel } from "@/lib/youtube";

/** GET /api/channel?q=<URL | @handle | UC...> → 채널 정보 해석 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const parsed = parseChannelInput(q);
  if (!parsed) {
    return NextResponse.json(
      { error: "채널 URL, @핸들 또는 UC로 시작하는 채널 ID를 입력해 주세요." },
      { status: 400 },
    );
  }
  try {
    let channel: Channel | null = null;
    if ("id" in parsed) {
      const { channel: c, videos } = parseChannelFeed(
        await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${parsed.id}`),
      );
      channel = { id: parsed.id, title: c.title || parsed.id, thumbnail: videos[0]?.thumbnail };
    } else {
      const path = "handle" in parsed ? `/${encodeURIComponent(parsed.handle)}` : parsed.path;
      channel = parseChannelPage(await fetchText(`https://www.youtube.com${path}`, false));
      if (channel && "handle" in parsed) channel.handle = parsed.handle;
    }
    // API 키가 있으면 정확한 프로필 이미지로 보강
    const key = apiKey();
    if (channel && key) {
      const r = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=snippet&id=${channel.id}&key=${key}`,
      ).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const sn = r?.items?.[0]?.snippet;
      if (sn) {
        channel.title = sn.title;
        channel.thumbnail = sn.thumbnails?.default?.url ?? channel.thumbnail;
        channel.handle = sn.customUrl ?? channel.handle;
      }
    }
    if (!channel) return NextResponse.json({ error: "채널을 찾지 못했습니다." }, { status: 404 });
    return NextResponse.json({ channel });
  } catch {
    return NextResponse.json({ error: "YouTube에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
