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
  kakaoUrl: string;
  distanceM?: number;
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

/** 내가 저장한 맛집 (아이폰 브라우저 localStorage에 저장) */
export type SavedPlace = PlaceCandidate & {
  id: string;
  status: PlaceStatus;
  /** 내 평점 0~5 (0 = 미평가) */
  myRating: number;
  menus: string[];
  tags: string[];
  memo: string;
  visits: Visit[];
  /** 처음 찾았던 링크(네이버 지도, 인스타, 블로그 등) */
  links: string[];
  info?: PlaceInfo | null;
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
  note?: string;
};
