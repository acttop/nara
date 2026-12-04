/**
 * Google 오류 응답을 PM이 조치할 수 있는 한국어 안내로 변환.
 * 예) 403 + "Places API (New) has not been used in project 123..." → "Places API (New)가 사용 설정되지 않았습니다 …"
 */
export function googleErrorHint(status: number, text: string): string {
  let gStatus = "";
  let gMsg = text;
  try {
    const j = JSON.parse(text) as { error?: { status?: string; message?: string } };
    gStatus = j.error?.status ?? "";
    gMsg = j.error?.message ?? text;
  } catch {
    /* 본문이 JSON이 아님 */
  }
  const m = gMsg.toLowerCase();
  let hint: string;
  if (m.includes("api key not valid") || m.includes("api_key_invalid")) {
    hint = "API 키가 올바르지 않습니다. Vercel에 등록한 키 값(앞뒤 공백 포함)을 확인해 주세요.";
  } else if (m.includes("billing")) {
    hint = "Google Cloud 프로젝트에 결제 계정이 연결되지 않았습니다.";
  } else if (m.includes("has not been used") || m.includes("is disabled") || m.includes("service_disabled")) {
    hint = "Places API (New)가 사용 설정되지 않았습니다. 켠 직후라면 몇 분 뒤 다시 시도해 주세요.";
  } else if (m.includes("are blocked") || m.includes("api_key_service_blocked") || m.includes("not authorized")) {
    hint = "API 키 제한에 Places API (New)가 빠져 있거나, 애플리케이션 제한(IP·웹사이트)이 걸려 있습니다.";
  } else if (status === 429) {
    hint = "Google 일일 할당량을 초과했습니다.";
  } else {
    hint = "Google 응답 오류입니다.";
  }
  const detail = gMsg.replace(/AIza[0-9A-Za-z_-]{20,}/g, "AIza***").slice(0, 160);
  return `${hint} [${status}${gStatus ? ` ${gStatus}` : ""}] ${detail}`;
}
