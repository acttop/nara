import { distanceM } from "./geo.ts";
import { isAddressOnly, namesMatch, normalizeName, roadKey, splitAddressName, splitRegionName } from "./link.ts";
import type { PlaceCandidate, ResolveLinkResult } from "./types.ts";

type PickInput = Pick<ResolveLinkResult, "query" | "coords" | "candidates" | "matchedId">;

/** 단축어 저장: 후보 1곳이 이름은 맞는데 좌표가 조금 어긋날 때 허용하는 거리 */
const SINGLE_MAX_M = 1000;

/**
 * 공유 링크 분석 결과에서 "확실한" 후보 1곳을 고른다. 애매하면 null (사용자가 직접 고름).
 * 예) 카카오맵 링크 → 링크의 장소 id와 같은 후보
 *     "만선호프" → 이름이 똑같은 후보가 1곳이면 그곳
 *     "스타벅스" → 같은 이름이 여러 곳이면 링크 좌표에서 가장 가까운 곳(500m 안), 좌표가 없으면 null
 *     "경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기" → 주소를 떼고 "청담동꿀꽈배기"로 비교,
 *       도로명 주소(동구릉로85번길 11)가 같은 후보가 있으면 그곳
 */
export function pickConfident(r: PickInput): PlaceCandidate | null {
  return explainPick(r).pick;
}

/** pickConfident + 고르지 못한 이유 (단축어 알림 문구용) */
export function explainPick(r: PickInput): { pick: PlaceCandidate | null; reason: string } {
  const cs = r.candidates;
  if (!cs.length) return { pick: null, reason: "검색 결과가 없습니다" };
  if (r.matchedId) {
    const m = cs.find((c) => c.kakaoId === r.matchedId);
    if (m) return { pick: m, reason: "" };
  }
  // 이름 없이 주소만 온 경우: 그 도로명 주소의 장소가 1곳뿐이면 그곳
  // 예) "경기도 용인시 동천동 동천로448번길 37" → 후보 [예송원 카페(동천로448번길 37)] → 예송원 카페
  if (isAddressOnly(r.query ?? "")) {
    const k = normalizeName(roadKey(r.query ?? ""));
    const at = cs.filter((c) => normalizeName(c.roadAddress ?? "").includes(k));
    if (at.length === 1) return { pick: at[0], reason: "" };
    return {
      pick: null,
      reason: at.length ? `같은 주소에 ${at.length}곳이 있어 어느 곳인지 모릅니다` : "링크에 주소만 있고 가게 이름이 없습니다",
    };
  }
  const { name, address } = splitAddressName(r.query ?? "");
  const q = normalizeName(name);
  if (!q) return { pick: null, reason: "장소 이름을 찾지 못했습니다" };

  const dist = (c: PlaceCandidate) => (r.coords ? distanceM(r.coords, { lat: c.lat, lng: c.lng }) : null);
  const near = (list: PlaceCandidate[], maxM: number) => {
    if (!r.coords) return null;
    let best: PlaceCandidate | null = null;
    let bestD = Infinity;
    for (const c of list) {
      const d = dist(c)!;
      if (d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return bestD <= maxM ? best : null;
  };

  // 공유 텍스트에 도로명 주소가 있으면: 이름이 맞고 주소까지 같은 후보는 확실
  const key = normalizeName(roadKey(address));
  if (key) {
    const sameAddr = cs.filter((c) => normalizeName(c.roadAddress ?? "").includes(key) && namesMatch(c.name, name));
    if (sameAddr.length === 1) return { pick: sameAddr[0], reason: "" };
    // 주소가 같고 이름 첫 단어가 같으면 같은 곳 (구글·카카오가 이름을 다르게 붙인 경우)
    // 예) "… 동천로448번길 37 예송원 간장게장" ↔ 후보 "예송원 카페"(동천로448번길 37)
    const head = (s: string) => normalizeName(s.trim().split(/\s+/)[0] ?? "");
    const h = head(name);
    if (h.length >= 2) {
      const sameHead = cs.filter((c) => normalizeName(c.roadAddress ?? "").includes(key) && head(c.name) === h);
      if (sameHead.length === 1) return { pick: sameHead[0], reason: "" };
    }
  }

  const exact = cs.filter((c) => normalizeName(c.name) === q);
  if (exact.length === 1) return { pick: exact[0], reason: "" };
  if (exact.length > 1) {
    const p = near(exact, 500);
    return { pick: p, reason: p ? "" : `같은 이름이 ${exact.length}곳이라 어느 지점인지 모릅니다` };
  }

  // "춘천시 남이섬"처럼 지역이 앞에 붙은 검색어: 지역을 떼고 이름이 똑같은 곳 (주소에 그 지역이 있는 곳 우선)
  // 예) 후보 [남이섬(강원 춘천시), 남이섬선착장, 남이섬 관광안내소] → 남이섬
  const { name: bare, region } = splitRegionName(name);
  if (bare !== name) {
    const qb = normalizeName(bare);
    const bareExact = cs.filter((c) => normalizeName(c.name) === qb);
    const inRegion = region ? bareExact.filter((c) => `${c.address} ${c.roadAddress}`.includes(region)) : bareExact;
    const pool = inRegion.length ? inRegion : bareExact;
    if (pool.length === 1) return { pick: pool[0], reason: "" };
    if (pool.length > 1) {
      const p = near(pool, 500);
      if (p) return { pick: p, reason: "" };
    }
  }

  const partial = cs.filter((c) => namesMatch(c.name, name));
  if (!partial.length) {
    const names = cs.slice(0, 2).map((c) => c.name).join(", ");
    return { pick: null, reason: `검색된 곳(${names}${cs.length > 2 ? " 외" : ""})의 이름이 달라 같은 곳인지 모릅니다` };
  }
  if (partial.length === 1 && cs.length === 1) {
    // 후보가 하나뿐이고 이름이 맞으면 저장. 링크 좌표가 있으면 1km 안일 때만 (다른 동네 동명 가게 방지)
    const d = dist(partial[0]);
    if (d == null || d <= SINGLE_MAX_M) return { pick: partial[0], reason: "" };
    return { pick: null, reason: `검색된 '${partial[0].name}'이(가) 공유한 위치에서 ${(d / 1000).toFixed(1)}km 떨어져 있습니다` };
  }
  if (r.coords) {
    const p = near(partial, 200);
    if (p) return { pick: p, reason: "" };
  }
  // 검색어 안에 이름이 통째로 들어 있는 후보가 1곳뿐이면 그곳 (주소+이름 검색어)
  // 예) "베트남 Đà Nẵng, Ngũ Hành Sơn, 1 Lê Văn Hiến Hội An Spa" → 후보 [Hội An Spa, Hoi An Massage] → Hội An Spa
  const contained = partial.filter((c) => normalizeName(c.name).length >= 3 && q.includes(normalizeName(c.name)));
  if (contained.length === 1) {
    const d = dist(contained[0]);
    if (d == null || d <= SINGLE_MAX_M) return { pick: contained[0], reason: "" };
  }
  return { pick: null, reason: `이름이 비슷한 곳이 ${partial.length}곳이라 어느 곳인지 모릅니다` };
}
