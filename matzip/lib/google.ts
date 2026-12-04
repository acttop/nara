import "server-only";
import type { OpeningPeriod, PlaceInfo } from "./types";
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
].join(",");

type GPlace = {
  id: string;
  displayName?: { text: string };
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  regularOpeningHours?: { periods?: OpeningPeriod[]; weekdayDescriptions?: string[] };
  businessStatus?: string;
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

  const g = best.g;
  return {
    googlePlaceId: g.id,
    googleName: g.displayName?.text ?? "",
    rating: g.rating,
    ratingCount: g.userRatingCount,
    mapsUri: g.googleMapsUri,
    weekdayText: g.regularOpeningHours?.weekdayDescriptions ?? [],
    periods: g.regularOpeningHours?.periods ?? [],
    businessStatus: g.businessStatus,
    priceText: formatPrice(g.priceRange, g.priceLevel),
    summary: g.editorialSummary?.text,
    reviews: (g.reviews ?? [])
      .map((r) => ({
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

