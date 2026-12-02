// 비밀번호 보호: APP_PASSWORD 가 설정된 경우에만 활성화 (로컬 개발 시 미설정이면 통과)
export const AUTH_COOKIE = "mytube_auth";

export async function authToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`mytube:v1:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 로그인 후 돌아갈 주소: 같은 사이트 경로만 허용 (외부 주소로 튕기는 것 방지) */
export function safeNext(v: unknown): string {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") && v.length < 500 ? v : "/";
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
