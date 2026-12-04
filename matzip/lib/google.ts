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
};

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
    fetchedAt: new Date().toISOString(),
  };
}

