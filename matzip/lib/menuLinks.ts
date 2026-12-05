import type { PlaceCandidate } from "./types";

/**
 * 카카오맵 장소 페이지의 메뉴 영역으로 바로 이동하는 링크.
 * 예) kakaoId "8212345" → "https://place.map.kakao.com/8212345#menuInfo"
 */
export function kakaoMenuUrl(p: Pick<PlaceCandidate, "kakaoId" | "kakaoUrl">): string {
  return /^\d+$/.test(p.kakaoId)
    ? `https://place.map.kakao.com/${p.kakaoId}#menuInfo`
    : p.kakaoUrl.replace(/^http:/, "https:");
}

/**
 * 네이버 지도에서 식당명 + 지역(시·구·동)으로 검색. 장소를 열면 [메뉴] 탭에서 확인.
 * 예) "만선호프", "서울 중구 을지로13길 19" → map.naver.com/p/search/만선호프 서울 중구 을지로13길
 */
export function naverMenuUrl(p: Pick<PlaceCandidate, "name" | "roadAddress" | "address">): string {
  const region = (p.roadAddress || p.address).split(/\s+/).slice(0, 3).join(" ");
  return `https://map.naver.com/p/search/${encodeURIComponent(`${p.name} ${region}`.trim())}`;
}

/**
 * 길찾기 링크. 국내는 카카오맵(출발지 = 현재 위치), 해외는 카카오맵이 지원하지 않아 Google 지도.
 * 예) "샘플 국밥집", 37.5665, 126.978 → https://map.kakao.com/link/to/샘플 국밥집,37.5665,126.978
 *     해외 → https://www.google.com/maps/dir/?api=1&destination=35.6595,139.7005
 */
/** 좌표 6자리 반올림 (약 10cm). 예) 126.97529999999999 → 126.9753 */
const c6 = (n: number) => String(Math.round(n * 1e6) / 1e6);

export function directionsUrl(p: { name: string; lat: number; lng: number }, abroad: boolean): string {
  if (abroad) return `https://www.google.com/maps/dir/?api=1&destination=${c6(p.lat)},${c6(p.lng)}`;
  const name = p.name.replace(/,/g, " ");
  return `https://map.kakao.com/link/to/${encodeURIComponent(name)},${c6(p.lat)},${c6(p.lng)}`;
}

/** 카카오맵 앱 길찾기 (앱이 설치된 경우). by: CAR | PUBLICTRANSIT | FOOT */
export function kakaoAppRouteUrl(
  to: { lat: number; lng: number },
  from: { lat: number; lng: number } | null,
  by: "CAR" | "PUBLICTRANSIT" | "FOOT",
): string {
  const sp = from ? `sp=${c6(from.lat)},${c6(from.lng)}&` : "";
  return `kakaomap://route?${sp}ep=${c6(to.lat)},${c6(to.lng)}&by=${by}`;
}
