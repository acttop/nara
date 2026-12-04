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
