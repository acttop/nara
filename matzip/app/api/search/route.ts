import { NextRequest, NextResponse } from "next/server";
import { isInKorea } from "@/lib/geo";
import { googleSearch } from "@/lib/google";
import { kakaoSearch, type KakaoCategory } from "@/lib/kakao";
import { mockGoogleSearch, mockSearch } from "@/lib/mock";
import {
  TtlCache,
  UpstreamError,
  checkAccess,
  googleBudget,
  googleQuotaExceeded,
  isMock,
  jsonError,
  parseCoord,
  withGoogleCalls,
} from "@/lib/server";
import type { PlaceCandidate } from "@/lib/types";

type Result = { items: PlaceCandidate[]; source: "kakao" | "google" | "mock" };
const cache = new TtlCache<Result>(60_000);

/**
 * GET /api/search?q=국밥&lat=37.56&lng=126.97&radius=1000&type=FD6
 * - 국내: 카카오 로컬 (무료)
 * - 해외 좌표이거나, 국내 키워드 검색 결과가 0건이면: Google Places (호출 1회)
 * q 생략 시 주변 음식점(카페) 전체를 거리순으로 반환
 * scope=all: 반경 제한 없이 전국에서 이름 정확도순 ([찾기 → 이름·링크]의 이름 검색)
 * src=google: 카카오를 건너뛰고 Google에서 찾기 ([가볼 곳 → 해외]의 이름 검색. 예: q=에펠탑)
 */
export async function GET(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 50);
  const lat = parseCoord(sp.get("lat"), -90, 90);
  const lng = parseCoord(sp.get("lng"), -180, 180);
  const radius = Number(sp.get("radius") ?? "1000");
  const nationwide = sp.get("scope") === "all" && !!q;
  const forceGoogle = sp.get("src") === "google" && !!q;
  const typeRaw = sp.get("type") ?? "FD6";
  const category: KakaoCategory = typeRaw === "CE7" ? "CE7" : typeRaw === "all" ? "" : "FD6";
  const gType = category === "CE7" ? "cafe" : category === "FD6" ? "restaurant" : "";

  if (!q && (lat == null || lng == null)) {
    return jsonError(400, "bad_request", "검색어 또는 현재 위치가 필요합니다.");
  }
  if (!Number.isFinite(radius) || radius < 100 || radius > 20000) {
    return jsonError(400, "bad_request", "radius는 100~20000(m) 사이여야 합니다.");
  }

  const hasCoords = lat != null && lng != null;
  const abroad = hasCoords && !isInKorea({ lat, lng });

  // 위치는 소수 4자리(약 10m)로 묶어서 캐시
  const key = [q, lat?.toFixed(4), lng?.toFixed(4), nationwide ? "all" : radius, category, forceGoogle ? "g" : ""].join("|");
  const cached = cache.get(key);
  if (cached) return withGoogleCalls(NextResponse.json(cached), 0);

  const viaGoogle = async (): Promise<NextResponse> => {
    const budget = googleBudget(req);
    if (budget != null && budget <= 0) return googleQuotaExceeded();
    const items = isMock()
      ? mockGoogleSearch(q, lat, lng)
      : await googleSearch({ query: q, lat, lng, radius, type: gType });
    const result: Result = { items, source: "google" };
    cache.set(key, result);
    return withGoogleCalls(NextResponse.json(result), 1);
  };

  try {
    if (abroad || forceGoogle) return await viaGoogle();

    const items = isMock()
      ? mockSearch(q, lat, lng)
      : await kakaoSearch({ query: q, lat, lng, radius, nationwide, category: q ? category : category || "FD6" });
    // 국내에서 키워드로 찾았는데 0건이면 Google로 한 번 더 (예: 해외 식당 이름 검색)
    if (items.length === 0 && q) return await viaGoogle();

    const result: Result = { items, source: isMock() ? "mock" : "kakao" };
    cache.set(key, result);
    return withGoogleCalls(NextResponse.json(result), 0);
  } catch (e) {
    console.error("[search]", e);
    const svc = e instanceof UpstreamError && e.service === "google" ? "Google" : "카카오";
    const msg =
      e instanceof UpstreamError && e.hint
        ? e.hint // 업체 응답 기반 안내 (키 값 마스킹됨)
        : e instanceof UpstreamError && e.status === 500
          ? `서버에 ${svc} API 키가 설정되지 않았습니다.`
          : `${svc} 검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.`;
    return jsonError(502, "upstream_error", msg);
  }
}
