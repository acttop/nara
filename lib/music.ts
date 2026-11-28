// Apple 공개 검색 API(iTunes Search API) 응답을 화면용 공통 형태로 정규화한다.
// 문서: https://performance-partners.apple.com/search-api (인증 키 불필요)

export const ENTITIES = ["song", "album", "musicArtist", "musicVideo"] as const;
export type Entity = (typeof ENTITIES)[number];

export const COUNTRIES = ["kr", "us", "jp", "gb"] as const;
export type Country = (typeof COUNTRIES)[number];

export type ItemType = "song" | "album" | "artist" | "video";

export interface MusicItem {
  id: number;
  type: ItemType;
  title: string;
  artist: string;
  artistId?: number;
  album?: string;
  albumId?: number;
  artwork?: string; // 300x300
  previewUrl?: string;
  url?: string; // Apple Music 링크
  genre?: string;
  releaseDate?: string; // YYYY-MM-DD
  durationMs?: number;
  trackCount?: number;
  explicit?: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function normalize(raw: any): MusicItem | null {
  if (!raw || typeof raw !== "object") return null;
  const artwork =
    typeof raw.artworkUrl100 === "string"
      ? raw.artworkUrl100.replace(/\/\d+x\d+bb\./, "/300x300bb.")
      : undefined;
  const releaseDate =
    typeof raw.releaseDate === "string" ? raw.releaseDate.slice(0, 10) : undefined;

  if (raw.wrapperType === "artist") {
    return {
      id: raw.artistId,
      type: "artist",
      title: raw.artistName,
      artist: raw.artistName,
      artistId: raw.artistId,
      url: raw.artistLinkUrl ?? raw.artistViewUrl,
      genre: raw.primaryGenreName,
    };
  }
  if (raw.wrapperType === "collection") {
    return {
      id: raw.collectionId,
      type: "album",
      title: raw.collectionName,
      artist: raw.artistName,
      artistId: raw.artistId,
      album: raw.collectionName,
      albumId: raw.collectionId,
      artwork,
      url: raw.collectionViewUrl,
      genre: raw.primaryGenreName,
      releaseDate,
      trackCount: raw.trackCount,
      explicit: raw.collectionExplicitness === "explicit",
    };
  }
  if (raw.wrapperType === "track") {
    return {
      id: raw.trackId,
      type: raw.kind === "music-video" ? "video" : "song",
      title: raw.trackName,
      artist: raw.artistName,
      artistId: raw.artistId,
      album: raw.collectionName,
      albumId: raw.collectionId,
      artwork,
      previewUrl: raw.previewUrl,
      url: raw.trackViewUrl,
      genre: raw.primaryGenreName,
      releaseDate,
      durationMs: raw.trackTimeMillis,
      explicit: raw.trackExplicitness === "explicit",
    };
  }
  return null;
}

export function formatDuration(ms?: number): string {
  if (!ms) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Apple Music 웹 검색 링크 (플레이리스트 등 공개 API가 다루지 않는 항목용) */
export function appleMusicSearchUrl(term: string, country: string): string {
  return `https://music.apple.com/${country}/search?term=${encodeURIComponent(term)}`;
}

/** 화면 파라미터(mode/term/entity/id/attribute/country/limit)를 iTunes API URL로 변환 */
export function itunesUrl(p: Record<string, string>): string {
  const q = new URLSearchParams({ country: p.country ?? "kr" });
  if (p.mode === "lookup") {
    q.set("id", p.id);
    q.set("entity", p.entity === "album" ? "album" : "song");
    q.set("limit", "50");
    return `https://itunes.apple.com/lookup?${q}`;
  }
  q.set("term", p.term);
  q.set("media", p.entity === "musicVideo" ? "musicVideo" : "music");
  q.set("entity", p.entity ?? "song");
  q.set("limit", p.limit ?? "50");
  if (p.attribute) q.set("attribute", p.attribute);
  return `https://itunes.apple.com/search?${q}`;
}

/**
 * 브라우저에서 iTunes API를 공식 지원 JSONP(callback 파라미터)로 호출한다.
 * 서버(Vercel)에서 호출하면 Apple이 200 + 0건을 돌려주는 현상이 있어 사용자 기기 조회를 기본으로 쓴다.
 */
let jsonpSeq = 0;
export function itunesJsonp(url: string, timeoutMs = 10_000): Promise<MusicItem[]> {
  return new Promise((resolve, reject) => {
    const name = `__itunes_cb_${Date.now()}_${jsonpSeq++}`;
    const script = document.createElement("script");
    const w = window as unknown as Record<string, unknown>;
    const cleanup = () => {
      clearTimeout(timer);
      delete w[name];
      script.remove();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timeout"));
    }, timeoutMs);
    w[name] = (body: { results?: unknown[] }) => {
      cleanup();
      const items = (Array.isArray(body?.results) ? body.results : [])
        .map(normalize)
        .filter((x): x is MusicItem => !!x && !!x.id);
      resolve(items);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("network"));
    };
    script.src = `${url}&callback=${name}`;
    document.head.appendChild(script);
  });
}
