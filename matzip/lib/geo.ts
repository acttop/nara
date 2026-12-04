export type Coords = { lat: number; lng: number };

/** 두 좌표 사이 거리(미터) — haversine */
export function distanceM(a: Coords, b: Coords): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 850 → "850m", 1234 → "1.2km" */
export function formatDistance(m?: number | null): string {
  if (m == null || !Number.isFinite(m)) return "";
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)}km`;
}

/**
 * 대략적인 대한민국 범위 판단 (카카오 로컬 데이터가 있는 지역).
 * 예) 서울 (37.57, 126.98) → true, 도쿄 (35.68, 139.76) → false, 오사카 (34.69, 135.50) → false
 */
export function isInKorea(c: Coords): boolean {
  return c.lat >= 33.0 && c.lat <= 38.9 && c.lng >= 124.5 && c.lng <= 131.9;
}
