import { NextRequest, NextResponse } from "next/server";
import { checkAccess } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/check → 접근 토큰이 서버 값과 맞는지 (200 ok / 401) */
export async function GET(req: NextRequest) {
  return checkAccess(req) ?? NextResponse.json({ ok: true });
}
