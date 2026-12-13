// 잠근 폴더 열기: 로그인 비밀번호(APP_PASSWORD)가 맞는지만 확인. 이 경로도 middleware로 로그인한 사람만 부를 수 있음.
import { NextRequest, NextResponse } from "next/server";
import { checkPassword, clientIp, PW_STATUS } from "@/lib/password-check";

export const dynamic = "force-dynamic";

/** 폴더 잠금을 쓸 수 있는지 (비밀번호가 설정돼 있어야 열 수 있음) */
export function GET() {
  return NextResponse.json({ enabled: !!process.env.APP_PASSWORD }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  let password: unknown = "";
  try {
    password = ((await req.json()) as { password?: unknown }).password;
  } catch {
    /* 빈 값으로 처리 */
  }
  const r = await checkPassword(clientIp(req.headers), password);
  return NextResponse.json(r === "ok" ? { ok: true } : { ok: false, reason: r }, { status: PW_STATUS[r] });
}
