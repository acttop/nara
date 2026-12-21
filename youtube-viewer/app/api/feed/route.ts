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

  // 유튜브 RSS가 동시 요청을 503으로 막는 일이 있어 8개씩 나눠 조회
  const results: PromiseSettledResult<string>[] = [];
  for (let i = 0; i < ids.length; i += 8) {
    results.push(
      ...(await Promise.allSettled(
        ids.slice(i, i + 8).map((id) => fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`)),
      )),
    );
  }
  const videos: Video[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") videos.push(...parseChannelFeed(r.value).videos);
    else errors.push(ids[i]);
  });
  videos.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return NextResponse.json({ videos, errors });
}
