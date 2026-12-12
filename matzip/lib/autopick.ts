import { distanceM } from "./geo.ts";
import { namesMatch, normalizeName } from "./link.ts";
import type { PlaceCandidate, ResolveLinkResult } from "./types.ts";

/**
 * 공유 링크 분석 결과에서 "확실한" 후보 1곳을 고른다. 애매하면 null (사용자가 직접 고름).
 * 예) 카카오맵 링크 → 링크의 장소 id와 같은 후보
 *     "만선호프" → 이름이 똑같은 후보가 1곳이면 그곳
 *     "스타벅스" → 같은 이름이 여러 곳이면 링크 좌표에서 가장 가까운 곳(500m 안), 좌표가 없으면 null
 */
export function pickConfident(
  r: Pick<ResolveLinkResult, "query" | "coords" | "candidates" | "matchedId">,
): PlaceCandidate | null {
  const cs = r.candidates;
  if (!cs.length) return null;
  if (r.matchedId) {
    const m = cs.find((c) => c.kakaoId === r.matchedId);
    if (m) return m;
  }
  const q = normalizeName(r.query ?? "");
  if (!q) return null;

  const near = (list: PlaceCandidate[], maxM: number) => {
    if (!r.coords) return null;
    let best: PlaceCandidate | null = null;
    let bestD = Infinity;
    for (const c of list) {
      const d = distanceM(r.coords, { lat: c.lat, lng: c.lng });
      if (d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return bestD <= maxM ? best : null;
  };

  const exact = cs.filter((c) => normalizeName(c.name) === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return near(exact, 500);

  const partial = cs.filter((c) => namesMatch(c.name, r.query));
  if (r.coords) return near(partial, 200);
  return cs.length === 1 && partial.length === 1 ? partial[0] : null;
}
