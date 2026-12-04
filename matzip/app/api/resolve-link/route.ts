import { NextRequest, NextResponse } from "next/server";
import { isInKorea } from "@/lib/geo";
import { googleSearch } from "@/lib/google";
import { kakaoSearch } from "@/lib/kakao";
import {
  cleanPageTitle,
  extractShareText,
  parseGoogleMapsUrl,
  trustedSource,
} from "@/lib/link";
import { mockGoogleSearch, mockSearch } from "@/lib/mock";
import {
  UpstreamError,
  checkAccess,
  googleBudget,
  isMock,
  jsonError,
  parseCoord,
  withGoogleCalls,
} from "@/lib/server";
import type { ResolveLinkResult } from "@/lib/types";

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const MAX_HOPS = 5;
const MAX_HTML = 512 * 1024;

/** 신뢰 출처 도메인 안에서만 리다이렉트를 따라간다 (임의 URL 요청 방지) */
async function followTrusted(url: string): Promise<{ finalUrl: string; html: string }> {
  let current = url;
  for (let i = 0; i <= MAX_HOPS; i++) {
    if (!trustedSource(current)) return { finalUrl: current, html: "" };
    const res = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) {
      return { finalUrl: current, html: "" };
    }
    const html = (await res.text()).slice(0, MAX_HTML);
    return { finalUrl: current, html };
  }
  return { finalUrl: current, html: "" };
}

function pageTitle(html: string): string {
  const og =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1];
  const t = og ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? "";
  const cleaned = cleanPageTitle(t);
  // 서비스 기본 제목은 식당명이 아님
  return /^(네이버\s*지도|NAVER|카카오맵|Kakao\s*Map|Google\s*(지도|Maps))$/i.test(cleaned) ? "" : cleaned;
}

/**
 * POST /api/resolve-link  { text: "공유 텍스트 또는 링크", lat?, lng? }
 * 링크에서 식당명을 뽑고 카카오 로컬에서 후보를 찾아 반환한다.
 */
export async function POST(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { text?: string; lat?: number; lng?: number };
  const text = String(body.text ?? "").slice(0, 2000);
  if (!text.trim()) return jsonError(400, "bad_request", "링크 또는 공유 텍스트를 입력해 주세요.");
  const userLat = parseCoord(body.lat == null ? null : String(body.lat), -90, 90);
  const userLng = parseCoord(body.lng == null ? null : String(body.lng), -180, 180);

  const { url, hints } = extractShareText(text);
  const source = url ? trustedSource(url) : null;
  const result: ResolveLinkResult = {
    url,
    source: source ?? (url ? "기타 링크" : "텍스트"),
    query: "",
    candidates: [],
  };

  let kakaoId: string | undefined;
  let title = "";
  if (url && source && !isMock()) {
    try {
      const { finalUrl, html } = await followTrusted(url);
      const g = parseGoogleMapsUrl(finalUrl);
      if (g.name) title = g.name;
      if (g.coords) result.coords = g.coords;
      kakaoId = finalUrl.match(/place\.map\.kakao\.com\/(?:m\/)?(\d+)/)?.[1];
      const naverId = finalUrl.match(/place\/(\d+)/)?.[1];
      if (!title && html) title = pageTitle(html);
      if (!title && naverId && /naver/.test(finalUrl)) {
        const { html: placeHtml } = await followTrusted(`https://m.place.naver.com/place/${naverId}/home`);
        title = pageTitle(placeHtml);
      }
    } catch (e) {
      console.warn("[resolve-link] fetch failed", e);
    }
  } else if (url && !source) {
    result.note = "신뢰 출처(네이버·카카오·구글 지도)가 아닌 링크라 페이지는 열지 않고, 함께 붙여넣은 텍스트로 찾았습니다.";
  }
  if (url && source && isMock()) title = parseGoogleMapsUrl(url).name ?? "";

  result.query = title || hints[0] || "";
  if (!result.query) {
    result.note = "링크에서 식당 이름을 찾지 못했습니다. 아래에 식당 이름을 직접 입력해 주세요.";
    return NextResponse.json(result);
  }

  const near = result.coords ?? (userLat != null && userLng != null ? { lat: userLat, lng: userLng } : undefined);
  const abroad = near != null && !isInKorea(near);

  // 해외 링크(또는 카카오에 없는 식당)는 Google에서 찾기. 오늘 한도가 남았을 때만.
  const viaGoogle = async () => {
    const budget = googleBudget(req);
    if (budget != null && budget <= 0) {
      result.note = "오늘 Google 호출 한도를 모두 사용해 해외 식당을 찾지 못했습니다. (한도 변경: 설정 탭)";
      return withGoogleCalls(NextResponse.json(result), 0);
    }
    result.candidates = isMock()
      ? mockGoogleSearch("", near?.lat, near?.lng)
      : await googleSearch({ query: result.query, lat: near?.lat, lng: near?.lng, radius: 20000, type: "" });
    result.source = `${result.source} · Google 검색`;
    return withGoogleCalls(NextResponse.json(result), 1);
  };

  if (isMock()) {
    if (abroad) return viaGoogle();
    result.candidates = mockSearch("", userLat, userLng).slice(0, 3);
    return NextResponse.json(result);
  }

  try {
    if (abroad) return await viaGoogle();
    let items = await kakaoSearch({
      query: result.query,
      lat: near?.lat,
      lng: near?.lng,
      radius: 20000,
      sort: "accuracy",
      category: "",
      size: 10,
    });
    if (items.length === 0 && near) {
      items = await kakaoSearch({ query: result.query, category: "", size: 10 });
    }
    if (items.length === 0) return await viaGoogle();
    if (kakaoId) items.sort((a, b) => Number(b.kakaoId === kakaoId) - Number(a.kakaoId === kakaoId));
    result.candidates = items;
    return withGoogleCalls(NextResponse.json(result), 0);
  } catch (e) {
    console.error("[resolve-link]", e);
    const msg = e instanceof UpstreamError && e.hint ? e.hint : "식당 검색 중 오류가 발생했습니다.";
    return jsonError(502, "upstream_error", msg);
  }
}
