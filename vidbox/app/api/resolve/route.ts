// 단축 주소(naver.me, vt.tiktok.com, fb.watch 등) → 원래 주소
import { NextResponse } from "next/server";
import { isShortLink } from "@/lib/video";
import { resolveShortLink } from "@/lib/server-fetch";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const start = new URL(req.url).searchParams.get("url") ?? "";
  if (!isShortLink(start)) return NextResponse.json({ url: null }, { status: 400 });
  return NextResponse.json({ url: await resolveShortLink(start) }, { headers: { "Cache-Control": "public, max-age=3600" } });
}
