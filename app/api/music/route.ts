import { NextRequest, NextResponse } from "next/server";
import { COUNTRIES, ENTITIES, normalize, type Country, type Entity, type MusicItem } from "@/lib/music";

// 브라우저에서 itunes.apple.com을 직접 호출하면 CORS/네트워크 정책에 막힐 수 있어 서버에서 중계한다.
// GET /api/music?mode=search&term=아이유&entity=song&country=kr&limit=50
// GET /api/music?mode=lookup&id=123&entity=song&country=kr   (아티스트 인기곡 / 앨범 수록곡)
const BASE = "https://itunes.apple.com";
const TIMEOUT_MS = 10_000;
const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { expires: number; items: MusicItem[] }>();

function bad(message: string) {
  return NextResponse.json({ error: "bad_request", message }, { status: 400 });
}

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const mode = p.get("mode") ?? "search";
  const country = (p.get("country") ?? "kr") as Country;
  if (!COUNTRIES.includes(country)) return bad("지원하지 않는 국가입니다.");

  // lang은 en_us / ja_jp만 공식 지원 (ko_kr 등 미지원 값은 빈 결과의 원인이 될 수 있어 생략)
  const q = new URLSearchParams({ country });
  let path: string;

  if (mode === "search") {
    const term = p.get("term")?.trim() ?? "";
    if (!term) return bad("검색어를 입력해주세요.");
    if (term.length > 100) return bad("검색어는 100자 이내로 입력해주세요.");
    const entity = (p.get("entity") ?? "song") as Entity;
    if (!ENTITIES.includes(entity)) return bad("검색 대상이 올바르지 않습니다.");
    const limit = Math.min(Math.max(Number(p.get("limit") ?? "50") || 50, 1), 200);
    q.set("term", term);
    q.set("media", entity === "musicVideo" ? "musicVideo" : "music");
    q.set("entity", entity);
    q.set("limit", String(limit));
    const attribute = p.get("attribute");
    if (attribute === "artistTerm" || attribute === "songTerm" || attribute === "albumTerm") {
      q.set("attribute", attribute);
    }
    path = "/search";
  } else if (mode === "lookup") {
    const id = p.get("id") ?? "";
    if (!/^\d{1,15}$/.test(id)) return bad("id가 올바르지 않습니다.");
    q.set("id", id);
    q.set("entity", p.get("entity") === "album" ? "album" : "song");
    q.set("limit", "50");
    path = "/lookup";
  } else {
    return bad("mode는 search 또는 lookup이어야 합니다.");
  }

  const key = `${path}?${q}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) {
    return NextResponse.json({ items: hit.items }, { headers: { "x-cache": "hit" } });
  }

  try {
    const res = await fetch(`${BASE}${key}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`[music] upstream ${res.status}`);
      return NextResponse.json(
        { error: "upstream_unavailable", message: "Apple 검색 서비스가 응답하지 않습니다. 잠시 후 다시 시도해주세요." },
        { status: 503 },
      );
    }
    const text = await res.text();
    let body: { resultCount?: number; results?: unknown[] } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      console.error(`[music] non-JSON upstream body: ${text.slice(0, 200)}`);
    }
    const diag = p.get("diag");
    if (diag) console.log(`[music] client diag: ${diag.slice(0, 300)} | ua=${request.headers.get("user-agent")?.slice(0, 120)}`);
    console.log(`[music] ${path} ${q.get("term") ?? q.get("id")} -> ${res.status}, resultCount=${body?.resultCount}`);
    const items = (Array.isArray(body?.results) ? body.results : [])
      .map(normalize)
      .filter((x: MusicItem | null): x is MusicItem => !!x && !!x.id);
    if (!items.length && country !== "us") {
      // 진단: 국가 스토어 문제인지 확인하기 위해 us 스토어 결과 수만 로그로 남김
      const probe = new URLSearchParams(q);
      probe.set("country", "us");
      const pr = await fetch(`${BASE}${path}?${probe}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" }).catch(() => null);
      const pb = pr ? await pr.json().catch(() => null) : null;
      console.log(`[music] probe country=us -> ${pr?.status}, resultCount=${pb?.resultCount}`);
    }
    if (items.length) cache.set(key, { expires: Date.now() + TTL_MS, items }); // 빈 결과는 캐시하지 않음
    if (cache.size > 300) {
      const now = Date.now();
      for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
    }
    return NextResponse.json({ items }, { headers: { "x-cache": "miss" } });
  } catch (error) {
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
