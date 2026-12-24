import { NextRequest, NextResponse } from "next/server";
import { apiKey } from "@/lib/server";
import type { Channel, Video } from "@/lib/youtube";

/** GET /api/search?q=&type=video|channel&pageToken= → YouTube Data API v3 search (100 units/호출) */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").trim();
  const type = sp.get("type") === "channel" ? "channel" : "video";
  const key = apiKey();
  if (!key) {
    return NextResponse.json(
      { error: "검색에는 YOUTUBE_API_KEY 설정이 필요합니다. (.env.local 참고)", code: "NO_KEY" },
      { status: 503 },
    );
  }
  if (!q) return NextResponse.json({ error: "검색어를 입력해 주세요." }, { status: 400 });

  const params = new URLSearchParams({
    part: "snippet", q, type, maxResults: "24", regionCode: "KR", relevanceLanguage: "ko", key,
  });
  const order = sp.get("order");
  if (order && ["relevance", "date", "viewCount"].includes(order)) params.set("order", order);
  const pageToken = sp.get("pageToken");
  if (pageToken) params.set("pageToken", pageToken);

  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason;
    const msg =
      reason === "quotaExceeded"
        ? "오늘 검색 할당량(일 10,000 units ≈ 검색 100회)을 모두 사용했습니다."
        : "검색 요청이 실패했습니다. API 키를 확인해 주세요.";
    return NextResponse.json({ error: msg }, { status: res.status });
  }

  type Item = { id: { videoId?: string; channelId?: string }; snippet: any };
  const items: Item[] = data.items ?? [];
  const thumb = (sn: any) => sn.thumbnails?.high?.url ?? sn.thumbnails?.medium?.url ?? sn.thumbnails?.default?.url;
  if (type === "channel") {
    const channels: Channel[] = items
      .filter((i) => i.id.channelId)
      .map((i) => ({ id: i.id.channelId!, title: decode(i.snippet.title), thumbnail: thumb(i.snippet) }));
    return NextResponse.json({ channels, nextPageToken: data.nextPageToken ?? null });
  }
  const videos: Video[] = items
    .filter((i) => i.id.videoId)
    .map((i) => ({
      id: i.id.videoId!,
      title: decode(i.snippet.title),
      channelId: i.snippet.channelId,
      channelTitle: decode(i.snippet.channelTitle),
      publishedAt: i.snippet.publishedAt,
      thumbnail: thumb(i.snippet),
    }));
  return NextResponse.json({ videos, nextPageToken: data.nextPageToken ?? null });
}

function decode(s: string) {
  return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
