import "server-only";
import type { OpeningPeriod, PlaceCandidate, PlaceInfo } from "./types";
import { distanceM } from "./geo";
import { namesMatch } from "./link";
import { googleErrorHint } from "./googleError";
import { UpstreamError } from "./server";

const FIELDS = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.rating",
  "places.userRatingCount",
  "places.googleMapsUri",
  "places.regularOpeningHours",
  "places.businessStatus",
  "places.priceLevel",
  "places.priceRange",
  "places.editorialSummary",
  "places.reviews",
  "places.utcOffsetMinutes",
].join(",");

/** 검색용 필드 (리뷰 제외 — 상세 화면 [새로고침]에서만 조회해 비용 절감) */
const SEARCH_FIELDS = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.formattedAddress",
  "places.shortFormattedAddress",
  "places.primaryTypeDisplayName",
  "places.internationalPhoneNumber",
  "places.googleMapsUri",
  "places.rating",
  "places.userRatingCount",
  "places.regularOpeningHours",
  "places.businessStatus",
  "places.utcOffsetMinutes",
  "places.priceLevel",
  "places.priceRange",
].join(",");

/** 장소 ID로 상세 조회할 때 필드 (places. 접두어 없음) */
const DETAIL_FIELDS = FIELDS.split(",").map((f) => f.replace(/^places\./, "")).join(",");

type GPlace = {
  id: string;
  displayName?: { text: string };
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  regularOpeningHours?: { periods?: OpeningPeriod[]; weekdayDescriptions?: string[] };
  businessStatus?: string;
  utcOffsetMinutes?: number;
  formattedAddress?: string;
  shortFormattedAddress?: string;
  primaryTypeDisplayName?: { text?: string };
  internationalPhoneNumber?: string;
  priceLevel?: string;
  priceRange?: { startPrice?: GMoney; endPrice?: GMoney };
  editorialSummary?: { text?: string };
  reviews?: {
    rating?: number;
    text?: { text?: string };
    originalText?: { text?: string };
    relativePublishTimeDescription?: string;
    authorAttribution?: { displayName?: string };
  }[];
};

type GMoney = { currencyCode?: string; units?: string };

const PRICE_LEVEL: Record<string, string> = {
  PRICE_LEVEL_FREE: "무료",
  PRICE_LEVEL_INEXPENSIVE: "저렴",
  PRICE_LEVEL_MODERATE: "보통",
  PRICE_LEVEL_EXPENSIVE: "비쌈",
  PRICE_LEVEL_VERY_EXPENSIVE: "매우 비쌈",
};

/**
 * 가격대 표기. 예) priceRange 10000~20000 KRW → "10,000~20,000원",
 * 범위가 없으면 priceLevel MODERATE → "보통"
 */
export function formatPrice(range?: GPlace["priceRange"], level?: string): string | undefined {
  const money = (m?: GMoney) => (m?.units ? Number(m.units).toLocaleString("ko-KR") : "");
  const unit = (range?.startPrice?.currencyCode ?? "KRW") === "KRW" ? "원" : ` ${range?.startPrice?.currencyCode}`;
  const a = money(range?.startPrice);
  const b = money(range?.endPrice);
  if (a && b) return `${a}~${b}${unit}`;
  if (a) return `${a}${unit} 이상`;
  return level ? PRICE_LEVEL[level] : undefined;
}

/**
 * 카카오에서 찾은 식당을 Google Places(New) Text Search로 매칭해 영업시간·평점을 가져온다.
 * 매칭 기준: 반경 300m 이내 + 이름 포함관계, 없으면 80m 이내 최근접 1곳. 둘 다 없으면 null.
 */
export async function googlePlaceInfo(p: {
  name: string;
  address?: string;
  lat: number;
  lng: number;
}): Promise<PlaceInfo | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) throw new UpstreamError("google", 500, "GOOGLE_PLACES_API_KEY 미설정");

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": FIELDS,
    },
    body: JSON.stringify({
      textQuery: p.name,
      languageCode: "ko",
      regionCode: "KR",
      pageSize: 5,
      locationBias: {
        circle: { center: { latitude: p.lat, longitude: p.lng }, radius: 500 },
      },
    }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new UpstreamError("google", res.status, text);
    err.hint = googleErrorHint(res.status, text);
    throw err;
  }
  const body = (await res.json()) as { places?: GPlace[] };

  const scored = (body.places ?? [])
    .filter((g) => g.location)
    .map((g) => ({
      g,
      d: distanceM({ lat: p.lat, lng: p.lng }, { lat: g.location!.latitude, lng: g.location!.longitude }),
      nameOk: namesMatch(p.name, g.displayName?.text ?? ""),
    }))
    .sort((a, b) => a.d - b.d);

  const best = scored.find((s) => s.nameOk && s.d <= 300) ?? scored.find((s) => s.d <= 80);
  if (!best) return null;

  return toInfo(best.g);
}


function toInfo(g: GPlace): PlaceInfo {
  return {
    googlePlaceId: g.id,
    googleName: g.displayName?.text ?? "",
    rating: g.rating,
    ratingCount: g.userRatingCount,
    mapsUri: g.googleMapsUri,
    weekdayText: g.regularOpeningHours?.weekdayDescriptions ?? [],
    periods: g.regularOpeningHours?.periods ?? [],
    businessStatus: g.businessStatus,
    utcOffsetMinutes: g.utcOffsetMinutes,
    priceText: formatPrice(g.priceRange, g.priceLevel),
    summary: g.editorialSummary?.text,
    // 검색 결과에는 리뷰가 없으므로 undefined로 두어 상세 화면에서 [새로고침] 안내
    reviews: g.reviews
      ?.map((r) => ({
        author: r.authorAttribution?.displayName ?? "Google 사용자",
        rating: r.rating ?? 0,
        text: (r.text?.text ?? r.originalText?.text ?? "").trim(),
        when: r.relativePublishTimeDescription ?? "",
      }))
      .filter((r) => r.text)
      .slice(0, 3),
    fetchedAt: new Date().toISOString(),
  };
}

async function googlePost(path: string, fieldMask: string, body: unknown): Promise<GPlace[]> {
  return (await googlePostRaw(path, fieldMask, body)).places ?? [];
}

async function googlePostRaw(
  path: string,
  fieldMask: string,
  body: unknown,
): Promise<{ places?: GPlace[]; nextPageToken?: string }> {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) throw new UpstreamError("google", 500, "GOOGLE_PLACES_API_KEY 미설정");
  const res = await fetch(`https://places.googleapis.com/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new UpstreamError("google", res.status, text);
    err.hint = googleErrorHint(res.status, text);
    throw err;
  }
  return (await res.json()) as { places?: GPlace[]; nextPageToken?: string };
}

/** Google 장소 → 앱 공통 후보 형식 (kakaoId = "g:<placeId>") */
function toCandidate(g: GPlace, from?: { lat: number; lng: number }): PlaceCandidate {
  const lat = g.location?.latitude ?? 0;
  const lng = g.location?.longitude ?? 0;
  const category = g.primaryTypeDisplayName?.text ?? "음식점";
  return {
    kakaoId: `g:${g.id}`,
    name: g.displayName?.text ?? "",
    category,
    categoryPath: category,
    address: g.formattedAddress ?? "",
    roadAddress: g.shortFormattedAddress ?? "",
    phone: g.internationalPhoneNumber ?? "",
    lat,
    lng,
    kakaoUrl: g.googleMapsUri ?? `https://www.google.com/maps/place/?q=place_id:${g.id}`,
    distanceM: from ? Math.round(distanceM(from, { lat, lng })) : undefined,
    source: "google",
    info: toInfo(g),
  };
}

/**
 * 해외(또는 카카오에 없는 식당) 검색. Google 호출 1회.
 * - 검색어 있음: Text Search (현재 위치 주변 우선)
 * - 검색어 없음: Nearby Search (반경 내 음식점/카페, 거리순)
 * 예) 도쿄 신주쿠에서 q="라멘" → 신주쿠 주변 라멘집 20곳 (영업시간·평점 포함)
 */
export async function googleSearch(opts: {
  query?: string;
  lat?: number;
  lng?: number;
  radius: number;
  type: "restaurant" | "cafe" | "";
}): Promise<PlaceCandidate[]> {
  const from = opts.lat != null && opts.lng != null ? { lat: opts.lat, lng: opts.lng } : undefined;
  const circle = from
    ? { circle: { center: { latitude: from.lat, longitude: from.lng }, radius: Math.min(opts.radius, 50000) } }
    : undefined;
  let places: GPlace[];
  if (opts.query) {
    places = await googlePost("places:searchText", SEARCH_FIELDS, {
      textQuery: opts.query,
      languageCode: "ko",
      pageSize: 20,
      ...(opts.type ? { includedType: opts.type } : {}),
      ...(circle ? { locationBias: circle } : {}),
    });
  } else {
    if (!circle) return [];
    places = await googlePost("places:searchNearby", SEARCH_FIELDS, {
      includedTypes: [opts.type || "restaurant"],
      maxResultCount: 20,
      rankPreference: "DISTANCE",
      languageCode: "ko",
      locationRestriction: circle,
    });
  }
  const items = places.filter((g) => g.location).map((g) => toCandidate(g, from));
  return from ? items.sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0)) : items;
}

/**
 * 지역 + 음식 종류 검색 (거리 제한 없음). Google Text Search 1회, 최대 20곳.
 * 예) region "구리시", query "칼국수", minRating 4 → "구리시 칼국수" 중 ★4.0 이상
 * - pageToken: 이전 응답의 nextPageToken으로 다음 20곳 (Google 최대 60곳)
 * - from: 내 위치(거리 표시용, 검색 범위에는 영향 없음)
 */
export async function googleRegionSearch(opts: {
  region: string;
  query: string;
  type: "restaurant" | "cafe";
  minRating: number;
  pageToken?: string;
  from?: { lat: number; lng: number };
}): Promise<{ items: PlaceCandidate[]; nextPageToken?: string }> {
  const word = opts.query || (opts.type === "cafe" ? "카페" : "맛집");
  const r = await googlePostRaw("places:searchText", `${SEARCH_FIELDS},nextPageToken`, {
    textQuery: `${opts.region} ${word}`,
    languageCode: "ko",
    regionCode: "KR",
    pageSize: 20,
    includedType: opts.type,
    ...(opts.minRating > 0 ? { minRating: opts.minRating } : {}),
    ...(opts.pageToken ? { pageToken: opts.pageToken } : {}),
  });
  const items = (r.places ?? []).filter((g) => g.location).map((g) => toCandidate(g, opts.from));
  return { items, nextPageToken: r.nextPageToken };
}

/** 저장된 Google 장소의 영업정보 갱신 (장소 ID로 직접 조회, 리뷰 포함) */
export async function googlePlaceDetails(placeId: string): Promise<PlaceInfo | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) throw new UpstreamError("google", 500, "GOOGLE_PLACES_API_KEY 미설정");
  const res = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=ko`,
    {
      headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": DETAIL_FIELDS },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new UpstreamError("google", res.status, text);
    err.hint = googleErrorHint(res.status, text);
    throw err;
  }
  return toInfo((await res.json()) as GPlace);
}

/**
 * 구글 지도 ftid로 장소 이름·좌표 찾기 (이름 없는 공유 링크용, 1회 호출)
 * 예) ftid 0x357b…:0x939f… → ftidToPlaceId → "ChIJxc7Hx01Ze…" → { name: "고기리막국수", lat, lng }
 */
export async function googlePlaceById(placeId: string): Promise<{ name: string; lat?: number; lng?: number } | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) return null;
  const res = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=ko`,
    {
      headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "id,displayName,location" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    console.info("[resolve] place by ftid failed", res.status, (await res.text().catch(() => "")).slice(0, 200));
    return null;
  }
  const g = (await res.json()) as GPlace;
  const name = g.displayName?.text?.trim();
  if (!name) return null;
  return { name, lat: g.location?.latitude, lng: g.location?.longitude };
}
