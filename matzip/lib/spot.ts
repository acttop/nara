import { isInKorea } from "./geo.ts";
import type { PlaceCandidate, PlaceList, SavedPlace } from "./types.ts";

/**
 * "가볼 곳"(맛집이 아닌 가고 싶은 장소) 구분 규칙.
 * - 저장 기록의 list가 "spot"이면 가볼 곳, 없으면 맛집 (기존 기록은 모두 맛집)
 * - 국내/해외는 좌표로 자동 판단 (isInKorea)
 */

/** 가볼 곳 기본 종류 (상세 화면에서 바로 고를 수 있는 값). 직접 입력한 종류도 함께 쓴다 */
export const SPOT_KINDS = ["관광명소", "자연·공원", "카페", "전시·문화", "쇼핑", "숙소", "액티비티", "기타"];

/** 종류 아이콘. 예) "자연·공원" → "🌳", 직접 만든 종류 → "📍" */
export const SPOT_ICON: Record<string, string> = {
  관광명소: "🏛️",
  "자연·공원": "🌳",
  카페: "☕",
  "전시·문화": "🎨",
  쇼핑: "🛍️",
  숙소: "🏨",
  액티비티: "🎢",
  기타: "📍",
};
export const spotIcon = (kind: string) => SPOT_ICON[kind] ?? "📍";

/** 위에서부터 먼저 맞는 규칙을 쓴다 (예: "음식점 > 카페"는 카페, "여행 > 숙박 > 호텔"은 숙소) */
const RULES: [RegExp, string][] = [
  [/숙박|호텔|모텔|펜션|리조트|게스트\s?하우스|호스텔|민박|료칸|캠핑|글램핑|스테이/, "숙소"],
  [/카페|커피|디저트|베이커리|제과|찻집|티\s?하우스/, "카페"],
  [/미술관|박물관|전시|갤러리|공연|극장|기념관|도서관|과학관|문화|예술|아트/, "전시·문화"],
  [/쇼핑|시장|백화점|아울렛|면세|쇼핑몰|상가|서점|마켓|몰$/, "쇼핑"],
  [/스포츠|레저|테마\s?파크|놀이|체험|아쿠아리움|동물원|스키|서핑|골프|온천|스파|찜질|케이블카|루지|짚라인/, "액티비티"],
  [/공원|^산$|^섬$|^강$|해수욕장|해변|비치|계곡|폭포|호수|숲|수목원|식물원|정원|자연|오름|휴양림|국립공원|저수지|바다|해안|등산/, "자연·공원"],
  [/관광|명소|유원지|휴양지|랜드마크|명승|유적|사적|문화재|궁$|궁궐|사찰|^절$|성당|교회|전망|타워|거리$|마을|기념물|성곽|광장|다리$|^교$/, "관광명소"],
];

/**
 * 카카오·Google 분류로 가볼 곳 종류 추정. 맞는 규칙이 없으면 "기타".
 * 예) "여행 > 관광,명소 > 테마거리" → "관광명소" / "여행 > 공원 > 도시근린공원" → "자연·공원"
 *     "문화,예술 > 문화시설 > 미술관" → "전시·문화" / Google "놀이공원" → "액티비티"
 */
export function autoSpotKind(p: Pick<PlaceCandidate, "categoryPath" | "category">): string {
  const parts = (p.categoryPath || p.category || "")
    .split(">")
    .flatMap((s) => s.split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  // 세부 분류부터 본다 (예: "여행 > 관광,명소 > 해수욕장,해변"은 "해변"이 먼저 → 자연·공원)
  for (const part of parts.reverse()) {
    for (const [re, kind] of RULES) if (re.test(part)) return kind;
  }
  return "기타";
}

/** 가볼 곳의 종류: 직접 고른 값이 있으면 그것, 없으면 분류로 추정 */
export const spotKindOf = (p: Pick<SavedPlace, "kind" | "categoryPath" | "category">) =>
  p.kind?.trim() || autoSpotKind(p);

export const isSpot = (p: Pick<SavedPlace, "list">) => p.list === "spot";

/** Google 한 줄 분류에서 음식점이 아닌 것으로 볼 말 (관광 규칙에 없는 곳). 예) "대학교", "기차역", "공항" */
const NON_FOOD = /학교|대학|캠퍼스|교회|성당|사찰|병원|역$|공항|터미널|항구|선착장|빌딩|타워|센터|청사|관공서|도서관|경기장|체육관|스타디움|아파트|호수|산$/;

/**
 * 목록을 정하지 않고 저장할 때(단축어 등) 맛집/가볼 곳 자동 구분.
 * - 카카오 분류("A > B > C")는 정확하므로: "음식점 > …"(카페 포함)만 맛집, 그 밖은 모두 가볼 곳
 * - Google 한 줄 분류: 관광명소·공원·숙소 등으로 분류되거나 학교·역 같은 말이 있으면 가볼 곳
 * - 판단할 수 없으면 맛집 (기존 동작 유지)
 * 예) "음식점 > 한식 > 국밥" → food / "교육,학문 > 학교 > 대학교"(용인대학교) → spot
 *     Google "박물관" → spot / Google "대학교" → spot / Google "라멘 전문점" → food
 */
export function guessList(c: Pick<PlaceCandidate, "categoryPath" | "category">): PlaceList {
  const path = (c.categoryPath || c.category || "").trim();
  if (!path) return "food";
  if (/^음식점/.test(path)) return "food";
  if (path.includes(">")) return "spot";
  if (NON_FOOD.test(path)) return "spot";
  const k = autoSpotKind(c);
  return k === "기타" || k === "카페" ? "food" : "spot";
}

export type Region = "domestic" | "overseas";

/** 국내/해외. 좌표가 없으면 주소에 한국 지명이 있는지로 판단 */
export function regionOf(p: Pick<PlaceCandidate, "lat" | "lng" | "address">): Region {
  if (Number.isFinite(p.lat) && Number.isFinite(p.lng) && (p.lat !== 0 || p.lng !== 0)) {
    return isInKorea(p) ? "domestic" : "overseas";
  }
  return /^(대한민국\s)?(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충[북남]|충청|전[북남]|전라|경[북남]|경상|제주)/.test(p.address)
    ? "domestic"
    : "overseas";
}

/** 시·도 긴 이름 → 짧은 이름. 예) "서울특별시" → "서울", "경상남도" → "경남" */
const SIDO: [RegExp, string][] = [
  [/^서울/, "서울"], [/^부산/, "부산"], [/^대구/, "대구"], [/^인천/, "인천"], [/^광주/, "광주"],
  [/^대전/, "대전"], [/^울산/, "울산"], [/^세종/, "세종"], [/^경기/, "경기"], [/^강원/, "강원"],
  [/^(충북|충청북도)/, "충북"], [/^(충남|충청남도)/, "충남"], [/^(전북|전라북도)/, "전북"], [/^(전남|전라남도)/, "전남"],
  [/^(경북|경상북도)/, "경북"], [/^(경남|경상남도)/, "경남"], [/^제주/, "제주"],
];

/** 자주 가는 나라 (Google 한국어 주소에 쓰이는 이름) */
const COUNTRIES = [
  "일본", "중국", "대만", "홍콩", "마카오", "베트남", "태국", "필리핀", "싱가포르", "말레이시아", "인도네시아", "캄보디아", "라오스",
  "몽골", "인도", "네팔", "미국", "캐나다", "멕시코", "브라질", "아르헨티나", "페루", "칠레", "영국", "아일랜드", "프랑스", "독일",
  "이탈리아", "스페인", "포르투갈", "스위스", "오스트리아", "네덜란드", "벨기에", "체코", "헝가리", "폴란드", "크로아티아", "그리스",
  "튀르키예", "터키", "노르웨이", "스웨덴", "핀란드", "덴마크", "아이슬란드", "러시아", "아랍에미리트", "이집트", "모로코",
  "남아프리카 공화국", "호주", "뉴질랜드", "괌", "사이판", "몰디브",
];

/**
 * 지역 묶음: 국내는 시·도, 해외는 나라.
 * 예) "서울 종로구 사직로 161" → "서울" / "대한민국 경기도 구리시 …" → "경기"
 *     "일본 〒530-0001 오사카부 …" → "일본" / "5 Av. Anatole France, 75007 Paris, 프랑스" → "프랑스"
 */
export function areaOf(p: Pick<PlaceCandidate, "lat" | "lng" | "address" | "roadAddress">): string {
  const addr = (p.address || p.roadAddress || "").trim();
  if (regionOf(p) === "domestic") {
    const head = addr.replace(/^대한민국\s*/, "").split(/\s+/)[0] ?? "";
    return SIDO.find(([re]) => re.test(head))?.[1] ?? (head || "기타");
  }
  const hit = COUNTRIES.find((c) => addr.startsWith(c) || addr.endsWith(c) || addr.includes(`, ${c}`) || addr.includes(`${c} `));
  if (hit) return hit === "터키" ? "튀르키예" : hit;
  // 목록에 없는 나라: 쉼표로 나눈 마지막 칸이 한글이면 나라 이름으로 본다
  const last = addr.split(",").pop()?.trim() ?? "";
  return /^[가-힣\s]{2,12}$/.test(last) ? last : "해외";
}
