import { NextRequest, NextResponse } from "next/server";
import { kakaoSearch, type KakaoCategory } from "@/lib/kakao";
import { mockSearch } from "@/lib/mock";
import { TtlCache, UpstreamError, checkAccess, isMock, jsonError, parseCoord } from "@/lib/server";
import type { PlaceCandidate } from "@/lib/types";

const cache = new TtlCache<PlaceCandidate[]>(60_000);

/**
 * GET /api/search?q=국밥&lat=37.56&lng=126.97&radius=1000&type=FD6
 * q 생략 시 주변 음식점(카페) 전체를 거리순으로 반환
 */
export async function GET(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 50);
  const lat = parseCoord(sp.get("lat"), -90, 90);
  const lng = parseCoord(sp.get("lng"), -180, 180);
  const radius = Number(sp.get("radius") ?? "1000");
  const typeRaw = sp.get("type") ?? "FD6";
  const category: KakaoCategory = typeRaw === "CE7" ? "CE7" : typeRaw === "all" ? "" : "FD6";

  if (!q && (lat == null || lng == null)) {
    return jsonError(400, "bad_request", "검색어 또는 현재 위치가 필요합니다.");
  }
  if (!Number.isFinite(radius) || radius < 100 || radius > 20000) {
    return jsonError(400, "bad_request", "radius는 100~20000(m) 사이여야 합니다.");
  }

  if (isMock()) return NextResponse.json({ items: mockSearch(q, lat, lng), source: "mock" });

  // 위치는 소수 4자리(약 10m)로 묶어서 캐시
  const key = [q, lat?.toFixed(4), lng?.toFixed(4), radius, category].join("|");
  const cached = cache.get(key);
  if (cached) return NextResponse.json({ items: cached, source: "kakao" });

  try {
    const items = await kakaoSearch({
      query: q,
      lat,
      lng,
      radius,
      category: q ? (category || "") : category || "FD6",
    });
    cache.set(key, items);
    return NextResponse.json({ items, source: "kakao" });
  } catch (e) {
    console.error("[search]", e);
    const msg =
      e instanceof UpstreamError && e.hint
        ? e.hint // 업체 응답 기반 안내 (키 값 마스킹됨)
        : e instanceof UpstreamError && e.status === 500
          ? "서버에 카카오 API 키가 설정되지 않았습니다."
          : "카카오 검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
    return jsonError(502, "upstream_error", msg);
  }
}
