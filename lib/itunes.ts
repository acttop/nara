// 서버 전용: iTunes Search API 호출과 한국(kr) 현지화 (app/api/music, app/api/lyrics 공용)
import { localizeUrl, normalize, type Country, type MusicItem } from "./music";

const BASE = "https://itunes.apple.com";
const TIMEOUT_MS = 10_000;
const LOOKUP_CHUNK = 100;

export class UpstreamError extends Error {
  constructor(public status: number) {
    super(`upstream ${status}`);
  }
}

export async function itunes(path: string, q: URLSearchParams): Promise<MusicItem[]> {
  const res = await fetch(`${BASE}${path}?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new UpstreamError(res.status);
  const body = (await res.json().catch(() => null)) as { results?: unknown[] } | null;
  return (Array.isArray(body?.results) ? body.results : [])
    .map(normalize)
    .filter((x): x is MusicItem => !!x && !!x.id);
}

const idOf = (x: MusicItem) => (x.type === "album" ? x.albumId : x.type === "artist" ? x.artistId : x.id);

/** us 카탈로그 결과를 해당 국가 카탈로그로 다시 조회해 현지 제목/링크로 덮어쓴다 */
export async function localize(items: MusicItem[], country: Country): Promise<MusicItem[]> {
  const ids = [...new Set(items.map(idOf).filter(Boolean))] as number[];
  const local = new Map<number, MusicItem>();
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
    const q = new URLSearchParams({ id: ids.slice(i, i + LOOKUP_CHUNK).join(","), country });
    let found: MusicItem[] | null = null;
    for (let attempt = 0; attempt < 2 && !found; attempt++) {
      try {
        found = await itunes("/lookup", q);
      } catch (e) {
        console.error(`[music] localize lookup failed (attempt ${attempt + 1}):`, e);
      }
    }
    if (!found) {
      // 현지 제공 여부를 확인하지 못함: 목록은 보여주되 ▶는 곡 링크 대신 검색으로 연다
      return items.map((x) => ({ ...x, url: localizeUrl(x.url, country), unverified: true }));
    }
    for (const x of found) {
      const id = idOf(x);
      if (id) local.set(id, x);
    }
  }
  const out = items.map((x) => {
    const k = local.get(idOf(x)!);
    if (!k) return { ...x, url: localizeUrl(x.url, country), unavailable: true };
    return {
      ...x,
      title: k.title || x.title,
      artist: k.artist || x.artist,
      album: k.album ?? x.album,
      genre: k.genre ?? x.genre,
      url: k.url ?? localizeUrl(x.url, country),
    };
  });
  // 현지에서 들을 수 없는 항목은 뒤로
  return [...out.filter((x) => !x.unavailable), ...out.filter((x) => x.unavailable)];
}
