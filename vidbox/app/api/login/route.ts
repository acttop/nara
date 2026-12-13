import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE, authToken, safeNext, timingSafeEqual } from "@/lib/auth";

const attempts = new Map<string, { n: number; at: number }>();
const WINDOW = 600_000; // 10분
const MAX = 10;

export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  const form = await req.formData();
  const input = String(form.get("password") ?? "");
  const base = new URL("/", req.url);
  const next = safeNext(form.get("next"));
  const back = (q: string) => new URL(`/login?${q}${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`, base);

  // 무차별 대입 완화: IP당 10분에 10회
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const a = attempts.get(ip);
  const fresh = a && now - a.at < WINDOW ? a : undefined;
  if (fresh && fresh.n >= MAX) return NextResponse.redirect(back("e=locked"), 303);

  if (!password || timingSafeEqual(await authToken(input), await authToken(password))) {
    attempts.delete(ip);
    const res = NextResponse.redirect(new URL(next, base), 303);
    if (password) {
      res.cookies.set(AUTH_COOKIE, await authToken(password), {
        httpOnly: true,
        secure: base.protocol === "https:",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 90, // 90일 동안 다시 묻지 않음
      });
    }
    return res;
  }
  attempts.set(ip, { n: (fresh?.n ?? 0) + 1, at: fresh?.at ?? now });
  return NextResponse.redirect(back("e=1"), 303);
}
