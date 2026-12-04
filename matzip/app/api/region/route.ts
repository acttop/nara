import { NextRequest, NextResponse } from "next/server";
import { isInKorea } from "@/lib/geo";
import { kakaoRegionName } from "@/lib/kakao";
import { TtlCache, checkAccess, isMock, jsonError, parseCoord } from "@/lib/server";

const cache = new TtlCache<string | null>(24 * 60 * 60_000);

/** GET /api/region?lat=37.56&lng=126.97 → { name: "중구 명동" } */
export async function GET(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;
  const lat = parseCoord(req.nextUrl.searchParams.get("lat"), -90, 90);
  const lng = parseCoord(req.nextUrl.searchParams.get("lng"), -180, 180);
  if (lat == null || lng == null) return jsonError(400, "bad_request", "lat, lng가 필요합니다.");
  // 카카오 행정동 정보는 국내만 있으므로 해외는 호출하지 않음 (화면에 "해외" 표시)
  if (!isInKorea({ lat, lng })) return NextResponse.json({ name: null });
  if (isMock()) return NextResponse.json({ name: "중구 샘플동" });

  // 약 100m 단위로 묶어 캐시
  const key = `${lat.toFixed(3)}|${lng.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return NextResponse.json({ name: hit });
  try {
    const name = await kakaoRegionName(lat, lng);
    cache.set(key, name);
    return NextResponse.json({ name });
  } catch (e) {
    console.error("[region]", e);
    // 동 이름은 부가 정보라 실패해도 앱 동작에는 영향 없음
    return NextResponse.json({ name: null });
  }
}
