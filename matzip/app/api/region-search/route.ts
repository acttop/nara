import { NextRequest, NextResponse } from "next/server";
import { distanceM } from "@/lib/geo";
import { googleRegionSearch } from "@/lib/google";
import { mockRegionSearch } from "@/lib/mock";
import { MIN_REVIEWS, refineRegionResults } from "@/lib/region";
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

type Result = { items: PlaceCandidate[]; source: "google"; nextPageToken?: string; dropped: number };
const cache = new TtlCache<Result>(10 * 60_000);

/**
 * GET /api/region-search?region=구리시&q=칼국수&minRating=4&type=FD6[&lat=..&lng=..][&pageToken=..]
 * 거리 제한 없이 지역 + 음식 종류로 찾기 (Google Text Search 1회, 최대 20곳)
 * - 리뷰 10개 미만 제외, 행정구역(시·구·동…)이면 주소에 그 지역이 있는 곳만
 * - 평점 높은 순. lat/lng는 거리 표시용
 */
export async function GET(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const region = (sp.get("region") ?? "").trim().slice(0, 30);
  const q = (sp.get("q") ?? "").trim().slice(0, 30);
  const minRating = Math.min(Math.max(Number(sp.get("minRating") ?? "4") || 0, 0), 5);
  const type = sp.get("type") === "CE7" ? "cafe" : "restaurant";
  const pageToken = sp.get("pageToken")?.slice(0, 1000) || undefined;
  const lat = parseCoord(sp.get("lat"), -90, 90);
  const lng = parseCoord(sp.get("lng"), -180, 180);
  const from = lat != null && lng != null ? { lat, lng } : undefined;
  if (!region) return jsonError(400, "bad_request", "지역을 입력해 주세요. 예) 구리시, 강남역");

  // 결과는 위치와 무관하게 캐시하고, 거리는 응답 때마다 다시 계산
  const key = [region, q, minRating, type, pageToken ?? ""].join("|");
  const withDistance = (r: Result): Result => ({
    ...r,
    items: r.items.map((c) => ({ ...c, distanceM: from ? Math.round(distanceM(from, c)) : undefined })),
  });
  const cached = cache.get(key);
  if (cached) return withGoogleCalls(NextResponse.json(withDistance(cached)), 0);

  const budget = googleBudget(req);
  if (budget != null && budget <= 0) return googleQuotaExceeded();

  try {
    const raw = isMock()
      ? { items: mockRegionSearch(region, q), nextPageToken: pageToken ? undefined : "mock-next" }
      : await googleRegionSearch({ region, query: q, type, minRating, pageToken });
    const items = refineRegionResults(raw.items, { region, minRating, minReviews: MIN_REVIEWS });
    const result: Result = { items, source: "google", nextPageToken: raw.nextPageToken, dropped: raw.items.length - items.length };
    cache.set(key, result);
    return withGoogleCalls(NextResponse.json(withDistance(result)), 1);
  } catch (e) {
    console.error("[region-search]", e);
    const msg =
      e instanceof UpstreamError && e.hint
        ? e.hint
        : e instanceof UpstreamError && e.status === 500
          ? "서버에 Google API 키가 설정되지 않았습니다."
          : "Google 검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
    return jsonError(502, "upstream_error", msg);
  }
}
