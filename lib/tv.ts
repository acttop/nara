// TV 다시보기 찾기: TMDB 연동 공용 유틸
import { EnvHttpProxyAgent, fetch as undiciFetch } from "undici";

// 시청처 정보는 TMDB Watch Providers(JustWatch 제공) 한국(KR) 기준이다.

export const TMDB_BASE = "https://api.themoviedb.org/3";
export const TMDB_IMG = "https://image.tmdb.org/t/p";

export type ShowSummary = {
  id: number;
  name: string;
  originalName: string;
  firstAirDate: string | null;
  poster: string | null;
  overview: string;
};

export type Credit = ShowSummary & { role: string; episodes: number; guest: boolean };

export type PersonResult = {
  id: number;
  name: string;
  profile: string | null;
  department: string | null;
  credits: Credit[];
};

export type Provider = {
  id: number;
  name: string;
  logo: string | null;
  type: "flatrate" | "free" | "ads" | "rent" | "buy";
  url: string;
};

export type ShowDetail = ShowSummary & {
  networks: string[];
  homepage: string | null;
  status: string;
  lastEpisode: { season: number; episode: number; airDate: string; name: string } | null;
  nextEpisode: { episode: number; airDate: string } | null;
  providers: Provider[];
  tmdbWatchLink: string | null;
  cast: CastMember[];
};

export type CastMember = {
  id: number;
  name: string;
  profile: string | null;
  episodes: number;
  former: boolean; // 하차(전 멤버) 여부
};

// 서비스별 검색 페이지 (TMDB는 서비스별 직접 링크를 주지 않으므로 검색 결과로 연결)
const PROVIDER_SEARCH: Record<number, (q: string) => string> = {
  356: (q) => `https://www.wavve.com/search?searchWord=${q}`, // wavve
  1883: (q) => `https://www.tving.com/search?keyword=${q}`, // TVING
  97: (q) => `https://watcha.com/search?query=${q}`, // Watcha
  8: (q) => `https://www.netflix.com/search?q=${q}`, // Netflix
  1796: (q) => `https://www.netflix.com/search?q=${q}`, // Netflix (광고형)
  337: (q) => `https://www.disneyplus.com/search?q=${q}`, // Disney+
  3: (q) => `https://play.google.com/store/search?q=${q}&c=movies`, // Google Play
};

export function providerUrl(id: number, showName: string, fallback: string | null): string {
  const q = encodeURIComponent(showName);
  const fn = PROVIDER_SEARCH[id];
  return fn ? fn(q) : fallback ?? `https://www.google.com/search?q=${q}+다시보기`;
}

// 띄어쓰기·대소문자 무시 비교 ("유 재석" == "유재석")
export function norm(v: string): string {
  return v.replace(/\s+/g, "").toLowerCase();
}

export function img(path: string | null | undefined, size = "w342"): string | null {
  return path ? `${TMDB_IMG}/${size}${path}` : null;
}

// 사내망 등 HTTPS 프록시 환경 지원 (Node 내장 fetch는 HTTPS_PROXY를 읽지 않음)
const dispatcher =
  process.env.HTTPS_PROXY || process.env.https_proxy ? new EnvHttpProxyAgent() : undefined;

// 동일 요청 반복 시 TMDB 호출을 줄이는 짧은 인메모리 캐시 (10분)
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { expires: number; body: unknown }>();

export async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const token = process.env.TMDB_READ_TOKEN?.trim();
  if (!token) throw new Error("TMDB_READ_TOKEN이 설정되지 않았습니다.");
  const url = new URL(TMDB_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.body as T;

  const res = await undiciFetch(url, {
    headers: { Authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
    dispatcher,
  });
  if (!res.ok) throw new Error(`TMDB 응답 오류 (${res.status})`);
  const body = (await res.json()) as T;
  if (cache.size > 500) cache.clear();
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, body });
  return body;
}
