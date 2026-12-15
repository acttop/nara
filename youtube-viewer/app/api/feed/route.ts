import { NextRequest, NextResponse } from "next/server";
import { fetchText } from "@/lib/server";
import { isChannelId, parseChannelFeed, type Video } from "@/lib/youtube";

const MAX_IDS = 60;

/** GET /api/feed?ids=UC..,UC.. → 채널 RSS를 병렬 조회해 최신순으로 병합 */
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(isChannelId)
    .slice(0, MAX_IDS);
  if (ids.length === 0) return NextResponse.json({ videos: [], errors: [] });

  const results = await Promise.allSettled(
    ids.map((id) => fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`)),
  );
  const videos: Video[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") videos.push(...parseChannelFeed(r.value).videos);
    else errors.push(ids[i]);
  });
  videos.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return NextResponse.json({ videos, errors });
}
