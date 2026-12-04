import type { SavedPlace } from "./types";

type SharePlace = Pick<SavedPlace, "name" | "category" | "roadAddress" | "address" | "kakaoId" | "kakaoUrl">;

/** 공유용 지도 링크 (카카오 장소 ID가 있으면 장소 페이지, 없으면 카카오맵 검색) */
export function shareMapUrl(p: SharePlace): string {
  if (p.kakaoId.startsWith("g:")) return p.kakaoUrl; // 해외 등 Google 장소 → 구글 지도
  if (/^\d+$/.test(p.kakaoId)) return `https://place.map.kakao.com/${p.kakaoId}`;
  return `https://map.kakao.com/?q=${encodeURIComponent(p.name)}`;
}

/**
 * 선택한 맛집을 메시지로 보낼 텍스트로 만든다.
 * 예)
 * [나의 맛집] 2곳
 *
 * 1. 만선호프 (호프)
 * 📍 서울 중구 을지로13길 19
 * 🗺 https://place.map.kakao.com/123
 * ...
 */
export function buildShareText(places: SharePlace[]): string {
  const blocks = places.map((p, i) => {
    const head = `${places.length > 1 ? `${i + 1}. ` : ""}${p.name}${p.category ? ` (${p.category})` : ""}`;
    const addr = p.roadAddress || p.address;
    return [head, addr && `📍 ${addr}`, `🗺 ${shareMapUrl(p)}`].filter(Boolean).join("\n");
  });
  const title = places.length > 1 ? `[나의 맛집] ${places.length}곳\n\n` : "";
  return title + blocks.join("\n\n");
}

/**
 * 아이폰 공유 시트(카톡·메시지 등)로 공유. 공유 기능이 없으면 클립보드에 복사.
 * 반환: "shared" | "copied" | "cancelled"
 */
export async function sharePlaces(places: SharePlace[]): Promise<"shared" | "copied" | "cancelled"> {
  const text = buildShareText(places);
  if (typeof navigator.share === "function") {
    try {
      // url을 따로 넘기면 일부 앱이 text를 버리므로 text 하나로 보낸다
      await navigator.share({ text });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await navigator.clipboard.writeText(text);
  return "copied";
}
