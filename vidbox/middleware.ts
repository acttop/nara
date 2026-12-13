import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE, authToken, timingSafeEqual } from "@/lib/auth";

export async function middleware(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.next();
  const cookie = req.cookies.get(AUTH_COOKIE)?.value ?? "";
  if (cookie && timingSafeEqual(cookie, await authToken(password))) return NextResponse.next();

  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "로그인이 필요합니다. 페이지를 새로고침해 주세요." }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  const next = req.nextUrl.pathname + req.nextUrl.search; // ?url= 바로 열기도 로그인 후 그대로 이어짐
  url.search = next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!login|api/login|api/save|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest).*)"],
};
