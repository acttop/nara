import type { PlaceCandidate, SavedPlace } from "./types.ts";

/** 검색 후보 → 새 저장 기록 (기기·서버 공용) */
export function newSavedPlace(c: PlaceCandidate, link?: string): SavedPlace {
  const now = new Date().toISOString();
  const { distanceM: _d, ...base } = c;
  return {
    ...base,
    id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    status: "want",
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
