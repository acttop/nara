// 로그인 비밀번호(APP_PASSWORD) 확인 + 같은 IP에서 10분에 10번까지만 (잠긴 폴더 열기·Face ID 등록에 공용)
import { authToken, timingSafeEqual } from "@/lib/auth";

const attempts = new Map<string, { n: number; at: number }>();
const WINDOW = 600_000;
const MAX = 10;

export type PwResult = "ok" | "wrong" | "too-many" | "disabled";

export function clientIp(h: Headers): string {
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}

export async function checkPassword(ip: string, input: unknown): Promise<PwResult> {
  const password = process.env.APP_PASSWORD;
  if (!password) return "disabled";
  const now = Date.now();
  const a = attempts.get(ip);
  const fresh = a && now - a.at < WINDOW ? a : undefined;
  if (fresh && fresh.n >= MAX) return "too-many";
  const s = typeof input === "string" ? input.slice(0, 200) : "";
  if (s && timingSafeEqual(await authToken(s), await authToken(password))) {
    attempts.delete(ip);
    return "ok";
  }
  attempts.set(ip, { n: (fresh?.n ?? 0) + 1, at: fresh?.at ?? now });
  return "wrong";
}

export const PW_STATUS: Record<PwResult, number> = { ok: 200, wrong: 401, "too-many": 429, disabled: 409 };
