import { NextRequest, NextResponse } from "next/server";
import { COUNTRIES, ENTITIES, catalogCountry, localizeUrl, normalize, type Country, type Entity, type MusicItem } from "@/lib/music";

// 브라우저에서 itunes.apple.com을 직접 호출하면 iOS Safari에서 차단되므로 서버에서 중계한다.
// GET /api/music?mode=search&term=아이유&entity=song&country=kr&limit=50
// GET /api/music?mode=lookup&id=123&entity=song&country=kr   (아티스트 인기곡 / 앨범 수록곡)
//
// 한국(kr) 처리 (2026-11 Vercel 빌드 환경에서 확인):
// - search는 country=kr이면 0건 → us 카탈로그로 검색
// - ID 지정 lookup은 country=kr이 정상 동작하며 한글 제목을 돌려줌 (단, 앨범 수록곡 lookup은 kr에서 앨범만 반환) ("Through the Night / IU" → "밤편지 / 아이유")
// → us로 검색한 뒤 결과 ID를 kr로 다시 조회해 한글 제목·한국 링크로 덮어쓰고, kr에 없는 항목은 표시한다.
const BASE = "https://itunes.apple.com";
const TIMEOUT_MS = 10_000;
const TTL_MS = 10 * 60 * 1000;
const LOOKUP_CHUNK = 100;
const cache = new Map<string, { expires: number; items: MusicItem[] }>();

function bad(message: string) {
  return NextResponse.json({ error: "bad_request", message }, { status: 400 });
}

async function itunes(path: string, q: URLSearchParams): Promise<MusicItem[]> {
  const res = await fetch(`${BASE}${path}?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new UpstreamError(res.status);
  const body = (await res.json().catch(() => null)) as { results?: unknown[] } | null;
  return (Array.isArray(body?.results) ? body.results : [])
    .map(normalize)
    .filter((x): x is MusicItem => !!x && !!x.id);
}

class UpstreamError extends Error {
  constructor(public status: number) {
    super(`upstream ${status}`);
  }
}

const idOf = (x: MusicItem) => (x.type === "album" ? x.albumId : x.type === "artist" ? x.artistId : x.id);

/** us 카탈로그 결과를 해당 국가 카탈로그로 다시 조회해 현지 제목/링크로 덮어쓴다 */
async function localize(items: MusicItem[], country: Country): Promise<MusicItem[]> {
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

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const mode = p.get("mode") ?? "search";
  const country = (p.get("country") ?? "kr") as Country;
  if (!COUNTRIES.includes(country)) return bad("지원하지 않는 국가입니다.");

  let path: string;
  let q: URLSearchParams;

  if (mode === "search") {
    const term = p.get("term")?.trim() ?? "";
    if (!term) return bad("검색어를 입력해주세요.");
    if (term.length > 100) return bad("검색어는 100자 이내로 입력해주세요.");
    const entity = (p.get("entity") ?? "song") as Entity;
    if (!ENTITIES.includes(entity)) return bad("검색 대상이 올바르지 않습니다.");
    const limit = Math.min(Math.max(Number(p.get("limit") ?? "50") || 50, 1), 200);
    q = new URLSearchParams({
      country: catalogCountry(country),
      term,
      media: entity === "musicVideo" ? "musicVideo" : "music",
      entity,
      limit: String(limit),
    });
    const attribute = p.get("attribute");
    if (attribute === "artistTerm" || attribute === "songTerm" || attribute === "albumTerm") {
      q.set("attribute", attribute);
    }
    path = "/search";
  } else if (mode === "lookup") {
    const id = p.get("id") ?? "";
    if (!/^\d{1,15}$/.test(id)) return bad("id가 올바르지 않습니다.");
    // kr 앨범 lookup은 수록곡 없이 앨범 1건만 돌려준다(2026-11 확인) → 검색과 같이 us로 조회 후 현지화
    q = new URLSearchParams({ country: catalogCountry(country), id, entity: p.get("entity") === "album" ? "album" : "song", limit: "50" });
    path = "/lookup";
  } else {
    return bad("mode는 search 또는 lookup이어야 합니다.");
  }

  const key = `${country}:${path}?${q}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) {
    return NextResponse.json({ items: hit.items }, { headers: { "x-cache": "hit" } });
  }

  try {
    let items = await itunes(path, q);
    // lookup 결과의 첫 항목은 조회 대상(앨범/아티스트) 자신이므로 곡만 남긴다
    if (path === "/lookup" && q.get("entity") === "song") items = items.filter((x) => x.type === "song" || x.type === "video");
    if (q.get("country") !== country && items.length) {
      items = await localize(items, country);
    }
    console.log(`[music] ${path} ${q.get("term") ?? q.get("id")} (${country}) -> ${items.length}`);
    if (items.length) cache.set(key, { expires: Date.now() + TTL_MS, items }); // 빈 결과는 캐시하지 않음
    if (cache.size > 300) {
      const now = Date.now();
      for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
    }
    return NextResponse.json({ items }, { headers: { "x-cache": "miss" } });
  } catch (error) {
    if (error instanceof UpstreamError) {
      console.error(`[music] upstream ${error.status}`);
      return NextResponse.json(
        { error: "upstream_unavailable", message: "Apple 검색 서비스가 응답하지 않습니다. 잠시 후 다시 시도해주세요." },
        { status: 503 },
      );
    }
    const timeout = error instanceof DOMException && error.name === "TimeoutError";
    console.error("[music] request failed:", error);
    return NextResponse.json(
      {
        error: timeout ? "timeout" : "network_error",
        message: timeout ? "응답이 지연되고 있습니다. 다시 시도해주세요." : "Apple 검색 서비스에 연결할 수 없습니다.",
      },
      { status: 504 },
    );
  }
}
