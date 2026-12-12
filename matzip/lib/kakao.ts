import "server-only";
import type { PlaceCandidate } from "./types";
import { kakaoErrorHint } from "./kakaoError";
import { UpstreamError } from "./server";

const BASE = "https://dapi.kakao.com/v2/local/search";

export type KakaoCategory = "FD6" | "CE7" | "";

type KakaoDoc = {
  id: string;
  place_name: string;
  category_name: string;
  phone: string;
  address_name: string;
  road_address_name: string;
  x: string;
  y: string;
  place_url: string;
  distance?: string;
};

function toCandidate(d: KakaoDoc): PlaceCandidate {
  const path = d.category_name.split(">").map((s) => s.trim()).filter(Boolean);
  return {
    kakaoId: d.id,
    name: d.place_name,
    category: path[path.length - 1] ?? "",
    categoryPath: path.join(" > "),
    address: d.address_name,
    roadAddress: d.road_address_name,
    phone: d.phone,
    lat: Number(d.y),
    lng: Number(d.x),
    kakaoUrl: d.place_url.replace(/^http:/, "https:"),
    distanceM: d.distance ? Number(d.distance) : undefined,
  };
}

/**
 * 카카오 로컬 검색.
 * - query가 있으면 키워드 검색, 없으면 카테고리(음식점/카페) 주변 검색
 * - 좌표가 있으면 거리(distance)가 함께 내려온다
 */
export async function kakaoSearch(opts: {
  query?: string;
  lat?: number;
  lng?: number;
  radius?: number;
  category: KakaoCategory;
  sort?: "distance" | "accuracy";
  size?: number;
  /** true면 반경 제한 없이 전국에서 이름 정확도순 (거리는 좌표가 있으면 함께 표시) */
  nationwide?: boolean;
}): Promise<PlaceCandidate[]> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) throw new UpstreamError("kakao", 500, "KAKAO_REST_API_KEY 미설정");

  const hasCoords = opts.lat != null && opts.lng != null;
  const query = opts.query?.trim();
  if (!query && !(hasCoords && opts.category)) return [];

  const params = new URLSearchParams({ size: String(opts.size ?? 15) });
  if (query) params.set("query", query);
  if (opts.category) params.set("category_group_code", opts.category);
  if (hasCoords) {
    params.set("x", String(opts.lng));
    params.set("y", String(opts.lat));
    if (opts.nationwide) {
      params.set("sort", "accuracy");
    } else {
      params.set("radius", String(Math.min(Math.max(opts.radius ?? 1000, 100), 20000)));
      params.set("sort", opts.sort ?? "distance");
    }
  }

  const endpoint = query ? "keyword.json" : "category.json";
  const res = await fetch(`${BASE}/${endpoint}?${params}`, {
    headers: { Authorization: `KakaoAK ${key}` },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new UpstreamError("kakao", res.status, text);
    err.hint = kakaoErrorHint(res.status, text);
    throw err;
  }
  const body = (await res.json()) as { documents: KakaoDoc[] };
  return body.documents.map(toCandidate);
}

/**
 * 좌표 → 행정동 이름. 예) (37.5665, 126.978) → "중구 명동"
 * 카카오 로컬 coord2regioncode (검색과 같은 키·무료 한도)
 */
export async function kakaoRegionName(lat: number, lng: number): Promise<string | null> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) throw new UpstreamError("kakao", 500, "KAKAO_REST_API_KEY 미설정");
  const res = await fetch(`${BASE.replace("/search", "/geo")}/coord2regioncode.json?x=${lng}&y=${lat}`, {
    headers: { Authorization: `KakaoAK ${key}` },
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new UpstreamError("kakao", res.status, text);
    err.hint = kakaoErrorHint(res.status, text);
    throw err;
  }
  const body = (await res.json()) as {
    documents: { region_type: string; region_2depth_name: string; region_3depth_name: string }[];
  };
  const d = body.documents.find((x) => x.region_type === "H") ?? body.documents[0];
  return d ? `${d.region_2depth_name} ${d.region_3depth_name}`.trim() : null;
}
