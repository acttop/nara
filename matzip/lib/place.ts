import { distanceM } from "./geo.ts";
import { normalizeName } from "./link.ts";
import type { PlaceCandidate, PlaceList, SavedPlace } from "./types.ts";

/** 검색 후보 → 새 저장 기록 (기기·서버 공용) */
export function newSavedPlace(c: PlaceCandidate, link?: string, list: PlaceList = "food"): SavedPlace {
  const now = new Date().toISOString();
  const { distanceM: _d, ...base } = c;
  return {
    ...base,
    id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    status: "want",
    ...(list === "spot" ? { list: "spot" as const } : {}),
    myRating: 0,
    menus: [],
    tags: [],
    memo: "",
    visits: [],
    links: link ? [link] : [],
    info: c.info ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 같은 장소인지: 카카오 id, Google 장소 id, 또는 이름이 같고 150m 안 */
const SAME_PLACE_M = 150;
function googleIdOf(x: Pick<PlaceCandidate, "kakaoId" | "info">): string | undefined {
  if (x.kakaoId?.startsWith("g:")) return x.kakaoId.slice(2);
  return x.info?.googlePlaceId || undefined;
}
/**
 * 예) 카카오 "고기리막국수"(국수) ↔ Google "고기리막국수"(한식당): id는 달라도 이름이 같고 20m 거리 → 같은 곳
 *     "스타벅스 수지점" ↔ "스타벅스 동천점"(800m) → 다른 곳
 */
export function isSamePlace(a: PlaceCandidate, b: PlaceCandidate): boolean {
  if (a.kakaoId && a.kakaoId === b.kakaoId) return true;
  const ga = googleIdOf(a);
  if (ga && ga === googleIdOf(b)) return true;
  if (!a.name || normalizeName(a.name) !== normalizeName(b.name)) return false;
  if (!a.lat || !a.lng || !b.lat || !b.lng) return false;
  return distanceM({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }) <= SAME_PLACE_M;
}

/** 저장 목록에서 같은 장소 찾기 (중복 저장 방지) */
export function findSame<T extends PlaceCandidate>(list: T[], c: PlaceCandidate): T | undefined {
  return list.find((p) => p.kakaoId === c.kakaoId) ?? list.find((p) => isSamePlace(p, c));
}

/** 이미 중복으로 저장된 곳 묶음. 예) [[고기리막국수(카카오), 고기리막국수(Google)], …] */
export function findDuplicates(list: SavedPlace[]): SavedPlace[][] {
  const groups: SavedPlace[][] = [];
  const used = new Set<string>();
  for (const p of list) {
    if (used.has(p.id)) continue;
    const g = [p, ...list.filter((q) => q.id !== p.id && !used.has(q.id) && isSamePlace(p, q))];
    if (g.length > 1) {
      g.forEach((x) => used.add(x.id));
      groups.push(g);
    }
  }
  return groups;
}

/** 내가 입력한 정보가 많은 쪽 점수 (남길 기록 고르기) */
function userScore(p: SavedPlace): number {
  return (
    p.visits.length * 3 +
    (p.myRating > 0 ? 2 : 0) +
    (p.memo.trim() ? 2 : 0) +
    (p.kind ? 1 : 0) +
    (p.status === "visited" ? 1 : 0) +
    p.tags.length +
    p.menus.length
  );
}

/**
 * 중복 기록 합치기: 내가 입력한 정보가 많은 기록(같으면 먼저 저장한 기록)을 남기고, 빈 칸은 다른 기록에서 채운다.
 * 예) A(별점 4, 종류 없음) + B(종류 한식, 메모 "웨이팅") → 별점 4 · 한식 · 메모 "웨이팅"
 */
export function mergePlaces(group: SavedPlace[]): { keep: SavedPlace; remove: string[] } {
  const sorted = [...group].sort(
    (a, b) => userScore(b) - userScore(a) || (a.createdAt ?? "").localeCompare(b.createdAt ?? ""),
  );
  const [base, ...rest] = sorted;
  const keep: SavedPlace = { ...base };
  const uniq = <T,>(xs: T[], key: (x: T) => string) => {
    const seen = new Set<string>();
    return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
  };
  for (const o of rest) {
    if (!keep.myRating && o.myRating) keep.myRating = o.myRating;
    if (!keep.kind && o.kind) keep.kind = o.kind;
    if (o.memo.trim() && !keep.memo.includes(o.memo.trim())) keep.memo = keep.memo.trim() ? `${keep.memo.trim()}\n${o.memo.trim()}` : o.memo.trim();
    if (o.status === "visited") keep.status = "visited";
    keep.tags = uniq([...keep.tags, ...o.tags], (x) => x);
    keep.menus = uniq([...keep.menus, ...o.menus], (x) => x);
    keep.links = uniq([...keep.links, ...o.links], (x) => x);
    keep.visits = uniq([...keep.visits, ...o.visits], (v) => `${v.date}|${v.note}|${(v.photos ?? []).join(",")}`).sort((a, b) =>
      b.date.localeCompare(a.date),
    );
    if (!keep.info && o.info) keep.info = o.info;
    if ((o.createdAt ?? "") < (keep.createdAt ?? "")) keep.createdAt = o.createdAt;
  }
  return { keep, remove: rest.map((x) => x.id) };
}
