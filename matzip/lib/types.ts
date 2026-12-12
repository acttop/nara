/** 카카오 로컬 검색 결과 1건 (식당 기본 정보의 기준 데이터) */
export type PlaceCandidate = {
  kakaoId: string;
  name: string;
  /** 세부 종류. 예: "국밥" */
  category: string;
  /** 전체 분류 경로. 예: "음식점 > 한식 > 국밥" */
  categoryPath: string;
  address: string;
  roadAddress: string;
  phone: string;
  lat: number;
  lng: number;
  /** 카카오 장소면 카카오맵 URL, Google 장소면 구글 지도 URL */
  kakaoUrl: string;
  distanceM?: number;
  /** 검색 출처. 해외·카카오 미등록 식당은 "google" (kakaoId는 "g:<placeId>") */
  source?: "kakao" | "google";
  /** Google 검색 결과는 영업시간·평점이 함께 온다 */
  info?: PlaceInfo | null;
};

export type DayTime = { day: number; hour: number; minute: number };
/** Google Places regularOpeningHours.periods 형식. day: 0=일요일 */
export type OpeningPeriod = { open: DayTime; close?: DayTime };

/** Google Places에서 보강한 영업시간·평점 */
export type PlaceInfo = {
  googlePlaceId: string;
  googleName: string;
  rating?: number;
  ratingCount?: number;
  mapsUri?: string;
  /** 예: ["월요일: 오전 11:00~오후 9:00", ...] */
  weekdayText: string[];
  periods: OpeningPeriod[];
  /** OPERATIONAL | CLOSED_TEMPORARILY | CLOSED_PERMANENTLY */
  businessStatus?: string;
  /** 식당 현지 UTC 시차(분). 예) 서울 540, 뉴욕 -300. 영업 중 판단에 사용 */
  utcOffsetMinutes?: number;
  /** 1인 가격대. 예: "10,000~20,000원" 또는 "보통" */
  priceText?: string;
  /** Google 한 줄 소개 */
  summary?: string;
  /** Google 리뷰 (최대 3개, 작성자 표기 필수) */
  reviews?: PlaceReview[];
  fetchedAt: string;
};

export type PlaceReview = {
  author: string;
  rating: number;
  text: string;
  /** 예: "2주 전" */
  when: string;
};

export type Visit = {
  date: string;
  note: string;
  /** 방문 사진 id 목록 (실제 이미지는 IndexedDB에 저장) */
  photos?: string[];
};

export type PlaceStatus = "want" | "visited";

/** 저장 목록 구분: food = 맛집(기본), spot = 가볼 곳(관광명소·공원·숙소 등) */
export type PlaceList = "food" | "spot";

/** 내가 저장한 맛집 (아이폰 브라우저 localStorage에 저장) */
export type SavedPlace = PlaceCandidate & {
  id: string;
  status: PlaceStatus;
  /** "spot"이면 [가볼 곳] 목록. 비어 있으면 맛집 (2026-12-12 이전 기록은 모두 맛집) */
  list?: "spot";
  /** 내 평점 0~5 (0 = 미평가) */
  myRating: number;
  /** 내가 직접 고른 종류(한식·일식…). 비어 있으면 카카오 분류를 따름 */
  kind?: string;
  menus: string[];
  tags: string[];
  memo: string;
  visits: Visit[];
  /** 처음 찾았던 링크(네이버 지도, 인스타, 블로그 등) */
  links: string[];
  info?: PlaceInfo | null;
  /** 단축어(서버)로 저장돼 아직 Google 영업정보를 받지 않음 → 앱을 열면 자동으로 받음 */
  needsInfo?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ResolveLinkResult = {
  url: string | null;
  source: string;
  /** 링크에서 추출한 식당명 검색어 */
  query: string;
  coords?: { lat: number; lng: number };
  candidates: PlaceCandidate[];
  /** 카카오맵 링크의 장소 id와 일치한 후보 */
  matchedId?: string;
  note?: string;
  /** 첫 검색어로 못 고를 때 다시 찾아볼 이름 후보 (단축어 저장용) */
  alts?: string[];
};
