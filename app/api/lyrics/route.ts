import { NextRequest, NextResponse } from "next/server";
import { COUNTRIES, catalogCountry, type Country, type MusicItem } from "@/lib/music";
import { checkStorefront, itunes, localize, parseStorefront } from "@/lib/itunes";
import { retryQueries } from "@/lib/lyrics";

// 가사 한 구절로 곡 찾기
// GET /api/lyrics?q=이 밤 그날의 반딧불을&country=kr
// 1) Genius 검색 API(가사 본문까지 검색)로 후보 곡을 찾고
// 2) 후보마다 Apple 카탈로그에서 같은 곡을 찾아 + 담기 / ▶ Apple Music 재생이 가능하게 한다.
// 토큰: Vercel 환경변수 GENIUS_ACCESS_TOKEN (genius.com/api-clients 의 Client Access Token)
const GENIUS = "https://api.genius.com";
const TIMEOUT_MS = 10_000;
const MAX_CANDIDATES = 8;
const TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { expires: number; body: unknown }>();

interface GeniusSong {
  id: number;
  title: string;
  full_title: string;
  url: string;
  primary_artist?: { name: string };
}
export interface LyricsCandidate {
  title: string;
  artist: string;
  geniusUrl: string;
}

/** "IU (아이유)" → ["IU", "아이유"], "밤편지 (Through the Night)" → ["밤편지", "Through the Night"] */
function variants(name: string): string[] {
  const base = name.replace(/\s*[(\[].*?[)\]]\s*/g, " ").replace(/\s+/g, " ").trim();
  const inner = [...name.matchAll(/[(\[]([^)\]]+)[)\]]/g)]
    .map((m) => m[1].trim())
    .filter((v) => !/^(feat\.?|ft\.?|prod\.?|with)\b/i.test(v));
  return [...new Set([base, ...inner].filter(Boolean))];
}

/** Genius 결과를 원곡 제목/아티스트로 정리. 번역·로마자 표기 페이지("Genius Romanizations")는 원곡 정보로 되돌린다 */
function toCandidate(song: GeniusSong): LyricsCandidate | null {
  let artist = song.primary_artist?.name ?? "";
  let title = song.title;
  if (/^genius\b/i.test(artist)) {
    const m = song.title.match(/^(.+?)\s+-\s+(.+)$/);
    if (!m) return null;
    artist = m[1];
    title = m[2];
  }
  title = title.replace(/\s*\((Romanized|English Translation|Translation|Japanese Translation|[^)]*번역)\)\s*$/i, "").trim();
  if (!title || !artist) return null;
  return { title, artist, geniusUrl: song.url };
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.'’\-_,&]/g, "");

/** 후보 곡을 Apple 카탈로그에서 찾는다. 아티스트가 맞는 결과만 채택해 엉뚱한 곡이 붙지 않게 한다 */
async function findOnApple(c: LyricsCandidate, store: string): Promise<MusicItem | null> {
  const titles = variants(c.title);
  const artists = variants(c.artist);
  const artistKeys = artists.map(norm);
  for (const t of titles) {
    const q = new URLSearchParams({ country: store, term: `${t} ${artists[0]}`, media: "music", entity: "song", limit: "10" });
    const found = await itunes("/search", q).catch(() => []);
    const hit = found.find((x) => artistKeys.some((k) => norm(x.artist).includes(k) || k.includes(norm(x.artist))));
    if (hit) return hit;
  }
  return null;
}

type Hit = { type: string; result: GeniusSong };

class GeniusError extends Error {
  constructor(public status: number) {
    super(`genius ${status}`);
  }
}

async function geniusSearch(q: string, token: string): Promise<LyricsCandidate[]> {
  const res = await fetch(`${GENIUS}/search?${new URLSearchParams({ q, per_page: "20" })}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new GeniusError(res.status);
  const body = (await res.json()) as { response?: { hits?: Hit[] } };
  const seen = new Set<string>();
  const candidates: LyricsCandidate[] = [];
  for (const h of body.response?.hits ?? []) {
    if (h.type !== "song") continue;
    const c = toCandidate(h.result);
    if (!c) continue;
    const k = norm(`${variants(c.artist)[0]}|${variants(c.title)[0]}`);
    if (seen.has(k)) continue;
    seen.add(k);
    candidates.push(c);
    if (candidates.length >= MAX_CANDIDATES) break;
  }
  return candidates;
}

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const q = p.get("q")?.trim() ?? "";
  const country = (p.get("country") ?? "kr") as Country;
  if (!q) return NextResponse.json({ error: "bad_request", message: "가사 한 구절을 입력해주세요." }, { status: 400 });
  if (q.length > 200) return NextResponse.json({ error: "bad_request", message: "가사는 200자 이내로 입력해주세요." }, { status: 400 });
  if (!COUNTRIES.includes(country)) return NextResponse.json({ error: "bad_request", message: "지원하지 않는 국가입니다." }, { status: 400 });

  const token = process.env.GENIUS_ACCESS_TOKEN?.trim();
  if (!token) {
    console.error("[lyrics] GENIUS_ACCESS_TOKEN not set");
    return NextResponse.json(
      { error: "not_configured", message: "가사 검색이 아직 설정되지 않았습니다. 관리자에게 Genius 토큰 등록을 요청해주세요." },
      { status: 503 },
    );
  }

  const storefront = parseStorefront(p.get("storefront"), country);
  const key = `${country}:${storefront ?? ""}:${q}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });

  try {
    let candidates = await geniusSearch(q, token);
    let retriedWith: string | null = null;
    if (!candidates.length) {
      for (const alt of retryQueries(q)) {
        candidates = await geniusSearch(alt, token);
        if (candidates.length) {
          retriedWith = alt;
          break;
        }
      }
    }

    const store = catalogCountry(country);
    const matched = await Promise.all(candidates.map((c) => findOnApple(c, store)));
    const ids = new Set<number>();
    const found: MusicItem[] = [];
    const missing: LyricsCandidate[] = [];
    candidates.forEach((c, i) => {
      const m = matched[i];
      if (m && !ids.has(m.id)) {
        ids.add(m.id);
        found.push({ ...m, lyricsUrl: c.geniusUrl });
      } else if (!m) {
        missing.push(c);
      }
    });
    let items = store !== country && found.length ? await localize(found, country) : found;
    if (storefront && items.length) items = await checkStorefront(items, storefront);
    console.log(`[lyrics] -> genius ${candidates.length}, apple ${items.length}${retriedWith ? " (재검색으로 찾음)" : ""}`);
    const out = { items, missing, retriedWith };
    if (candidates.length) cache.set(key, { expires: Date.now() + TTL_MS, body: out });
    return NextResponse.json(out);
  } catch (error) {
    if (error instanceof GeniusError) {
      console.error(`[lyrics] genius ${error.status}`);
      return NextResponse.json(
        { error: "upstream_unavailable", message: error.status === 401 ? "가사 검색 토큰이 올바르지 않습니다." : "가사 검색 서비스가 응답하지 않습니다." },
        { status: 503 },
      );
    }
    console.error("[lyrics] failed:", error);
    return NextResponse.json({ error: "network_error", message: "가사 검색 중 오류가 발생했습니다. 다시 시도해주세요." }, { status: 504 });
  }
}
