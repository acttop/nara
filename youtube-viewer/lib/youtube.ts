// 서버/클라이언트 공용 YouTube 유틸

export type Video = {
  id: string;
  title: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string; // ISO
  thumbnail: string;
  views?: number;
  isShort?: boolean;
  /** 길이(초) — Data API로 불러온 영상만 */
  duration?: number;
};

export type Channel = {
  id: string; // UC...
  title: string;
  thumbnail?: string;
  handle?: string;
};

const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const VIDEO_ID_RE = /^[\w-]{11}$/;

export function isChannelId(s: string): boolean {
  return CHANNEL_ID_RE.test(s);
}

/** 영상 URL / 단축 URL / Shorts / 11자리 ID 에서 videoId 추출 */
export function parseVideoId(input: string): string | null {
  const s = input.trim();
  if (VIDEO_ID_RE.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.slice(1, 12);
      return VIDEO_ID_RE.test(id) ? id : null;
    }
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const v = u.searchParams.get("v");
      if (v && VIDEO_ID_RE.test(v)) return v;
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      if (m) return m[1];
    }
  } catch {
    /* not a URL */
  }
  return null;
}

/**
 * 채널 입력 정규화.
 *  - UC... ID / youtube.com/channel/UC... → { id }
 *  - @handle / youtube.com/@handle      → { handle }
 *  - youtube.com/c/name, /user/name     → { path }
 */
export function parseChannelInput(
  input: string,
): { id: string } | { handle: string } | { path: string } | null {
  const s = input.trim();
  if (!s) return null;
  if (isChannelId(s)) return { id: s };
  if (/^@[\w.\-가-힣]+$/.test(s)) return { handle: s };
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (!host.endsWith("youtube.com")) return null;
    const seg = decodeURIComponent(u.pathname).split("/").filter(Boolean);
    if (seg[0] === "channel" && seg[1] && isChannelId(seg[1])) return { id: seg[1] };
    if (seg[0]?.startsWith("@")) return { handle: seg[0] };
    if ((seg[0] === "c" || seg[0] === "user") && seg[1]) return { path: `/${seg[0]}/${seg[1]}` };
  } catch {
    /* fallthrough */
  }
  return null;
}

/** 광고 최소화 임베드 URL (youtube-nocookie 개인정보 보호 모드) */
export function embedUrl(videoId: string, opts: { autoplay?: boolean; start?: number } = {}): string {
  const p = new URLSearchParams({
    autoplay: opts.autoplay === false ? "0" : "1",
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    iv_load_policy: "3",
  });
  if (opts.start) p.set("start", String(opts.start));
  return `https://www.youtube-nocookie.com/embed/${videoId}?${p}`;
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function tag(xml: string, name: string): string | undefined {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decodeXml(m[1].trim()) : undefined;
}

/** 채널 RSS(https://www.youtube.com/feeds/videos.xml?channel_id=...) 파싱 */
export function parseChannelFeed(xml: string): { channel: Channel; videos: Video[] } {
  const head = xml.split("<entry>")[0];
  const channelId = tag(head, "yt:channelId") ?? "";
  const channel: Channel = {
    id: channelId.startsWith("UC") ? channelId : `UC${channelId}`,
    title: tag(head, "title") ?? "",
  };
  const videos: Video[] = [];
  for (const entry of xml.split("<entry>").slice(1)) {
    const id = tag(entry, "yt:videoId");
    if (!id) continue;
    const thumb = entry.match(/<media:thumbnail[^>]*url="([^"]+)"/);
    const views = entry.match(/<media:statistics[^>]*views="(\d+)"/);
    videos.push({
      id,
      title: tag(entry, "title") ?? "",
      channelId: channel.id,
      channelTitle: tag(entry, "name") ?? channel.title,
      publishedAt: tag(entry, "published") ?? "",
      thumbnail: thumb ? thumb[1] : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      views: views ? Number(views[1]) : undefined,
      isShort: /<link[^>]*href="https:\/\/www\.youtube\.com\/shorts\//.test(entry),
    });
  }
  return { channel, videos };
}

/** 채널 HTML 페이지에서 channelId/제목/썸네일 추출 (API 키 없이 @handle 해석용) */
export function parseChannelPage(html: string): Channel | null {
  const id =
    html.match(/<meta itemprop="identifier" content="(UC[\w-]{22})"/)?.[1] ??
    html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ??
    html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1];
  if (!id) return null;
  const title = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1];
  const image = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1];
  return { id, title: title ? decodeXml(title) : id, thumbnail: image ? decodeXml(image) : undefined };
}

/** Google Takeout 'subscriptions.csv' (채널 ID, 채널 URL, 채널 제목) 파싱 */
export function parseTakeoutCsv(csv: string): Channel[] {
  const out: Channel[] = [];
  const seen = new Set<string>();
  for (const line of csv.replace(/^﻿/, "").split(/\r?\n/)) {
    const cols = splitCsvLine(line);
    const id = cols.find((c) => isChannelId(c.trim()))?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const title = cols[2]?.trim() || cols.filter((c) => !isChannelId(c.trim()) && !c.startsWith("http"))[0]?.trim() || id;
    out.push({ id, title });
  }
  return out;
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { cols.push(cur); cur = ""; }
    else cur += ch;
  }
  cols.push(cur);
  return cols;
}

/** ISO 8601 기간(PT1H2M3S) → 초 */
export function parseIsoDuration(iso?: string): number | undefined {
  const m = iso?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return undefined;
  const [, d, h, mi, s] = m.map((x) => Number(x ?? 0));
  const total = d * 86400 + h * 3600 + mi * 60 + s;
  return total || undefined;
}
