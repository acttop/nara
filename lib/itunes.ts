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
    try {
      for (const x of await itunes("/lookup", q)) {
        const id = idOf(x);
        if (id) local.set(id, x);
      }
    } catch (e) {
      // 현지화 실패 시 us 결과라도 보여준다
      console.error("[music] localize lookup failed:", e);
      return items.map((x) => ({ ...x, url: localizeUrl(x.url, country) }));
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
