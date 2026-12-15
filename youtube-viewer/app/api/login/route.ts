import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE, authToken, safeNext, timingSafeEqual } from "@/lib/auth";

const attempts = new Map<string, { n: number; at: number }>();

export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  const form = await req.formData();
  const input = String(form.get("password") ?? "");
  const base = new URL("/", req.url);
  const next = safeNext(form.get("next"));
  const back = (q: string) => new URL(`/login?${q}${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`, base);

  // 간단한 무차별 대입 완화: IP당 10분에 10회
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const a = attempts.get(ip);
  const now = Date.now();
  if (a && now - a.at < 600_000 && a.n >= 10) {
    return NextResponse.redirect(back("e=locked"), 303);
  }

  if (!password || timingSafeEqual(await authToken(input), await authToken(password))) {
    attempts.delete(ip);
    const res = NextResponse.redirect(new URL(next, base), 303);
    if (password) {
      res.cookies.set(AUTH_COOKIE, await authToken(password), {
        httpOnly: true, secure: base.protocol === "https:", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 90,
      });
    }
    return res;
  }
  attempts.set(ip, { n: a && now - a.at < 600_000 ? a.n + 1 : 1, at: a && now - a.at < 600_000 ? a.at : now });
  return NextResponse.redirect(back("e=1"), 303);
}
