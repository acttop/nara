import type { SavedPlace } from "./types";

/** 자주 쓰는 종류 (상세 화면에서 바로 고를 수 있는 기본값) */
export const COMMON_KINDS = ["한식", "일식", "중식", "양식", "아시아음식", "분식", "치킨", "고기", "해물", "술집", "카페", "간식"];

/**
 * 맛집의 종류(한식·일식…). 직접 고른 값이 있으면 그것, 없으면 카카오 분류 두 번째 칸, 그것도 없으면 세부 종류.
 * 예) kind "일식" → "일식" / "음식점 > 한식 > 국밥" → "한식" / Google "한식당" → "한식당"
 */
export const kindOf = (p: Pick<SavedPlace, "kind" | "categoryPath" | "category">) =>
  p.kind?.trim() || p.categoryPath.split(" > ")[1] || p.category || "";
