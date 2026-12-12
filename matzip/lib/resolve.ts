import "server-only";
import { isInKorea } from "@/lib/geo";
import { googlePlaceById, googleSearch } from "@/lib/google";
import { kakaoSearch } from "@/lib/kakao";
import {
  cleanPageTitle,
  extractShareText,
  ftidToPlaceId,
  isAddressOnly,
  isCountryOnly,
  looksLikeAddress,
  nameCandidates,
  parseGoogleMapsHtml,
  parseGoogleMapsUrl,
  splitAddressName,
  splitRegionName,
  trustedSource,
} from "@/lib/link";
import { mockGoogleSearch, mockSearch } from "@/lib/mock";
import {
  UpstreamError,
  isMock,
} from "@/lib/server";
import type { ResolveLinkResult } from "@/lib/types";

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const UA_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_HOPS = 5;
const MAX_HTML = 512 * 1024;

/** 신뢰 출처 도메인 안에서만 리다이렉트를 따라간다 (임의 URL 요청 방지) */
async function followTrusted(
  url: string,
  ua: string = UA,
): Promise<{ finalUrl: string; html: string; hops: string[]; status?: string }> {
  let current = url;
  const hops: string[] = [];
  for (let i = 0; i <= MAX_HOPS; i++) {
    hops.push(current);
    if (!trustedSource(current)) return { finalUrl: current, html: "", hops };
    const res = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": ua, "Accept-Language": "ko-KR,ko;q=0.9" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) {
      return { finalUrl: current, html: "", hops, status: `${res.status} ${res.headers.get("content-type") ?? ""}` };
    }
    const html = (await res.text()).slice(0, MAX_HTML);
    return { finalUrl: current, html, hops };
  }
  return { finalUrl: current, html: "", hops };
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

export type ResolveOutcome = { result: ResolveLinkResult; googleCalls: number; error?: string; hops?: string[] };

/**
 * 공유 텍스트(링크) → 식당명 추출 → 카카오(해외는 Google) 후보 목록.
 * /api/resolve-link(앱)와 /api/quick-add(iOS 단축어)가 함께 쓴다.
 * budget: 남은 Google 호출 수 (undefined = 제한 없음)
 */
export async function resolveShare(
  text: string,
  userLat: number | null | undefined,
  userLng: number | null | undefined,
  budget: number | undefined,
): Promise<ResolveOutcome> {
  const hopsBox = { hops: [] as string[], calls: 0 };
  const out = await resolveShareInner(text, userLat, userLng, budget, hopsBox);
  return { ...out, googleCalls: out.googleCalls + hopsBox.calls, hops: hopsBox.hops };
}

async function resolveShareInner(
  text: string,
  userLat: number | null | undefined,
  userLng: number | null | undefined,
  budget: number | undefined,
  hopsBox: { hops: string[]; calls: number },
): Promise<ResolveOutcome> {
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
      let { finalUrl, html, hops, status } = await followTrusted(url);
      // 구글 단축 링크가 가끔 리다이렉트 없이 응답함 → 다른 브라우저 정보로 한 번 더
      if (hops.length === 1 && !html) {
        console.info("[resolve] retry short link", status);
        ({ finalUrl, html, hops, status } = await followTrusted(url, UA_DESKTOP));
      }
      hopsBox.hops = hops.map((h) => h.slice(0, 300));
      // 리다이렉트 중간 주소에만 이름(?q=)이 있는 경우가 있어 거쳐 간 주소를 모두 본다 (마지막 주소 우선)
      for (const h of [...hops].reverse()) {
        const g = parseGoogleMapsUrl(h);
        if (!title && g.name) title = g.name;
        if (!result.coords && g.coords) result.coords = g.coords;
      }
      kakaoId =
        finalUrl.match(/place\.map\.kakao\.com\/(?:m\/)?(\d+)/)?.[1] ??
        // 카카오맵 앱 공유: https://applink.map.kakao.com/place?id=8074770 (이 페이지에는 장소 이름이 없음)
        hops.map((h) => h.match(/map\.kakao\.com\/[^?#]*place[^?#]*\?(?:[^#]*&)?id=(\d+)/)?.[1]).find(Boolean);
      const naverId = finalUrl.match(/place\/(\d+)/)?.[1];
      if (!title && html) title = pageTitle(html);
      // 구글 지도 중간 페이지: 본문 안의 장소 주소(/maps/place/이름 또는 ?q=이름)에서 찾기
      if (!title && html && source === "구글 지도") {
        const inner = html
          .replace(/\\u0026/g, "&")
          .replace(/&amp;/g, "&")
          .match(/https?:\/\/(?:www\.|maps\.)?google\.[a-z.]+\/maps(?:\/place\/[^"'\s<>]+|[^"'\s<>]*[?&]q=[^"'\s<>]+)/);
        if (inner) {
          const g = parseGoogleMapsUrl(inner[0]);
          if (g.name) title = g.name;
          if (!result.coords && g.coords) result.coords = g.coords;
        }
      }
      // 검색 목록에서 공유한 링크: ?ftid=… 만 있고 이름이 없음 → 페이지 데이터에서 찾기
      const ftid = hops.map((h) => h.match(/[?&]ftid=(0x[0-9a-f]+:0x[0-9a-f]+)/i)?.[1]).find(Boolean);
      if (!title && html && source === "구글 지도") {
        const g = parseGoogleMapsHtml(html, ftid);
        if (g.name) title = g.name;
        if (!result.coords && g.coords) result.coords = g.coords;
      }
      // 나라 이름만 나온 제목("United States")은 버리고, ftid로 Google 장소를 직접 조회
      if (title && isCountryOnly(title)) title = "";
      const placeId = ftid ? ftidToPlaceId(ftid) : null;
      // 주소만 있는 제목("경기도 … 동천로448번길 37")도 ftid로 가게 이름을 붙임 → "주소 이름"
      const addrOnly = !!title && isAddressOnly(title);
      if ((!title || addrOnly) && placeId && (budget === undefined || budget > 0)) {
        hopsBox.calls++;
        if (budget !== undefined) budget--;
        const g = await googlePlaceById(placeId).catch(() => null);
        if (g) {
          title = addrOnly ? `${title} ${g.name}` : g.name;
          if (!result.coords && g.lat != null && g.lng != null) result.coords = { lat: g.lat, lng: g.lng };
        }
      }
      if (!title) {
        // 진단용: 이름을 못 찾은 링크가 어디로 이어졌는지 (쿼리는 앞부분만)
        const at = ftid && html ? html.indexOf(ftid) : -1;
        console.info(
          "[resolve] no title",
          hops.map((h) => h.slice(0, 160)),
          html ? `html ${html.length}B` : "no html",
          (html.match(/<meta[^>]+>/gi) ?? []).slice(0, 8).map((m) => m.slice(0, 160)),
          at >= 0 ? `ftid@${at}: ${html.slice(at, at + 300)}` : "ftid not in html",
          `<title>${html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? ""}`,
          status ?? "",
        );
      }
      if (!title && kakaoId && !/place\.map\.kakao\.com/.test(finalUrl)) {
        const { html: placeHtml } = await followTrusted(`https://place.map.kakao.com/${kakaoId}`);
        title = pageTitle(placeHtml);
      }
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

  // 제목이 주소("베트남 Đà Nẵng")로 나오면 공유 텍스트의 가게 이름을 먼저 쓰고, 나머지는 다시 찾기용으로 둠
  const names = nameCandidates(title, hints);
  result.query = names[0] ?? "";
  result.alts = names.slice(1, 3);
  if (!result.query) {
    result.note = "링크에서 식당 이름을 찾지 못했습니다. 아래에 식당 이름을 직접 입력해 주세요.";
    return { result, googleCalls: 0 };
  }

  const near = result.coords ?? (userLat != null && userLng != null ? { lat: userLat, lng: userLng } : undefined);
  // 좌표가 없어도 검색어가 해외 주소("베트남 …")로 시작하면 해외로 보고 Google에서 찾음
  const abroad =
    (near != null && !isInKorea(near)) || (looksLikeAddress(result.query) && !/^대한민국/.test(result.query.trim()));

  // 해외 링크(또는 카카오에 없는 식당)는 Google에서 찾기. 오늘 한도가 남았을 때만.
  const viaGoogle = async () => {
    if (budget != null && budget <= 0) {
      result.note = "오늘 Google 호출 한도를 모두 사용해 해외 식당을 찾지 못했습니다. (한도 변경: 설정 탭)";
      return { result, googleCalls: 0 };
    }
    result.candidates = isMock()
      ? mockGoogleSearch("", near?.lat, near?.lng)
      : await googleSearch({ query: result.query, lat: near?.lat, lng: near?.lng, radius: 20000, type: "" });
    result.source = `${result.source} · Google 검색`;
    return { result, googleCalls: 1 };
  };

  if (isMock()) {
    if (abroad) return viaGoogle();
    const byName = mockSearch(result.query, userLat ?? undefined, userLng ?? undefined);
    result.candidates = (byName.length ? byName : mockSearch("", userLat ?? undefined, userLng ?? undefined)).slice(0, 3);
    return { result, googleCalls: 0 };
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
    // "경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기"처럼 주소가 붙은 검색어 → 이름만으로 다시
    const bare = splitAddressName(result.query).name;
    if (items.length === 0 && bare !== result.query) {
      items = await kakaoSearch({ query: bare, lat: near?.lat, lng: near?.lng, radius: 20000, sort: "accuracy", category: "", size: 10 });
    }
    // "서울특별시 종로구 계동길 북촌 한옥마을"처럼 지역·도로가 앞에 붙으면, 전체로 찾은 결과가 엉뚱할 수 있어
    // 이름만으로도 찾아 앞에 둔다 (예: 전체 → 북촌문화센터…, 이름 "북촌 한옥마을" → 북촌한옥마을)
    const nameOnly = splitRegionName(bare).name;
    if (nameOnly !== bare && nameOnly !== result.query) {
      const more = await kakaoSearch({ query: nameOnly, lat: near?.lat, lng: near?.lng, radius: 20000, sort: "accuracy", category: "", size: 10 });
      const seen = new Set(more.map((c) => c.kakaoId));
      items = [...more, ...items.filter((c) => !seen.has(c.kakaoId))];
    }
    if (items.length === 0) return await viaGoogle();
    if (kakaoId) {
      items.sort((a, b) => Number(b.kakaoId === kakaoId) - Number(a.kakaoId === kakaoId));
      if (items[0]?.kakaoId === kakaoId) result.matchedId = kakaoId;
    }
    result.candidates = items;
    return { result, googleCalls: 0 };
  } catch (e) {
    console.error("[resolve-link]", e);
    const msg = e instanceof UpstreamError && e.hint ? e.hint : "식당 검색 중 오류가 발생했습니다.";
    return { result, googleCalls: 0, error: msg };
  }
}
