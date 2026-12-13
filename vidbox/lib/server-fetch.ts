// 서버 전용: 영상 제목 조회(oEmbed)와 단축 주소 풀기. /api/oembed·/api/resolve·/api/save 공용.
import { isShortLink, parseVideoUrl, type Video } from "./video.ts";

const OEMBED: Record<string, string> = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
  dailymotion: "https://www.dailymotion.com/services/oembed?format=json&url=",
};

export type Meta = { title: string | null; author: string | null; thumb: string | null };

/** 정해진 oEmbed 주소로만 요청 (임의 주소를 서버가 대신 열지 않음) */
export async function fetchMeta(v: Video): Promise<Meta> {
  const none = { title: null, author: null, thumb: null };
  if (!OEMBED[v.provider]) return none;
  try {
    const r = await fetch(OEMBED[v.provider] + encodeURIComponent(v.url), {
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 86400 },
    } as RequestInit);
    if (!r.ok) return none;
    const j = (await r.json()) as { title?: unknown; thumbnail_url?: unknown; author_name?: unknown };
    return {
      title: typeof j.title === "string" ? j.title.slice(0, 300) : null,
      author: typeof j.author_name === "string" ? j.author_name.slice(0, 100) : null,
      thumb: typeof j.thumbnail_url === "string" && j.thumbnail_url.startsWith("https://") ? j.thumbnail_url : null,
    };
  } catch {
    return none;
  }
}

/** 단축 주소 → 원래 주소. 정해진 단축 도메인만 받고, 본문은 읽지 않고 리디렉션 주소만 따라간다. */
export async function resolveShortLink(start: string): Promise<string | null> {
  if (!isShortLink(start)) return null;
  let cur = start;
  try {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(cur, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
        },
      });
      r.body?.cancel().catch(() => {});
      const loc = r.headers.get("location");
      if (r.status < 300 || r.status >= 400 || !loc) break;
      let next = new URL(loc, cur);
      // 로그인 화면으로 보내면 그 뒤 갈 주소(next)를 꺼냄 (Facebook·Instagram)
      if (/^\/(login|accounts\/login)/.test(next.pathname) && next.searchParams.get("next")) {
        try {
          next = new URL(next.searchParams.get("next")!, cur);
        } catch {
          break;
        }
      }
      if (next.protocol !== "https:" && next.protocol !== "http:") break;
      cur = next.href;
      if (!isShortLink(cur)) break; // 원래 사이트에 도착하면 멈춤
    }
  } catch {
    /* 실패하면 지금까지 알아낸 주소 */
  }
  return cur === start ? null : cur;
}

/** 붙여 넣은 글 → Video (단축 주소면 풀어서) */
export async function parseWithResolve(text: string): Promise<Video | null> {
  const v = parseVideoUrl(text);
  if (!v) return null;
  if (isShortLink(v.url)) {
    const real = await resolveShortLink(v.url);
    if (real) return parseVideoUrl(real) ?? v;
  }
  return v;
}
