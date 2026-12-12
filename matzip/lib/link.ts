/**
 * 공유 텍스트/링크에서 URL과 식당명 힌트를 뽑아낸다.
 *
 * 예) 네이버 지도 공유 텍스트
 *   "[네이버 지도]\n을지로 노가리골목 만선호프\n서울 중구 을지로13길 19\nhttps://naver.me/abc"
 *   → { url: "https://naver.me/abc", hints: ["을지로 노가리골목 만선호프", "서울 중구 을지로13길 19"] }
 */
export function extractShareText(raw: string): { url: string | null; hints: string[] } {
  const text = raw.trim();
  const m = text.match(/https?:\/\/[^\s<>"']+/);
  // iOS 단축어가 붙이는 ?g_st=com.apple.shortcuts.Run-Workflow.(null) 꼬리는 떼어야 구글이 링크를 연다
  const url = m
    ? m[0]
        .replace(/[?&]g_st=[^&#]*/, "")
        .replace(/^([^?]*)&/, "$1?")
        .replace(/[),.]+$/, "")
    : null;
  const hints = text
    .replace(/https?:\/\/[^\s<>"']+/g, "\n")
    .split(/\n+/)
    .map((l) => l.replace(/^\[[^\]]*\]\s*/, "").trim())
    .filter((l) => l.length >= 2 && l.length <= 60);
  return { url, hints };
}

/** 나라 이름으로 시작하는 줄은 장소 이름이 아니라 주소로 본다. 예) "베트남 Đà Nẵng", "United States", "일본 〒530-0001 …" */
const COUNTRY_HEAD =
  /^(대한민국|일본|중국|대만|홍콩|마카오|베트남|태국|필리핀|싱가포르|말레이시아|인도네시아|캄보디아|라오스|미국|캐나다|멕시코|영국|프랑스|독일|이탈리아|스페인|포르투갈|스위스|체코|오스트리아|튀르키예|호주|뉴질랜드|괌|사이판|United States|USA|Japan|China|Taiwan|Hong Kong|Vietnam|Viet Nam|Thailand|Philippines|Singapore|Malaysia|Indonesia|France|Italy|Spain|Germany|United Kingdom|Australia)(\s|,|$)/i;
export function looksLikeAddress(s: string): boolean {
  const t = s.trim();
  return COUNTRY_HEAD.test(t) || /〒/.test(t);
}

/** 나라 이름만 있는 제목("United States", "미국")은 가게 이름이 아님 */
export function isCountryOnly(s: string): boolean {
  const t = s.trim().replace(/[.,]$/, "");
  const m = t.match(COUNTRY_HEAD);
  return !!m && m[0].trim().replace(/,$/, "").length === t.length;
}

/**
 * 구글 지도 ftid("0x…:0x…") → Places API 장소 ID("ChIJ…")
 * 장소 ID는 두 64비트 값을 담은 protobuf를 base64url로 쓴 것이다.
 * 예) 0x89c25855c6480299:0x55194ec5a1ae072e → "ChIJmQJIxlVYwokRLgeuocVOGVU"
 */
export function ftidToPlaceId(ftid: string): string | null {
  const m = ftid.match(/^0x([0-9a-f]{1,16}):0x([0-9a-f]{1,16})$/i);
  if (!m) return null;
  const le = (hex: string) => {
    let v = BigInt("0x" + hex);
    const out: number[] = [];
    for (let i = 0; i < 8; i++) {
      out.push(Number(v & BigInt(255)));
      v >>= BigInt(8);
    }
    return out;
  };
  const bytes = [0x0a, 0x12, 0x09, ...le(m[1]), 0x11, ...le(m[2])];
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * 장소 이름 후보: 링크에서 찾은 제목 + 공유 텍스트 줄. 주소처럼 보이는 줄은 뒤로 미룬다.
 * 예) 제목 "베트남 Đà Nẵng", 텍스트 줄 ["Hội An Spa"] → ["Hội An Spa", "베트남 Đà Nẵng"]
 */
export function nameCandidates(title: string, hints: string[]): string[] {
  const all = [...new Set([title, ...hints].map((s) => s.trim()).filter((s) => s && !isCountryOnly(s)))];
  return [...all.filter((s) => !looksLikeAddress(s)), ...all.filter(looksLikeAddress)];
}

/** 링크를 열어볼 수 있는 신뢰 출처 (서버가 이 도메인만 요청한다) */
export const TRUSTED_HOSTS: { pattern: RegExp; source: string }[] = [
  { pattern: /(^|\.)naver\.me$/, source: "네이버 지도" },
  { pattern: /(^|\.)map\.naver\.com$/, source: "네이버 지도" },
  { pattern: /(^|\.)place\.naver\.com$/, source: "네이버 플레이스" },
  { pattern: /(^|\.)kko\.to$/, source: "카카오맵" },
  { pattern: /(^|\.)kko\.kakao\.com$/, source: "카카오맵" },
  { pattern: /(^|\.)map\.kakao\.com$/, source: "카카오맵" },
  { pattern: /(^|\.)place\.map\.kakao\.com$/, source: "카카오맵" },
  { pattern: /(^|\.)maps\.app\.goo\.gl$/, source: "구글 지도" },
  { pattern: /(^|\.)goo\.gl$/, source: "구글 지도" },
  { pattern: /(^|\.)google\.(com|co\.kr)$/, source: "구글 지도" },
];

export function trustedSource(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const hit = TRUSTED_HOSTS.find((h) => h.pattern.test(u.hostname));
    return hit ? hit.source : null;
  } catch {
    return null;
  }
}

/**
 * 구글 지도 장소 URL에서 이름과 좌표 추출
 * 예) https://www.google.com/maps/place/%EB%AA%BD%ED%83%84/@37.5345,126.9727,17z
 *     → { name: "몽탄", coords: { lat: 37.5345, lng: 126.9727 } }
 */
export function parseGoogleMapsUrl(url: string): {
  name?: string;
  coords?: { lat: number; lng: number };
} {
  const out: { name?: string; coords?: { lat: number; lng: number } } = {};
  const dec = (v: string) => {
    try {
      return decodeURIComponent(v.replace(/\+/g, " ")).trim();
    } catch {
      return v.trim();
    }
  };
  const latLng = /^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/;

  const nm = url.match(/\/maps\/(?:place|search)\/([^/@?]+)/);
  if (nm) out.name = dec(nm[1]);

  // 앱 공유 링크(maps.app.goo.gl)는 ?q=이름, 주소 형태로 열리는 경우가 많음
  // 예) https://maps.google.com/maps?q=방림메밀막국수 분점, 강원특별자치도 평창군 …&ftid=0x…
  if (!out.name) {
    const q = url.match(/[?&](?:q|query|destination)=([^&#]+)/)?.[1];
    if (q) {
      const v = dec(q);
      const ll = v.match(latLng);
      if (ll) out.coords = { lat: Number(ll[1]), lng: Number(ll[2]) };
      else if (!/^place_id:/i.test(v)) {
        // 해외 장소는 한국어 주소 순서로 "베트남 Đà Nẵng, …, Hội An Spa"처럼 나라가 먼저 옴 → 전체를 검색어로 (Google이 주소+이름으로 찾음)
        const first = v.split(/,\s*/)[0].trim();
        out.name = looksLikeAddress(first) && !/^대한민국/.test(first) ? v : first;
      }
    }
  }
  if (out.name && latLng.test(out.name)) {
    const ll = out.name.match(latLng)!;
    out.coords ??= { lat: Number(ll[1]), lng: Number(ll[2]) };
    out.name = undefined;
  }

  const c = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (c) out.coords = { lat: Number(c[1]), lng: Number(c[2]) };
  return out;
}

/** 페이지 제목에서 서비스명 꼬리표 제거. 예) "만선호프 : 네이버" → "만선호프" */
export function cleanPageTitle(title: string): string {
  return title
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+·\s+.*$/, "") // 구글 지도: "이름 · 주소"
    .replace(/\s*[:|\-–]\s*(네이버\s*(지도|플레이스)?|NAVER.*|카카오맵|Kakao\s*Map|Google\s*(지도|Maps)).*$/i, "")
    .trim();
}

/** 이름 비교용 정규화: 공백·기호 제거, 소문자 */
export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

/**
 * 검색어 앞뒤에 붙은 한국 도로명/지번 주소를 떼어 이름과 주소로 나눈다.
 * 구글 지도 앱 공유는 "?q=주소 이름" 형태로 오는 경우가 있다.
 * 예) "경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기"
 *     → { name: "청담동꿀꽈배기", address: "경기도 구리시 동구릉로85번길 11" }
 *     "만선호프" → { name: "만선호프", address: "" }
 */
const REGION_HEAD =
  /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|제주|충북|충남|전북|전남|경북|경남|충청[남북]|전라[남북]|경상[남북])(특별시|광역시|특별자치시|특별자치도|도|시)?$/;
const ADDR_TAIL = /^(\d+(-\d+)?(번지)?|\S+(로|길|동|리|읍|면|가)(\d+(-\d+)?)?(번길|번지)?(\d+(-\d+)?)?)$/;
export function splitAddressName(query: string): { name: string; address: string } {
  const q = query.trim().replace(/\s+/g, " ");
  const t = q.split(" ");
  if (t.length < 2) return { name: q, address: "" };
  // 주소가 앞에: 시·도로 시작 → 마지막 "번호" 토큰까지 주소
  if (REGION_HEAD.test(t[0])) {
    let last = -1;
    for (let i = 1; i < t.length - 1; i++) if (/\d/.test(t[i]) && ADDR_TAIL.test(t[i])) last = i;
    if (last > 0) return { name: t.slice(last + 1).join(" "), address: t.slice(0, last + 1).join(" ") };
  }
  // 주소가 뒤에: "이름 경기도 구리시 …"
  const at = t.findIndex((w, i) => i > 0 && REGION_HEAD.test(w) && t.slice(i + 1).some((x) => /\d/.test(x)));
  if (at > 0) return { name: t.slice(0, at).join(" "), address: t.slice(at).join(" ") };
  return { name: q, address: "" };
}

/**
 * 검색어 앞의 지역 이름(시·도, 시·군·구) 떼기. 구글 지도 공유는 "지역 이름"으로 오는 경우가 있음.
 * 예) "춘천시 남이섬" → { name: "남이섬", region: "춘천" } / "강원 춘천시 남이섬" → { name: "남이섬", region: "춘천" }
 *     "만선호프" → { name: "만선호프", region: "" } (지역 없음) / "강남구청" → 그대로 (한 단어)
 */
export function splitRegionName(query: string): { name: string; region: string } {
  const t = query.trim().replace(/\s+/g, " ").split(" ");
  let region = "";
  let stripped = false;
  while (t.length > 1 && (REGION_HEAD.test(t[0]) || /^[가-힣]{1,4}(시|군|구)$/.test(t[0]))) {
    const w = t.shift()!;
    stripped = true;
    if (!REGION_HEAD.test(w)) region = w.replace(/(시|군|구)$/, "");
  }
  // 지역 뒤에 이어지는 도로·동·번지도 뗌. 예) "서울특별시 종로구 계동길 북촌 한옥마을" → "북촌 한옥마을"
  while (stripped && t.length > 1 && ADDR_TAIL.test(t[0])) t.shift();
  return { name: t.join(" "), region };
}

/** 도로명 주소의 "도로+번호" 핵심. 예) "경기도 구리시 동구릉로85번길 11" → "동구릉로85번길11" */
/**
 * 이름 없이 주소만 있는 검색어인지. 구글 공유가 가게 이름 없이 주소만 줄 때가 있음.
 * 예) "경기도 용인시 동천동 동천로448번길 37" → true / "… 37 예송원 간장게장" → false
 */
export function isAddressOnly(s: string): boolean {
  const t = s.trim().replace(/\s+/g, " ").split(" ");
  return t.length >= 3 && REGION_HEAD.test(t[0]) && /^\d+(-\d+)?(번지)?$/.test(t[t.length - 1]) && !!roadKey(s);
}

export function roadKey(address: string): string {
  const m = address.replace(/\s+/g, " ").match(/(\S+(?:로|길)(?:\d+(?:번길|길))?)\s*(\d+(?:-\d+)?)/);
  return m ? `${m[1]}${m[2]}` : "";
}

export function namesMatch(a: string, b: string): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x);
}

/**
 * 구글 지도 페이지 HTML에서 장소 이름·좌표 찾기 (이름 없는 공유 링크용)
 * 예) 검색 목록에서 공유 → https://www.google.com/maps?ftid=0x3561…:0xa428… (이름 없음)
 *   1) <meta itemprop="name"> / og:title 의 "이름 · 주소"
 *   2) 페이지 데이터에서 ftid 바로 뒤에 오는 문자열 → "난다나 카페"
 *   3) og:image 지도 이미지의 center=37.68,128.71 → 좌표
 */
export function parseGoogleMapsHtml(html: string, ftid?: string): { name?: string; coords?: { lat: number; lng: number } } {
  const out: { name?: string; coords?: { lat: number; lng: number } } = {};
  const unesc = (s: string) =>
    s
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\(["\\/])/g, "$1");
  const plausible = (s: string) =>
    s.length >= 2 &&
    s.length <= 60 &&
    /[\p{L}]/u.test(s) &&
    !/^(0x|https?:|\/|www\.)/i.test(s) &&
    !/^(Google|구글)\s*(지도|Maps)?$/i.test(s) &&
    !/[{}<>=]/.test(s);

  const meta = (attr: string) =>
    html.match(new RegExp(`<meta[^>]+content="([^"]+)"[^>]+${attr}`, "i"))?.[1] ??
    html.match(new RegExp(`<meta[^>]+${attr}[^>]+content="([^"]+)"`, "i"))?.[1];
  for (const m of [meta(`itemprop="name"`), meta(`property="og:title"`)]) {
    const v = m ? cleanPageTitle(m) : "";
    if (v && plausible(v)) {
      out.name = v;
      break;
    }
  }

  if (!out.name && ftid) {
    let from = 0;
    for (let n = 0; n < 5; n++) {
      const i = html.indexOf(ftid, from);
      if (i < 0) break;
      from = i + ftid.length;
      const tail = unesc(html.slice(from, from + 400));
      for (const m of tail.matchAll(/"([^"]{2,60})"/g)) {
        const v = m[1].trim();
        if (plausible(v)) {
          out.name = v;
          break;
        }
      }
      if (out.name) break;
    }
  }

  const c = html.replace(/&amp;/g, "&").match(/staticmap\?[^"']*?center=(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/i);
  if (c) out.coords = { lat: Number(c[1]), lng: Number(c[2]) };
  return out;
}
