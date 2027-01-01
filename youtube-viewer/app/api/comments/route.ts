import { NextRequest, NextResponse } from "next/server";
import { apiKey } from "@/lib/server";

// GET /api/comments?v=영상ID&order=relevance|time&pageToken=   → 댓글 20개 (commentThreads 1 unit)
// GET /api/comments?parent=댓글ID&pageToken=                    → 답글 50개 (comments 1 unit)
// 읽기 전용. 댓글 쓰기·좋아요는 OAuth가 필요해 범위 밖.
const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 10 * 60_000;

export type Comment = {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  likes: number;
  publishedAt: string;
  edited?: boolean;
  replyCount?: number;
  replies?: Comment[];
};

type Snip = {
  authorDisplayName?: string;
  authorProfileImageUrl?: string;
  textDisplay?: string;
  textOriginal?: string;
  likeCount?: number;
  publishedAt?: string;
  updatedAt?: string;
};

function toComment(id: string, s: Snip = {}): Comment {
  return {
    id,
    author: s.authorDisplayName ?? "",
    avatar: s.authorProfileImageUrl,
    text: s.textOriginal ?? s.textDisplay ?? "",
    likes: s.likeCount ?? 0,
    publishedAt: s.publishedAt ?? "",
    ...(s.updatedAt && s.publishedAt && s.updatedAt !== s.publishedAt ? { edited: true } : {}),
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const videoId = sp.get("v") ?? "";
  const parent = sp.get("parent") ?? "";
  const order = sp.get("order") === "time" ? "time" : "relevance";
  const pageToken = sp.get("pageToken") ?? "";
  if (parent ? !/^[\w.-]{10,100}$/.test(parent) : !/^[\w-]{11}$/.test(videoId))
    return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });

  const key = apiKey();
  if (!key) return NextResponse.json({ error: "댓글 보기에는 YOUTUBE_API_KEY 설정이 필요합니다.", code: "NO_KEY" }, { status: 503 });

  const ck = parent ? `p:${parent}:${pageToken}` : `v:${videoId}:${order}:${pageToken}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);

  const p = new URLSearchParams({ part: "snippet", textFormat: "plainText", key });
  if (parent) {
    p.set("parentId", parent);
    p.set("maxResults", "50");
  } else {
    p.set("part", "snippet,replies");
    p.set("videoId", videoId);
    p.set("order", order);
    p.set("maxResults", "20");
  }
  if (pageToken) p.set("pageToken", pageToken);
  const url = `https://www.googleapis.com/youtube/v3/${parent ? "comments" : "commentThreads"}?${p}`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res?.ok) {
    const reason = data?.error?.errors?.[0]?.reason;
    const msg =
      reason === "commentsDisabled"
        ? "이 영상은 댓글이 꺼져 있습니다."
        : reason === "quotaExceeded"
          ? "오늘 YouTube API 할당량을 모두 사용했습니다. 내일 다시 시도해 주세요."
          : reason === "videoNotFound"
            ? "영상을 찾지 못했습니다."
            : "댓글을 불러오지 못했습니다.";
    return NextResponse.json({ error: msg, code: reason }, { status: res?.status ?? 502 });
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const items: Comment[] = parent
    ? (data.items ?? []).map((c: any) => toComment(c.id, c.snippet))
    : (data.items ?? []).map((t: any) => {
        const top = t.snippet?.topLevelComment;
        return {
          ...toComment(top?.id ?? t.id, top?.snippet),
          replyCount: t.snippet?.totalReplyCount ?? 0,
          // commentThreads는 답글을 최대 5개만 주고 순서가 최신순이라 오래된 순으로 뒤집음
          replies: (t.replies?.comments ?? []).map((c: any) => toComment(c.id, c.snippet)).reverse(),
        };
      });
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const body = { items, nextPageToken: data.nextPageToken ?? null };
  cache.set(ck, { at: Date.now(), body });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return NextResponse.json(body);
}
