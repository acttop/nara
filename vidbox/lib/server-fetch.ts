// 서버 전용: 영상 제목 조회(oEmbed), 웹 글 메타데이터, 단축 주소 풀기. /api/oembed·/api/resolve·/api/save 공용.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isShortLink, mergeResolved, parseVideoUrl, type Video } from "./video.ts";
import {
  canCheckAvailability,
  judgeHttpStatus,
  judgeOembedStatus,
  unknownAvailability,
  type Availability,
} from "./availability.ts";

const OEMBED: Record<string, string> = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
  dailymotion: "https://www.dailymotion.com/services/oembed?format=json&url=",
};

export type Meta = {
  title: string | null;
  author: string | null;
  thumb: string | null;
  desc: string | null;
  /** 이용 여부 판별 (확실한 경우만 unavailable, 애매하면 unknown) */
  avail: Availability;
};

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/** 페이지 미리보기 정보를 읽어도 되는 곳 (oEmbed가 없는 SNS만) */
const PAGE_META_HOSTS = ["facebook.com", "instagram.com", "threads.com", "threads.net"];
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^(www\.|m\.|web\.)/, "");
  } catch {
    return "";
  }
};

export type PageMeta = {
  url: string | null;
  title: string | null;
  desc: string | null;
  thumb: string | null;
  /** 마지막 HTTP 응답 코드 (웹 글 수집 시에만) */
  httpStatus?: number | null;
};

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** HTML의 og:* 태그 → 미리보기 정보 */
export function parseOgTags(html: string): PageMeta {
  const get = (prop: string) => {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`,
      "i",
    );
    const m = html.match(re);
    const v = m ? decodeEntities(m[1] ?? m[2] ?? "").trim() : "";
    return v || null;
  };
  const url = get("og:url");
  const thumb = get("og:image");
  const title = get("og:title") ?? get("og:description");
  const desc = get("og:description");
  return {
    url: url && /^https:\/\//.test(url) ? url : null,
    title: title ? title.slice(0, 300) : null,
    desc: desc ? desc.slice(0, 300) : null,
    thumb: thumb && /^https:\/\//.test(thumb) ? thumb : null,
  };
}

/** HTML 메타 태그 → 글 제목·요약·썸네일. og → twitter → <title>/meta description 순 */
export function parsePageMeta(html: string): PageMeta {
  const og = parseOgTags(html);
  const meta = (name: string) => {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`,
      "i",
    );
    const m = html.match(re);
    const v = m ? decodeEntities(m[1] ?? m[2] ?? "").replace(/\s+/g, " ").trim() : "";
    return v || null;
  };
  const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1];
  const title =
    meta("og:title") ?? meta("twitter:title") ?? (titleTag ? decodeEntities(titleTag).replace(/\s+/g, " ").trim() || null : null);
  const desc = meta("og:description") ?? meta("twitter:description") ?? meta("description");
  const thumb = meta("og:image") ?? meta("twitter:image");
  return {
    url: og.url,
    title: title ? title.slice(0, 300) : null,
    desc: desc ? desc.slice(0, 500) : null,
    thumb: thumb && /^https:\/\//.test(thumb) ? thumb : null,
  };
}

/** 사설·로컬·예약 IP인지 (SSRF 방어) */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0) || (a === 198 && b === 51) ||
      (a === 203 && b === 0) || a >= 224
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::1" || s === "::") return true;
    if (s.startsWith("::ffff:")) return isPrivateIp(s.slice(7));
    const head = s.split(":")[0];
    const n = parseInt(head || "0", 16);
    return (n >= 0xfe80 && n <= 0xfebf) || (n >= 0xfc00 && n <= 0xfdff) || n >= 0xff00 || s.startsWith("2001:db8");
  }
  return true;
}

/** 서버가 대신 열어도 되는 공개 웹 주소인지: http(s), 자격정보·비표준 포트·로컬/사설 주소 차단, DNS 결과까지 검사 */
export async function isPublicWebUrl(raw: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== "80" && u.port !== "443") return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) return false;
  if (isIP(host)) return !isPrivateIp(host);
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

/** 일반 웹 글의 메타데이터. 리디렉션마다 공개 주소인지 다시 검사, 6초·600KB 제한, HTML만 */
export async function fetchWebMeta(start: string): Promise<PageMeta> {
  const none = { url: null, title: null, desc: null, thumb: null };
  let cur = start;
  try {
    for (let i = 0; i < 5; i++) {
      if (!(await isPublicWebUrl(cur))) return none;
      const r = await fetch(cur, {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8", Accept: "text/html,application/xhtml+xml" },
      });
      const loc = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        r.body?.cancel().catch(() => {});
        cur = new URL(loc, cur).href;
        continue;
      }
      if (!r.ok) return { ...none, httpStatus: r.status };
      const ct = r.headers.get("content-type") ?? "";
      if (ct && !/text\/html|application\/xhtml/i.test(ct)) return { ...none, httpStatus: r.status };
      const reader = r.body?.getReader();
      let html = "";
      if (reader) {
        const dec = new TextDecoder();
        while (html.length < 600_000) {
          const { done, value } = await reader.read();
          if (done) break;
          html += dec.decode(value, { stream: true });
          if (/<\/head>/i.test(html)) break;
        }
        reader.cancel().catch(() => {});
      }
      const m = parsePageMeta(html);
      return { ...m, url: m.url ?? (cur !== start ? cur : null), httpStatus: r.status };
    }
  } catch {
    /* 실패하면 빈 결과 — 저장 자체는 막지 않음 */
  }
  return none;
}

/** Facebook·Instagram·Threads 페이지의 미리보기 정보(원래 주소·제목·썸네일). 그 두 곳 주소만 받고, 리디렉션도 그 안에서만 따라감 */
export async function fetchPageMeta(start: string): Promise<PageMeta> {
  const none = { url: null, title: null, desc: null, thumb: null };
  if (!PAGE_META_HOSTS.includes(hostOf(start))) return none;
  let cur = start;
  const trail: string[] = [];
  try {
    for (let i = 0; i < 6; i++) {
      const r = await fetch(cur, {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8", Accept: "text/html" },
      });
      const loc = r.headers.get("location");
      trail.push(`${r.status}${loc ? " → " + loc.slice(0, 160) : ""}`);
      if (r.status >= 300 && r.status < 400 && loc) {
        r.body?.cancel().catch(() => {});
        let next = new URL(loc, cur);
        if (/^\/(login|accounts\/login)/.test(next.pathname) && next.searchParams.get("next")) {
          next = new URL(next.searchParams.get("next")!, cur);
          // 로그인 화면이 가리키는 원래 주소만 알아도 충분
          if (!isShortLink(next.href) && parseVideoUrl(next.href)?.provider !== "web") {
            console.log("[page-meta]", start, trail.join(" | "));
            return { ...none, url: next.href };
          }
        }
        if (!PAGE_META_HOSTS.includes(hostOf(next.href))) break;
        cur = next.href;
        continue;
      }
      if (!r.ok) break;
      // 앞부분만 읽음 (og 태그는 head에 있음)
      const reader = r.body?.getReader();
      let html = "";
      if (reader) {
        const dec = new TextDecoder();
        while (html.length < 600_000) {
          const { done, value } = await reader.read();
          if (done) break;
          html += dec.decode(value, { stream: true });
          if (/<\/head>/i.test(html)) break;
        }
        reader.cancel().catch(() => {});
      }
      const m = parseOgTags(html);
      console.log("[page-meta]", start, trail.join(" | "), m.url ? "og:url ok" : "no og:url", m.thumb ? "og:image ok" : "no og:image");
      return { url: m.url ?? (cur !== start ? cur : null), title: m.title, desc: m.desc, thumb: m.thumb };
    }
  } catch (e) {
    trail.push(String(e).slice(0, 80));
  }
  console.log("[page-meta]", start, trail.join(" | "), "failed");
  return { ...none, url: cur !== start ? cur : null };
}

/** 정해진 oEmbed 주소로만 요청 (임의 주소를 서버가 대신 열지 않음). Facebook·Instagram·Threads는 페이지 미리보기 정보 */
export async function fetchMeta(v: Video): Promise<Meta> {
  const none = { title: null, author: null, thumb: null, desc: null, avail: unknownAvailability(v.provider) };
  if (v.provider === "web") {
    const m = await fetchWebMeta(v.url);
    return { title: m.title, author: null, thumb: m.thumb, desc: m.desc, avail: judgeHttpStatus(m.httpStatus ?? null) };
  }
  if (v.provider === "facebook" || v.provider === "instagram" || v.provider === "threads") {
    const m = await fetchPageMeta(v.url);
    // Threads og:title은 "Threads의 ○○(@사용자)님"이라 게시물 글(og:description)이 제목으로 낫다
    // Facebook·Instagram·Threads는 정상이어도 수집이 막혀 이용 불가로 판정하지 않는다
    return {
      title: v.provider === "threads" ? (m.desc ?? m.title) : m.title,
      author: null,
      thumb: m.thumb,
      desc: m.desc,
      avail: unknownAvailability(v.provider),
    };
  }
  if (!OEMBED[v.provider]) return none;
  try {
    const r = await fetch(OEMBED[v.provider] + encodeURIComponent(v.url), {
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 86400 },
    } as RequestInit);
    if (!r.ok) return { ...none, avail: judgeOembedStatus(r.status) };
    const j = (await r.json()) as { title?: unknown; thumbnail_url?: unknown; author_name?: unknown };
    return {
      title: typeof j.title === "string" ? j.title.slice(0, 300) : null,
      author: typeof j.author_name === "string" ? j.author_name.slice(0, 100) : null,
      thumb: typeof j.thumbnail_url === "string" && j.thumbnail_url.startsWith("https://") ? j.thumbnail_url : null,
      desc: null,
      avail: judgeOembedStatus(r.status),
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
        headers: { "User-Agent": UA },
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
  // Facebook·Instagram·Threads 공유 주소가 리디렉션으로 안 풀리면 페이지의 og:url로
  if (isShortLink(cur) && PAGE_META_HOSTS.includes(hostOf(cur))) {
    const m = await fetchPageMeta(cur);
    if (m.url && !isShortLink(m.url)) cur = m.url;
  }
  return cur === start ? null : cur;
}

/** 붙여 넣은 글 → Video (단축 주소면 풀어서) */
export async function parseWithResolve(text: string): Promise<Video | null> {
  const v = parseVideoUrl(text);
  if (!v) return null;
  if (isShortLink(v.url)) {
    const real = await resolveShortLink(v.url);
    const rv = real ? parseVideoUrl(real) : null;
    if (rv) return mergeResolved(v, rv);
  }
  return v;
}

/**
 * 이용 여부만 확인한다. 확실한 신호(삭제·비공개·404)일 때만 unavailable,
 * 그 밖에는 unknown으로 돌려줘 오판을 막는다.
 */
export async function checkAvailability(v: Video): Promise<Availability> {
  if (!canCheckAvailability(v.provider)) return unknownAvailability(v.provider);
  if (OEMBED[v.provider]) {
    try {
      const r = await fetch(OEMBED[v.provider] + encodeURIComponent(v.url), {
        signal: AbortSignal.timeout(5000),
      });
      r.body?.cancel().catch(() => {});
      return judgeOembedStatus(r.status);
    } catch {
      return unknownAvailability(v.provider);
    }
  }
  // 일반 웹·영상 파일: 리디렉션을 따라가며 마지막 응답 코드만 본다(본문은 읽지 않음)
  let cur = v.url;
  try {
    for (let i = 0; i < 5; i++) {
      if (!(await isPublicWebUrl(cur))) return unknownAvailability(v.provider);
      const r = await fetch(cur, {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": UA, Accept: "text/html,video/*,*/*" },
      });
      r.body?.cancel().catch(() => {});
      const loc = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && loc) {
        cur = new URL(loc, cur).href;
        continue;
      }
      return judgeHttpStatus(r.status);
    }
  } catch {
    /* 네트워크 오류는 확인 불가 */
  }
  return unknownAvailability(v.provider);
}
