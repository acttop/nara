import { NextRequest, NextResponse } from "next/server";
import { apiKey } from "@/lib/server";
import { isChannelId, parseIsoDuration, type Video } from "@/lib/youtube";

// GET /api/channel-videos?id=UC...&pageToken=
// 채널 업로드 재생목록(UU...)을 50개씩 조회: playlistItems 1 unit + videos(조회수·길이) 1 unit
const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 10 * 60_000;

type Item = { snippet?: any; contentDetails?: { videoId?: string; videoPublishedAt?: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const pageToken = req.nextUrl.searchParams.get("pageToken") ?? "";
  if (!isChannelId(id)) return NextResponse.json({ error: "잘못된 채널 ID입니다." }, { status: 400 });
  const key = apiKey();
  if (!key) return NextResponse.json({ error: "더 보기에는 YOUTUBE_API_KEY 설정이 필요합니다.", code: "NO_KEY" }, { status: 503 });

  const ck = `${id}:${pageToken}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);

  const p = new URLSearchParams({ part: "snippet,contentDetails", playlistId: "UU" + id.slice(2), maxResults: "50", key });
  if (pageToken) p.set("pageToken", pageToken);
  const res = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${p}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason;
    const msg =
      reason === "quotaExceeded"
        ? "오늘 YouTube API 할당량을 모두 사용했습니다. 내일 다시 시도해 주세요."
        : reason === "playlistNotFound"
          ? "이 채널의 영상 목록을 찾지 못했습니다."
          : "영상 목록을 불러오지 못했습니다.";
    return NextResponse.json({ error: msg }, { status: res.status });
  }

  const items: Item[] = (data.items ?? []).filter(
    (i: Item) => i.contentDetails?.videoId && !/^(Private|Deleted) video$/.test(i.snippet?.title ?? ""),
  );
  // 조회수·길이 보강 (실패해도 목록은 반환)
  const stats = new Map<string, { views?: number; duration?: number }>();
  if (items.length) {
    const vp = new URLSearchParams({ part: "statistics,contentDetails", id: items.map((i) => i.contentDetails!.videoId!).join(","), key });
    const vr = await fetch(`https://www.googleapis.com/youtube/v3/videos?${vp}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    for (const v of vr?.items ?? [])
      stats.set(v.id, { views: v.statistics?.viewCount ? Number(v.statistics.viewCount) : undefined, duration: parseIsoDuration(v.contentDetails?.duration) });
  }
  const thumb = (sn: any) => sn?.thumbnails?.high?.url ?? sn?.thumbnails?.medium?.url ?? sn?.thumbnails?.default?.url; // eslint-disable-line @typescript-eslint/no-explicit-any
  const videos: Video[] = items.map((i) => {
    const vid = i.contentDetails!.videoId!;
    const st = stats.get(vid);
    return {
      id: vid,
      title: i.snippet?.title ?? "",
      channelId: id,
      channelTitle: i.snippet?.videoOwnerChannelTitle ?? i.snippet?.channelTitle ?? "",
      publishedAt: i.contentDetails?.videoPublishedAt ?? i.snippet?.publishedAt ?? "",
      thumbnail: thumb(i.snippet) ?? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
      ...(st?.views != null ? { views: st.views } : {}),
      ...(st?.duration ? { duration: st.duration } : {}),
    };
  });
  const body = { videos, nextPageToken: data.nextPageToken ?? null, total: data.pageInfo?.totalResults ?? null };
  cache.set(ck, { at: Date.now(), body });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return NextResponse.json(body);
}
