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
  unavailable?: boolean; // 선택한 국가의 Apple Music에서 제공되지 않음
  unverified?: boolean; // 현지 카탈로그 확인 실패: 곡 링크 대신 검색으로 연다
  lyricsUrl?: string; // 가사 검색으로 찾은 경우 Genius 가사 페이지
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

/**
 * 검색에 쓸 카탈로그 국가.
 * iTunes Search API는 한국(kr) 스토어로 조회하면 결과가 0건으로 돌아온다(2026-11 운영 로그로 확인:
 * 같은 "아이유" 검색이 kr 0건 / us 100건). 그래서 kr은 us 카탈로그로 검색하고 링크만 한국 Apple Music으로 바꾼다.
 */
export function catalogCountry(country: string): string {
  return country === "kr" ? "us" : country;
}

/** Apple Music 링크의 국가 경로를 바꾼다 (곡·앨범 ID는 국가 공통) */
export function localizeUrl(url: string | undefined, country: string): string | undefined {
  if (!url) return url;
  return url.replace(/(music|itunes)\.apple\.com\/[a-z]{2}\//, `music.apple.com/${country}/`);
}

/** Apple Music 앱으로 바로 열리도록 app=music 힌트를 붙인 링크 (iOS/macOS에서 앱 실행) */
export function appleMusicAppUrl(url?: string): string | undefined {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.searchParams.delete("uo");
    u.searchParams.set("app", "music");
    return u.toString();
  } catch {
    return url;
  }
}

/* ── 재생 앱 선택 ─────────────────────────────────────────
 * Apple Music은 곡 ID로 정확한 곡을 열고, 나머지 앱은 "제목 + 아티스트" 검색 화면을 연다.
 * app: 링크를 누르면 설치된 앱으로 바로 열리는지(유니버설 링크, 2026-12 각 도메인의
 *      apple-app-site-association으로 확인). false면 모바일 웹에서 열린다.
 */
interface PlayerDef {
  label: string;
  app: boolean;
  search: (q: string, country: string) => string;
}
export const PLAYERS = {
  apple: { label: "Apple Music", app: true, search: (q: string, c: string) => `https://music.apple.com/${c}/search?term=${q}` },
  // 곡 ID 링크가 "항목을 사용할 수 없음"으로 막힐 때: 같은 곡을 한국 카탈로그 검색으로 찾는다
  appleSearch: { label: "Apple Music (검색)", app: true, search: (q: string, c: string) => `https://music.apple.com/${c}/search?term=${q}` },
  youtube: { label: "YouTube Music", app: true, search: (q: string) => `https://music.youtube.com/search?q=${q}` },
  spotify: { label: "Spotify", app: true, search: (q: string) => `https://open.spotify.com/search/${q}` },
  melon: { label: "멜론", app: true, search: (q: string) => `https://m.app.melon.com/search/searchMcom.htm?s=${q}` },
  vibe: { label: "VIBE", app: true, search: (q: string) => `https://vibe.naver.com/search?query=${q}` },
  genie: { label: "지니", app: false, search: (q: string) => `https://www.genie.co.kr/search/searchMain?query=${q}` },
  flo: { label: "FLO", app: false, search: (q: string) => `https://www.music-flo.com/search/all?keyword=${q}` },
  bugs: { label: "벅스", app: false, search: (q: string) => `https://music.bugs.co.kr/search/integrated?q=${q}` },
};
const PLAYER_DEFS: Record<Player, PlayerDef> = PLAYERS;
export type Player = keyof typeof PLAYERS;
export const PLAYER_KEYS = Object.keys(PLAYERS) as Player[];

/** 검색어: 제목의 괄호(feat./영문 병기 등)를 빼고 아티스트를 붙인다. "밤편지 (feat. X)" + "아이유" → "밤편지 아이유" */
export function searchTerm(it: Pick<MusicItem, "title" | "artist" | "type">): string {
  const title = it.title.replace(/\s*[(\[].*?[)\]]\s*/g, " ").replace(/\s+-\s+(EP|Single)$/i, "").trim() || it.title;
  return it.type === "artist" ? it.artist : `${title} ${it.artist}`.trim();
}

/** 선택한 앱에서 이 곡을 여는 링크. Apple Music에 없는 곡(unavailable)도 다른 앱에서는 검색으로 연다 */
/**
 * storefront: 사용자의 Apple Music 계정 국가. 계정 국가와 링크 국가(/kr/ 등)가 다르면
 * Apple Music 앱이 "항목을 사용할 수 없음 · 국가 또는 지역에서 사용할 수 없습니다"를 띄운다(2026-12 확인).
 * unavailable은 country 카탈로그 기준이므로 계정 국가가 다르면 숨기지 않는다.
 */
export function playerUrl(player: Player, it: MusicItem, country: string, storefront: string = country): string | undefined {
  if (player === "apple") {
    if (it.unavailable && storefront === country) return undefined;
    if (it.unverified || !it.url) return PLAYER_DEFS.apple.search(encodeURIComponent(searchTerm(it)), storefront);
    return appleMusicAppUrl(localizeUrl(it.url, storefront));
  }
  if (player === "appleSearch") return PLAYER_DEFS.appleSearch.search(encodeURIComponent(searchTerm(it)), storefront);
  return PLAYER_DEFS[player].search(encodeURIComponent(searchTerm(it)), country);
}

export function playerSearchUrl(player: Player, term: string, country: string): string {
  return PLAYER_DEFS[player].search(encodeURIComponent(term), country);
}
