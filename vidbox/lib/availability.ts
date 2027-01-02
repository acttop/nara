// 이용 불가(삭제·비공개·링크 죽음) 판별 규칙. 순수 함수만 둔다(서버·클라이언트·테스트 공용).
//
// 원칙: 확실한 신호일 때만 "unavailable". 수집 실패가 곧 삭제는 아니므로
// 애매하면 "unknown"(확인 불가)으로 두고 건드리지 않는다.
// - YouTube·Vimeo·Dailymotion: oEmbed 응답 코드로 판별 가능.
//   404 = 없음(삭제), 401/403 = 비공개이거나 외부 재생 차단 → 이 앱에서는 재생 불가.
// - 일반 웹·영상 파일: HTTP 404/410만 링크 죽음으로 본다.
//   403(봇 차단)·5xx·네트워크 오류는 정상 페이지에서도 흔해 확인 불가.
// - Facebook·Instagram·Threads·TikTok·Twitch·네이버TV·Bilibili·SOOP:
//   정상이어도 서버 수집이 막히거나(로그인 벽) 판별 수단이 없어 항상 확인 불가.
//   특히 Facebook 공유 링크는 정상이어도 서버 수집이 막히므로 절대 이용 불가로 판정하지 않는다.
import type { Provider } from "./video.ts";

export type AvailabilityState = "ok" | "unavailable" | "unknown";

export type Availability = {
  state: AvailabilityState;
  /** 사용자에게 보여 줄 이유 */
  reason: string;
};

/** 즐겨찾기에 저장하는 이용 불가 표시 */
export type UnavailableMark = {
  reason: string;
  checkedAt: number;
};

const OEMBED_PROVIDERS = new Set<Provider>(["youtube", "vimeo", "dailymotion"]);

/** 서버에서 이용 여부를 확인할 수 있는 플랫폼인지 */
export function canCheckAvailability(provider: Provider): boolean {
  return OEMBED_PROVIDERS.has(provider) || provider === "web" || provider === "file";
}

/** oEmbed 응답 코드 → 판별. status가 null이면 네트워크 오류 등 응답 없음 */
export function judgeOembedStatus(status: number | null): Availability {
  if (status === null) return { state: "unknown", reason: "확인하지 못했어요" };
  if (status >= 200 && status < 300) return { state: "ok", reason: "" };
  if (status === 404 || status === 410)
    return { state: "unavailable", reason: "삭제됐거나 주소가 잘못된 영상이에요" };
  if (status === 401 || status === 403)
    return { state: "unavailable", reason: "비공개이거나 외부 재생이 막힌 영상이에요" };
  return { state: "unknown", reason: "확인하지 못했어요" };
}

/** 일반 웹·영상 파일 주소의 HTTP 응답 코드 → 판별 */
export function judgeHttpStatus(status: number | null): Availability {
  if (status === null) return { state: "unknown", reason: "확인하지 못했어요" };
  if (status >= 200 && status < 400) return { state: "ok", reason: "" };
  if (status === 404 || status === 410)
    return { state: "unavailable", reason: "링크가 사라졌어요(404)" };
  // 403 봇 차단, 429 속도 제한, 5xx 서버 오류는 정상 페이지에서도 흔함
  return { state: "unknown", reason: "확인하지 못했어요" };
}

/** 확인할 수 없는 플랫폼의 판별 결과 */
export function unknownAvailability(provider: Provider): Availability {
  return {
    state: "unknown",
    reason: canCheckAvailability(provider) ? "확인하지 못했어요" : "이 플랫폼은 서버에서 확인할 수 없어요",
  };
}
