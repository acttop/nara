import type { PlaceCandidate } from "./types.ts";

/** 지역 검색 기본값: 리뷰 10개 미만은 제외 (PM님 결정 2026-12-07) */
export const MIN_REVIEWS = 10;

/** 행정구역 이름이면 주소에 꼭 들어 있어야 함. 예) "구리시", "수택동", "강남구" (역·상권 이름은 해당 없음) */
export function regionAddressToken(region: string): string | null {
  const last = region.trim().split(/\s+/).at(-1) ?? "";
  if (!/(시|군|구|동|읍|면|리)$/.test(last) || last.length < 2) return null;
  // "서울시"는 주소에 "서울특별시"로 나오므로 "시"를 뗀 이름으로 비교. 예) "구리시" → "구리"
  return last.endsWith("시") && last.length >= 3 ? last.slice(0, -1) : last;
}

/** 지역 검색 결과 거르기·정렬: 리뷰 수 하한, 주소에 지역 포함, 평점 높은 순(같으면 리뷰 많은 순) */
export function refineRegionResults(
  items: PlaceCandidate[],
  opts: { region: string; minRating: number; minReviews: number },
): PlaceCandidate[] {
  const token = regionAddressToken(opts.region);
  return items
    .filter((c) => (c.info?.ratingCount ?? 0) >= opts.minReviews)
    .filter((c) => (c.info?.rating ?? 0) >= opts.minRating)
    .filter((c) => !token || `${c.address} ${c.roadAddress}`.includes(token))
    .sort((a, b) => (b.info?.rating ?? 0) - (a.info?.rating ?? 0) || (b.info?.ratingCount ?? 0) - (a.info?.ratingCount ?? 0));
}

