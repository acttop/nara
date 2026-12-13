// 비밀번호 보호: 서버 환경변수 APP_PASSWORD 가 있을 때만 켜짐 (로컬 개발에서 비우면 통과)
// 비밀번호 값은 Vercel 환경변수에만 두고 저장소·문서에 남기지 않는다.
export const AUTH_COOKIE = "vidbox_auth";

export async function authToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`vidbox:v1:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 로그인 후 돌아갈 주소: 같은 사이트 경로만 허용 (외부 주소로 튕기는 것 방지) */
export function safeNext(v: unknown): string {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") && v.length < 2000 ? v : "/";
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
