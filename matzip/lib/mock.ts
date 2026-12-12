import "server-only";
import type { OpeningPeriod, PlaceCandidate, PlaceInfo } from "./types";
import { distanceM } from "./geo";

/** MATZIP_MOCK=1 일 때 사용하는 샘플 데이터 (실제 식당 정보 아님) */
const SAMPLES: Omit<PlaceCandidate, "kakaoId" | "lat" | "lng" | "kakaoUrl" | "distanceM">[] = [
  { name: "샘플 국밥집", category: "국밥", categoryPath: "음식점 > 한식 > 국밥", address: "서울 중구 샘플동 1", roadAddress: "서울 중구 샘플로 1", phone: "02-000-0001" },
  { name: "샘플 파스타", category: "이탈리안", categoryPath: "음식점 > 양식 > 이탈리안", address: "서울 중구 샘플동 2", roadAddress: "서울 중구 샘플로 2", phone: "02-000-0002" },
  { name: "샘플 스시", category: "초밥,롤", categoryPath: "음식점 > 일식 > 초밥,롤", address: "서울 중구 샘플동 3", roadAddress: "서울 중구 샘플로 3", phone: "" },
  { name: "샘플 칼국수", category: "칼국수", categoryPath: "음식점 > 한식 > 국수 > 칼국수", address: "서울 중구 샘플동 4", roadAddress: "서울 중구 샘플로 4", phone: "02-000-0004" },
  { name: "샘플 커피로스터스", category: "커피전문점", categoryPath: "카페 > 커피전문점", address: "서울 중구 샘플동 5", roadAddress: "서울 중구 샘플로 5", phone: "" },
];

export function mockSearch(q: string, lat = 37.5665, lng = 126.978): PlaceCandidate[] {
  return SAMPLES.map((s, i) => ({ s, i }))
    .filter(({ s }) => !q || s.name.includes(q) || s.categoryPath.includes(q) || q === "맛집")
    .map(({ s, i }) => {
      const pLat = lat + (i + 1) * 0.0012;
      const pLng = lng + (i % 2 ? 1 : -1) * (i + 1) * 0.0009;
      return {
        ...s,
        kakaoId: `mock-${i + 1}`,
        lat: pLat,
        lng: pLng,
        kakaoUrl: `https://place.map.kakao.com/`,
        distanceM: Math.round(distanceM({ lat, lng }, { lat: pLat, lng: pLng })),
      };
    });
}

const weekdays = (o: number, c: number, breakFrom?: number, breakTo?: number): OpeningPeriod[] =>
  [1, 2, 3, 4, 5, 6].flatMap((day) =>
    breakFrom
      ? [
          { open: { day, hour: o, minute: 0 }, close: { day, hour: breakFrom, minute: 0 } },
          { open: { day, hour: breakTo!, minute: 0 }, close: { day, hour: c, minute: 0 } },
        ]
      : [{ open: { day, hour: o, minute: 0 }, close: { day, hour: c, minute: 0 } }],
  );

export function mockInfo(name: string): PlaceInfo {
  const idx = SAMPLES.findIndex((s) => s.name === name);
  const periods = idx % 2 === 0 ? weekdays(10, 22) : weekdays(11, 21, 15, 17);
  const text = idx % 2 === 0
    ? "오전 10:00~오후 10:00"
    : "오전 11:00~오후 3:00, 오후 5:00~9:00";
  return {
    googlePlaceId: `mock-g-${idx}`,
    googleName: name,
    rating: [4.4, 4.1, 4.7, 3.9, 4.5][idx] ?? 4.2,
    ratingCount: [1320, 87, 15, 540, 230][idx] ?? 100,
    mapsUri: "https://maps.google.com/",
    weekdayText: ["월", "화", "수", "목", "금", "토"].map((d) => `${d}요일: ${text}`).concat("일요일: 휴무일"),
    periods,
    businessStatus: "OPERATIONAL",
    priceText: ["10,000~20,000원", "20,000~30,000원", "30,000원 이상", "보통", "저렴"][idx] ?? "보통",
    summary: idx === 0 ? "진한 국물의 순대국과 수육이 유명한 노포" : undefined,
    reviews: [
      { author: "샘플 리뷰어A", rating: 5, text: "순대국 국물이 진하고 수육이 부드러워요. 점심엔 웨이팅 있음.", when: "1주 전" },
      { author: "샘플 리뷰어B", rating: 4, text: "양 많고 가성비 좋습니다. 김치가 맛있어요.", when: "1개월 전" },
    ],
    fetchedAt: new Date().toISOString(),
  };
}

/** 해외 샘플 (MATZIP_MOCK=1, 한국 밖 좌표일 때) — Google 검색 결과 형식 */
export function mockGoogleSearch(q: string, lat = 35.6895, lng = 139.6917): PlaceCandidate[] {
  const names = [
    ["샘플 라멘", "라멘 전문점"],
    ["샘플 스시 바", "스시 레스토랑"],
    ["샘플 이자카야", "이자카야"],
  ];
  return names
    .filter(([n, c]) => !q || n.includes(q) || c.includes(q))
    .map(([name, category], i) => {
      const pLat = lat + (i + 1) * 0.001;
      const pLng = lng + (i + 1) * 0.001;
      return {
        kakaoId: `g:mock-${i + 1}`,
        name,
        category,
        categoryPath: category,
        address: `샘플시 샘플구 ${i + 1}-${i + 2}`,
        roadAddress: `샘플구 ${i + 1}-${i + 2}`,
        phone: "",
        lat: pLat,
        lng: pLng,
        kakaoUrl: "https://maps.google.com/",
        distanceM: Math.round(distanceM({ lat, lng }, { lat: pLat, lng: pLng })),
        source: "google" as const,
        info: { ...mockInfo(""), googleName: name, utcOffsetMinutes: 540, reviews: undefined },
      };
    });
}

/** MATZIP_MOCK=1 지역 검색 샘플 (리뷰 적은 곳·다른 지역 섞어서 거르기 확인용) */
export function mockRegionSearch(region: string, q: string): PlaceCandidate[] {
  const word = q || "맛집";
  const rows: [string, string, number, number, number, number][] = [
    [`샘플 ${word} 본점`, `대한민국 경기도 ${region} 수택동 1`, 4.6, 320, 37.5943, 127.1296],
    [`샘플 손${word}`, `대한민국 경기도 ${region} 인창동 2`, 4.2, 85, 37.6035, 127.1418],
    [`샘플 ${word} 리뷰적음`, `대한민국 경기도 ${region} 교문동 3`, 5.0, 3, 37.5986, 127.1355],
    [`샘플 ${word} 옆동네`, "대한민국 경기도 남양주시 다산동 5", 4.8, 900, 37.6123, 127.1556],
    [`샘플 ${word} 갈매점`, `대한민국 경기도 ${region} 갈매동 6`, 4.4, 140, 37.6347, 127.1146],
  ];
  return rows.map(([name, address, rating, ratingCount, lat, lng], i) => ({
    kakaoId: `g:mock-r${i + 1}`,
    name,
    category: q || "음식점",
    categoryPath: q || "음식점",
    address,
    roadAddress: address.replace("대한민국 ", ""),
    phone: "",
    lat,
    lng,
    kakaoUrl: "https://maps.google.com/",
    source: "google" as const,
    info: { ...mockInfo(""), googleName: name, rating, ratingCount, reviews: undefined },
  }));
}
