// 동영상 주소 → 내장 플레이어(embed) 주소 변환. 순수 함수만 둔다(서버·클라이언트·테스트 공용).

export type Provider =
  | "youtube"
  | "vimeo"
  | "dailymotion"
  | "twitch"
  | "navertv"
  | "bilibili"
  | "tiktok"
  | "instagram"
  | "threads"
  | "soop"
  | "facebook"
  | "file"
  | "web";

export type Video = {
  /** 즐겨찾기·기록에서 같은 영상을 알아보는 키. 예: "youtube:dQw4w9WgXcQ" */
  key: string;
  provider: Provider;
  id: string;
  /** 원래 주소(정리된 형태) */
  url: string;
  /** 주소에 들어 있던 시작 위치(초) */
  start: number;
  /** 세로 영상(Shorts 등) */
  vertical?: boolean;
  /** 썸네일을 주소만으로 알 수 있으면 채움 */
  thumb?: string;
};

export const PROVIDER_LABEL: Record<Provider, string> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  dailymotion: "Dailymotion",
  twitch: "Twitch",
  navertv: "네이버TV",
  bilibili: "Bilibili",
  tiktok: "TikTok",
  instagram: "Instagram",
  threads: "Threads",
  soop: "SOOP",
  facebook: "Facebook",
  file: "영상 파일",
  web: "웹페이지",
};

/** "1h2m3s" / "90" / "90s" / "1:30" / "1:02:03" → 초 */
export function parseTime(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(Number(s));
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
    return s.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
  }
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (m && (m[1] || m[2] || m[3])) {
    return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  }
  return 0;
}

/** 초 → "1:02:03" / "4:05" */
export function formatTime(sec: number): string {
  const t = Math.max(0, Math.floor(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** 사용자가 붙여 넣은 글에서 주소를 꺼냄 ("제목 https://youtu.be/xx 공유" 같은 공유 문구 대응) */
export function extractUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const m = text.match(/https?:\/\/[^\s<>"']+/i);
  if (m) return m[0].replace(/[),.。」』]+$/, "");
  // 스킴 없이 붙여 넣은 경우: youtu.be/xxx, www.youtube.com/...
  const bare = text.match(/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?$/i);
  if (bare) return `https://${bare[0]}`;
  return null;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const FILE_EXT = /\.(mp4|m4v|webm|mov|m3u8|ogv)(?:$|[?#])/i;

function hostOf(u: URL) {
  return u.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.)/, "");
}

/** 주소 → Video. 알 수 없는 주소도 http(s)면 "web"으로 돌려준다(차단 모드로 열기용). */
export function parseVideoUrl(input: string): Video | null {
  const raw = extractUrl(input);
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = hostOf(u);
  const path = u.pathname;
  const q = u.searchParams;
  const tParam = q.get("t") ?? q.get("start") ?? q.get("time_continue");
  const hashT = u.hash.match(/t=([0-9hms:]+)/i)?.[1];
  const start = parseTime(tParam ?? hashT ?? null);

  // ── YouTube ──
  if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
    let id: string | null = null;
    let vertical = false;
    if (host === "youtu.be") id = path.split("/")[1] ?? null;
    else if (path === "/watch") id = q.get("v");
    else {
      const m = path.match(/^\/(embed|shorts|live|v|e)\/([^/?#]+)/);
      if (m) {
        id = m[2];
        vertical = m[1] === "shorts";
      }
    }
    if (id && YT_ID.test(id)) {
      return {
        key: `youtube:${id}`,
        provider: "youtube",
        id,
        url: `https://www.youtube.com/${vertical ? `shorts/${id}` : `watch?v=${id}`}`,
        start,
        vertical,
        thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    }
    const list = q.get("list");
    if (list && /^[A-Za-z0-9_-]+$/.test(list)) {
      return {
        key: `youtube:list:${list}`,
        provider: "youtube",
        id: `list:${list}`,
        url: `https://www.youtube.com/playlist?list=${list}`,
        start: 0,
      };
    }
  }

  // ── Vimeo ──
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = path.match(/(?:^|\/)(?:video\/)?(\d{5,})(?:\/([0-9a-f]{6,}))?/);
    if (m) {
      const hash = m[2] ?? q.get("h") ?? undefined;
      const id = hash ? `${m[1]}:${hash}` : m[1];
      return {
        key: `vimeo:${m[1]}`,
        provider: "vimeo",
        id,
        url: `https://vimeo.com/${m[1]}${hash ? `/${hash}` : ""}`,
        start,
      };
    }
  }

  // ── Dailymotion ──
  if (host === "dailymotion.com" || host === "dai.ly" || host === "geo.dailymotion.com") {
    const id =
      host === "dai.ly"
        ? path.split("/")[1]
        : (path.match(/\/(?:embed\/)?video\/([a-z0-9]+)/i)?.[1] ?? q.get("video"));
    if (id && /^[a-z0-9]{5,}$/i.test(id)) {
      return {
        key: `dailymotion:${id}`,
        provider: "dailymotion",
        id,
        url: `https://www.dailymotion.com/video/${id}`,
        start,
        thumb: `https://www.dailymotion.com/thumbnail/video/${id}`,
      };
    }
  }

  // ── Twitch (다시보기 / 클립 / 채널 생방송) ──
  if (host === "twitch.tv" || host === "clips.twitch.tv" || host === "player.twitch.tv") {
    const vod = path.match(/^\/videos\/(\d+)/)?.[1] ?? q.get("video")?.replace(/^v/, "");
    if (vod && /^\d+$/.test(vod)) {
      return { key: `twitch:v${vod}`, provider: "twitch", id: `v${vod}`, url: `https://www.twitch.tv/videos/${vod}`, start };
    }
    const clip =
      host === "clips.twitch.tv" ? path.split("/")[1] : path.match(/^\/[^/]+\/clip\/([^/?#]+)/)?.[1];
    if (clip && /^[A-Za-z0-9_-]+$/.test(clip) && clip !== "embed") {
      return { key: `twitch:clip:${clip}`, provider: "twitch", id: `clip:${clip}`, url: `https://clips.twitch.tv/${clip}`, start: 0 };
    }
    const ch = path.match(/^\/([A-Za-z0-9_]{3,25})\/?$/)?.[1];
    if (ch && !["videos", "directory", "settings", "downloads"].includes(ch.toLowerCase())) {
      const c = ch.toLowerCase();
      return { key: `twitch:ch:${c}`, provider: "twitch", id: `ch:${c}`, url: `https://www.twitch.tv/${c}`, start: 0 };
    }
  }

  // ── 네이버TV ──
  if (host === "tv.naver.com") {
    const id = path.match(/^\/(?:v|embed)\/(\d+)/)?.[1];
    if (id) {
      return { key: `navertv:${id}`, provider: "navertv", id, url: `https://tv.naver.com/v/${id}`, start };
    }
  }

  // ── Bilibili ──
  if (host === "bilibili.com" || host === "player.bilibili.com") {
    const id = path.match(/\/video\/(BV[0-9A-Za-z]{10})/)?.[1] ?? q.get("bvid");
    if (id && /^BV[0-9A-Za-z]{10}$/.test(id)) {
      return { key: `bilibili:${id}`, provider: "bilibili", id, url: `https://www.bilibili.com/video/${id}`, start };
    }
  }

  // ── TikTok ──
  if (host === "tiktok.com") {
    const id = path.match(/\/video\/(\d{8,})/)?.[1] ?? path.match(/^\/(?:embed\/v2|player\/v1)\/(\d{8,})/)?.[1];
    if (id) {
      return { key: `tiktok:${id}`, provider: "tiktok", id, url: `https://www.tiktok.com/@/video/${id}`, start: 0, vertical: true };
    }
  }

  // ── Instagram 릴스·게시물 영상 ──
  if (host === "instagram.com" && !path.startsWith("/share/")) {
    const m = path.match(/^\/(?:[A-Za-z0-9._]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]{5,})/);
    if (m) {
      const kind = m[1] === "reels" ? "reel" : m[1];
      return { key: `instagram:${m[2]}`, provider: "instagram", id: `${kind}:${m[2]}`, url: `https://www.instagram.com/${kind}/${m[2]}/`, start: 0, vertical: true };
    }
  }

  // ── Threads 게시물 영상 ──
  if (host === "threads.com" || host === "threads.net") {
    const m = path.match(/^\/@([A-Za-z0-9._]+)\/post\/([A-Za-z0-9_-]{5,})/);
    if (m) {
      return { key: `threads:${m[2]}`, provider: "threads", id: `${m[1]}:${m[2]}`, url: `https://www.threads.com/@${m[1]}/post/${m[2]}`, start: 0, vertical: true };
    }
    const t = path.match(/^\/t\/([A-Za-z0-9_-]{5,})/);
    if (t) {
      return { key: `threads:${t[1]}`, provider: "threads", id: `t:${t[1]}`, url: `https://www.threads.com/t/${t[1]}`, start: 0, vertical: true };
    }
    // 앱 공유 주소: threads.com/share/AbCd… → 원래 게시물 주소로 넘어가는 리디렉션 주소.
    // 서버가 원래 주소(/@사용자/post/…)로 풀어 보고, 못 풀면 이 주소 그대로 둔다(공유 주소 자체는 embed 불가).
    const share = path.match(/^\/share\/([A-Za-z0-9_-]{5,})/);
    if (share) {
      return { key: `threads:share:${share[1]}`, provider: "threads", id: `share:${share[1]}`, url: `https://www.threads.com/share/${share[1]}`, start: 0, vertical: true };
    }
  }

  // ── SOOP(구 아프리카TV) 다시보기 ──
  if (host === "vod.sooplive.co.kr" || host === "vod.afreecatv.com") {
    const id = path.match(/^\/player\/(\d+)/)?.[1];
    if (id) {
      return { key: `soop:${id}`, provider: "soop", id, url: `https://vod.sooplive.co.kr/player/${id}`, start };
    }
  }

  // ── Facebook 영상 ──
  if (host === "facebook.com" || host === "web.facebook.com") {
    // 릴스(/reel/숫자)는 세로 화면, 그 밖의 영상은 가로
    const reel = path.match(/^\/reel\/(\d{6,})/)?.[1];
    if (reel) {
      return { key: `facebook:${reel}`, provider: "facebook", id: reel, url: `https://www.facebook.com/reel/${reel}/`, start: 0, vertical: true };
    }
    const id = path.match(/\/videos\/(?:[^/]+\/)?(\d{6,})/)?.[1] ?? (path.startsWith("/watch") ? q.get("v") : null);
    if (id && /^\d+$/.test(id)) {
      return { key: `facebook:${id}`, provider: "facebook", id, url: `https://www.facebook.com/watch/?v=${id}`, start: 0 };
    }
    // 앱 공유 주소: facebook.com/share/r/AbCd…(릴스) · /share/v/…(영상).
    // 서버가 원래 주소(/reel/숫자)로 풀어 보고, 못 풀면 이 주소 그대로 Facebook 플레이어에 넘긴다.
    const share = path.match(/^\/share\/(r|v)\/([A-Za-z0-9_-]{5,})/);
    if (share) {
      return {
        key: `facebook:share:${share[2]}`,
        provider: "facebook",
        id: `share:${share[2]}`,
        url: `https://www.facebook.com/share/${share[1]}/${share[2]}/`,
        start: 0,
        vertical: share[1] === "r",
      };
    }
  }

  // ── 영상 파일 직접 주소 ──
  if (FILE_EXT.test(u.pathname + u.search)) {
    u.hash = "";
    return { key: `file:${u.href}`, provider: "file", id: u.href, url: u.href, start };
  }

  u.hash = "";
  return { key: `web:${u.href}`, provider: "web", id: u.href, url: u.href, start: 0 };
}

/**
 * 내장 플레이어 주소. hostname은 Twitch가 요구하는 parent 값(이 앱의 도메인).
 * 원본 사이트로 이동시키는 로고·제목 링크는 iframe sandbox로 막고, 여기서는 관련 영상 등 군더더기만 줄인다.
 */
export function embedUrl(v: Video, opts: { hostname: string; start?: number; autoplay?: boolean }): string {
  const start = Math.max(0, Math.floor(opts.start ?? v.start ?? 0));
  const auto = opts.autoplay !== false;
  switch (v.provider) {
    case "youtube": {
      const p = new URLSearchParams({ playsinline: "1", rel: "0", modestbranding: "1", iv_load_policy: "3" });
      if (auto) p.set("autoplay", "1");
      if (v.id.startsWith("list:")) {
        p.set("list", v.id.slice(5));
        return `https://www.youtube-nocookie.com/embed/videoseries?${p}`;
      }
      if (start) p.set("start", String(start));
      return `https://www.youtube-nocookie.com/embed/${v.id}?${p}`;
    }
    case "vimeo": {
      const [id, hash] = v.id.split(":");
      const p = new URLSearchParams({ playsinline: "1", dnt: "1", title: "0", byline: "0", portrait: "0" });
      if (hash) p.set("h", hash);
      if (auto) p.set("autoplay", "1");
      return `https://player.vimeo.com/video/${id}?${p}${start ? `#t=${start}s` : ""}`;
    }
    case "dailymotion": {
      const p = new URLSearchParams({ "queue-enable": "false", "ui-logo": "false", "sharing-enable": "false" });
      if (auto) p.set("autoplay", "1");
      if (start) p.set("start", String(start));
      return `https://www.dailymotion.com/embed/video/${v.id}?${p}`;
    }
    case "twitch": {
      const p = new URLSearchParams({ parent: opts.hostname, autoplay: auto ? "true" : "false" });
      if (v.id.startsWith("clip:")) {
        p.set("clip", v.id.slice(5));
        return `https://clips.twitch.tv/embed?${p}`;
      }
      if (v.id.startsWith("ch:")) p.set("channel", v.id.slice(3));
      else {
        p.set("video", v.id);
        if (start) p.set("time", `${Math.floor(start / 3600)}h${Math.floor((start % 3600) / 60)}m${start % 60}s`);
      }
      return `https://player.twitch.tv/?${p}`;
    }
    case "navertv":
      return `https://tv.naver.com/embed/${v.id}?autoPlay=${auto ? "true" : "false"}`;
    case "bilibili": {
      const p = new URLSearchParams({ bvid: v.id, high_quality: "1", danmaku: "0", autoplay: auto ? "1" : "0" });
      if (start) p.set("t", String(start));
      return `https://player.bilibili.com/player.html?${p}`;
    }
    case "tiktok":
      return `https://www.tiktok.com/player/v1/${v.id}?autoplay=${auto ? 1 : 0}&rel=0&music_info=0&description=0`;
    case "instagram": {
      const [kind, code] = v.id.split(":");
      return `https://www.instagram.com/${kind}/${code}/embed/`;
    }
    case "threads": {
      if (v.id.startsWith("t:")) return `https://www.threads.com/t/${v.id.slice(2)}/embed`;
      if (v.id.startsWith("share:")) return v.url; // 공유 주소는 embed가 없어 원래 주소로 풀린 뒤에만 재생됨
      const [user, code] = v.id.split(":");
      return `https://www.threads.com/@${user}/post/${code}/embed`;
    }
    case "threads":
      return v.id.startsWith("share:") ? "Threads 게시물" : `Threads 게시물 ${v.id.split(":").pop()}`;
    case "soop":
      return `https://vod.sooplive.co.kr/player/${v.id}/embed?autoPlay=${auto ? "true" : "false"}&showChat=false`;
    case "facebook":
      // 자동재생은 끔: 아이폰은 소리 있는 자동재생을 막아서, 켜 두면 Facebook 플레이어가 재생 버튼 없이 표지에서 멈춤
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(v.url)}&show_text=false&autoplay=false&allowfullscreen=true${v.vertical ? "&width=360&height=640" : ""}`;
    case "file":
      return start ? `${v.url}#t=${start}` : v.url;
    case "web":
      return v.url;
  }
}

/** iframe sandbox 값. allow-popups / allow-top-navigation 이 없으므로
 *  광고·로고·"YouTube에서 보기" 링크가 새 창을 열거나 이 앱 화면을 다른 곳으로 옮길 수 없다. */
export const PLAYER_SANDBOX = "allow-scripts allow-same-origin allow-presentation";
export const PLAYER_ALLOW = "autoplay; fullscreen; picture-in-picture; encrypted-media";

/** oEmbed로 제목을 알 수 없는 곳의 기본 제목. 예: "Twitch 다시보기 123456789" */
export function defaultTitle(v: Video): string {
  switch (v.provider) {
    case "twitch":
      if (v.id.startsWith("clip:")) return `Twitch 클립 ${v.id.slice(5)}`;
      if (v.id.startsWith("ch:")) return `Twitch ${v.id.slice(3)} 생방송`;
      return `Twitch 다시보기 ${v.id.slice(1)}`;
    case "navertv":
      return `네이버TV ${v.id}`;
    case "bilibili":
      return `Bilibili ${v.id}`;
    case "tiktok":
      return `TikTok 영상 ${v.id}`;
    case "instagram":
      return `Instagram 릴스 ${v.id.split(":")[1]}`;
    case "soop":
      return `SOOP 다시보기 ${v.id}`;
    case "facebook":
      return v.id.startsWith("share:") ? "Facebook 릴스" : `Facebook 영상 ${v.id}`;
    case "file":
    case "web": {
      const u = new URL(v.url);
      const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
      return last ? `${u.hostname} · ${last}` : u.hostname;
    }
    default:
      return v.url; // YouTube·Vimeo·Dailymotion은 oEmbed로 채움
  }
}

/** 서버가 리디렉션을 따라가 원래 주소를 알아낼 단축 주소 도메인 (예: naver.me/xxxx → tv.naver.com/v/…) */
export const SHORTENERS = [
  "naver.me", "vt.tiktok.com", "vm.tiktok.com", "fb.watch", "bit.ly", "han.gl", "t.co", "goo.gl", "tinyurl.com", "url.kr", "me2.do",
];

export function isShortLink(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
    if (SHORTENERS.includes(h)) return true;
    // 앱 공유 전용 주소: 원래 영상 주소로 넘어가는 리디렉션 주소
    // 예: facebook.com/share/r/AbCd/ → facebook.com/reel/123…, instagram.com/share/reel/BAx/ → instagram.com/reel/C1…, threads.com/share/AbCd → threads.com/@사용자/post/…
    return ((h === "facebook.com" || h === "instagram.com" || h === "threads.com" || h === "threads.net") && u.pathname.startsWith("/share/")) || ((h === "threads.com" || h === "threads.net") && u.pathname.startsWith("/t/"));
  } catch {
    return false;
  }
}

/** "web"으로 분류된 주소에 대해, 왜 안 되는지·어떻게 하면 되는지 알려 주는 안내. null이면 일반 안내. */
/**
 * 공유 주소를 푼 결과에 원래 주소에서 알던 것을 이어 붙임.
 * 예: facebook.com/share/r/AbC(릴스) → watch/?v=123 으로 풀려도 릴스였으니 /reel/123 세로 화면으로.
 */
export function mergeResolved(orig: Video, real: Video): Video {
  if (orig.provider === "facebook" && orig.vertical && real.provider === "facebook" && !real.vertical && /^\d+$/.test(real.id)) {
    return { ...real, url: `https://www.facebook.com/reel/${real.id}/`, vertical: true, start: orig.start || real.start };
  }
  return { ...real, start: orig.start || real.start };
}

export function pageHint(url: string): { title: string; body: string; canTry: boolean } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  const share = "영상 화면에서 [공유] → [링크 복사]로 받은 주소를 붙여 넣어 주세요.";
  if (host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com") {
    return {
      title: "YouTube 영상 주소가 아닙니다",
      body: `홈·채널·검색 화면 주소는 열 수 없습니다(YouTube가 다른 사이트 안에서 보이는 것을 막음). ${share}\n예: https://youtu.be/dQw4w9WgXcQ`,
      canTry: false,
    };
  }
  if (host === "chzzk.naver.com") {
    return { title: "치지직은 아직 내장 재생을 지원하지 않습니다", body: "치지직이 외부 사이트 재생용 플레이어를 제공하지 않아 열 수 없습니다.", canTry: false };
  }
  if (host === "tv.naver.com") {
    return { title: "네이버TV 영상 주소가 아닙니다", body: `tv.naver.com/v/숫자 형식의 영상 주소만 재생됩니다. ${share}`, canTry: false };
  }
  if (host === "instagram.com" && u.pathname.startsWith("/share/")) {
    return { title: "Instagram 공유 주소를 열지 못했습니다", body: `원래 영상 주소로 바꾸지 못했습니다. 잠시 뒤 다시 시도하거나, 릴스 화면에서 [공유] → [링크 복사]로 받은 주소를 붙여 넣어 주세요.`, canTry: false };
  }
  if (host === "threads.com" || host === "threads.net") {
    return { title: "Threads 게시물 주소가 아닙니다", body: `프로필·홈 화면 주소는 열 수 없습니다. ${share}\n예: https://www.threads.com/@사용자/post/게시물코드`, canTry: false };
  }
  if (host === "tiktok.com" || host === "instagram.com" || host === "facebook.com" || host === "twitch.tv" || host === "vimeo.com" || host === "dailymotion.com") {
    return { title: "영상 한 편의 주소가 아닙니다", body: `프로필·홈 화면 주소는 열 수 없습니다. ${share}`, canTry: false };
  }
  if (/(^|\.)(netflix\.com|tving\.com|wavve\.com|coupangplay\.com|disneyplus\.com|watcha\.com|primevideo\.com|laftel\.net)$/.test(host)) {
    return { title: "유료 OTT는 재생할 수 없습니다", body: "넷플릭스·티빙·웨이브·쿠팡플레이 등은 저작권 보호(DRM)로 다른 사이트 안에서 재생되지 않습니다.", canTry: false };
  }
  return null;
}

/** 다른 사람에게 보낼 주소: 원본 사이트 주소 + 시작 위치. 받는 사람이 VidBox가 없어도 열린다.
 *  예: YouTube 1:30부터 → https://youtu.be/dQw4w9WgXcQ?t=90 */
export function shareUrl(url: string, start = 0): string {
  const v = parseVideoUrl(url);
  const t = Math.max(0, Math.floor(start));
  if (!v) return url;
  if (v.provider === "youtube" && !v.id.startsWith("list:")) {
    return v.vertical ? v.url : `https://youtu.be/${v.id}${t ? `?t=${t}` : ""}`;
  }
  if (!t) return v.url;
  switch (v.provider) {
    case "vimeo":
    case "file":
      return `${v.url}#t=${t}s`;
    case "dailymotion":
      return `${v.url}?start=${t}`;
    case "twitch":
      return v.id.startsWith("v") ? `${v.url}?t=${Math.floor(t / 3600)}h${Math.floor((t % 3600) / 60)}m${t % 60}s` : v.url;
    default:
      return v.url;
  }
}
