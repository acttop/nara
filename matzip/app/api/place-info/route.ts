import { NextRequest, NextResponse } from "next/server";
import { googlePlaceInfo } from "@/lib/google";
import { mockInfo } from "@/lib/mock";
import { TtlCache, UpstreamError, checkAccess, isMock, jsonError, parseCoord } from "@/lib/server";
import type { PlaceInfo } from "@/lib/types";

// 영업시간·평점은 자주 바뀌지 않으므로 12시간 캐시 (Google 과금 절감)
const cache = new TtlCache<PlaceInfo | null>(12 * 60 * 60_000);

/** GET /api/place-info?name=만선호프&lat=37.56&lng=126.99 */
export async function GET(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const name = (sp.get("name") ?? "").trim().slice(0, 60);
  const lat = parseCoord(sp.get("lat"), -90, 90);
  const lng = parseCoord(sp.get("lng"), -180, 180);
  if (!name || lat == null || lng == null) {
    return jsonError(400, "bad_request", "name, lat, lng가 필요합니다.");
  }

  if (isMock()) return NextResponse.json({ info: mockInfo(name) });

  const key = `${name}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
  const cached = cache.get(key);
  if (cached !== undefined) return NextResponse.json({ info: cached });

  try {
    const info = await googlePlaceInfo({ name, lat, lng });
    cache.set(key, info);
    return NextResponse.json({ info });
  } catch (e) {
    console.error("[place-info]", e);
    const msg =
      e instanceof UpstreamError && e.hint
        ? e.hint // 업체 응답 기반 안내 (키 값 마스킹됨)
        : e instanceof UpstreamError && e.status === 500
          ? "서버에 Google Places API 키가 설정되지 않았습니다."
          : "Google 영업정보 조회 중 오류가 발생했습니다.";
    return jsonError(502, "upstream_error", msg);
  }
}
