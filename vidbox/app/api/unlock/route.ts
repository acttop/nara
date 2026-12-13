// 잠근 폴더 열기: 로그인 비밀번호(APP_PASSWORD)가 맞는지만 확인. 이 경로도 middleware로 로그인한 사람만 부를 수 있음.
import { NextRequest, NextResponse } from "next/server";
import { authToken, timingSafeEqual } from "@/lib/auth";

export const dynamic = "force-dynamic";

const attempts = new Map<string, { n: number; at: number }>();
const WINDOW = 600_000; // 10분
const MAX = 10;

/** 폴더 잠금을 쓸 수 있는지 (비밀번호가 설정돼 있어야 열 수 있음) */
export function GET() {
  return NextResponse.json({ enabled: !!process.env.APP_PASSWORD }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return NextResponse.json({ ok: false, reason: "disabled" }, { status: 409 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const a = attempts.get(ip);
  const fresh = a && now - a.at < WINDOW ? a : undefined;
  if (fresh && fresh.n >= MAX) return NextResponse.json({ ok: false, reason: "too-many" }, { status: 429 });

  let input = "";
  try {
    const j = (await req.json()) as { password?: unknown };
    input = typeof j.password === "string" ? j.password.slice(0, 200) : "";
  } catch {
    /* 빈 값으로 처리 */
  }
  if (timingSafeEqual(await authToken(input), await authToken(password))) {
    attempts.delete(ip);
    return NextResponse.json({ ok: true });
  }
  attempts.set(ip, { n: (fresh?.n ?? 0) + 1, at: fresh?.at ?? now });
  return NextResponse.json({ ok: false, reason: "wrong" }, { status: 401 });
}
