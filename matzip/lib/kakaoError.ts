/**
 * 카카오 로컬 API 오류 응답을 PM이 조치할 수 있는 한국어 안내로 변환.
 * 예) 403 {"errorType":"NotAuthorizedError","message":"App(123) disabled OPEN_MAP_AND_LOCAL service."}
 *     → "카카오맵 사용 설정이 꺼져 있습니다 … [403 NotAuthorizedError] …"
 */
export function kakaoErrorHint(status: number, text: string): string {
  let type = "";
  let msg = text;
  try {
    const j = JSON.parse(text) as { errorType?: string; message?: string; msg?: string };
    type = j.errorType ?? "";
    msg = j.message ?? j.msg ?? text;
  } catch {
    /* 본문이 JSON이 아님 */
  }
  const m = msg.toLowerCase();
  let hint: string;
  if (m.includes("open_map_and_local") || m.includes("disabled")) {
    hint = "카카오맵 사용 설정이 꺼져 있습니다. Kakao Developers > 내 애플리케이션 > 앱 설정에서 카카오맵을 ON으로 켜 주세요.";
  } else if (m.includes("appkey") || m.includes("app key") || status === 401) {
    hint = "카카오 REST API 키가 올바르지 않습니다. 앱 키 화면의 'REST API 키'를 등록했는지 확인해 주세요.";
  } else if (m.includes("ip")) {
    hint = "카카오 앱에 허용 IP가 설정되어 있습니다. 플랫폼 키의 허용 IP 제한을 해제해 주세요.";
  } else if (status === 429 || m.includes("limit")) {
    hint = "카카오 API 일일 한도를 초과했습니다.";
  } else {
    hint = "카카오 응답 오류입니다.";
  }
  // 오류 메시지에 앱 키가 섞여 나오는 경우 마스킹
  const detail = msg.replace(/[0-9a-f]{32}/gi, "***").slice(0, 160);
  return `${hint} [${status}${type ? ` ${type}` : ""}] ${detail}`;
}
