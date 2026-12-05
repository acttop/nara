import type { SavedPlace } from "./types.ts";

/** 자주 쓰는 종류 (상세 화면에서 바로 고를 수 있는 기본값) */
export const COMMON_KINDS = ["한식", "일식", "중식", "양식", "아시아음식", "분식", "치킨", "고기", "해물", "술집", "카페", "간식"];

/**
 * Google 분류 이름을 카카오식 종류로 맞춤. 예) "한식당" → "한식", "커피숍" → "카페", "초밥 전문점" → "일식"
 * 목록에 없는 이름은 그대로 둔다.
 */
const GOOGLE_TO_KIND: [RegExp, string][] = [
  [/^한식|한국/, "한식"],
  [/^일식|일본|초밥|스시|라멘|우동|돈가스|이자카야/, "일식"],
  [/^중식|중국|딤섬/, "중식"],
  [/^양식|이탈리아|프랑스|스페인|스테이크|파스타|피자|햄버거|브런치|지중해|미국/, "양식"],
  [/베트남|태국|인도|아시아|멕시코|중동|터키/, "아시아음식"],
  [/치킨/, "치킨"],
  [/바베큐|바비큐|고기|갈비|삼겹/, "고기"],
  [/해산물|해물|생선|횟집|회 /, "해물"],
  [/^바$|술집|주점|펍|와인|맥주|칵테일/, "술집"],
  [/커피|카페/, "카페"],
  [/베이커리|제과|빵|디저트|아이스크림|도넛|케이크|떡/, "간식"],
  [/분식|패스트푸드|김밥|떡볶이/, "분식"],
];

export function normalizeKind(raw: string): string {
  const k = raw.trim();
  for (const [re, kind] of GOOGLE_TO_KIND) if (re.test(k)) return kind;
  return k;
}

/**
 * 맛집의 종류(한식·일식…). 직접 고른 값이 있으면 그것, 없으면 카카오 분류 두 번째 칸, 그것도 없으면(Google 분류) 이름을 정리한 세부 종류.
 * 예) kind "일식" → "일식" / "음식점 > 한식 > 국밥" → "한식" / Google "한식당" → "한식"
 */
export const kindOf = (p: Pick<SavedPlace, "kind" | "categoryPath" | "category">) =>
  p.kind?.trim() || p.categoryPath.split(" > ")[1] || normalizeKind(p.category || "");
