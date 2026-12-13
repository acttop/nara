// 보관함: 단축어로 저장된 영상 목록(GET)과, 앱이 즐겨찾기로 옮긴 뒤 지우기(POST {done: [...]})
// 로그인 쿠키로 보호됨(middleware)
import { NextRequest, NextResponse } from "next/server";
import { inboxEnabled, listItems, removeItems } from "@/lib/inbox-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!inboxEnabled()) return NextResponse.json({ items: [], disabled: true });
  try {
    return NextResponse.json({ items: await listItems() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("inbox list failed", e);
    return NextResponse.json({ items: [], error: true }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  if (!inboxEnabled()) return NextResponse.json({ ok: false });
  let done: string[] = [];
  try {
    const j = (await req.json()) as { done?: unknown };
    if (Array.isArray(j.done)) done = j.done.filter((p): p is string => typeof p === "string");
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  return NextResponse.json({ ok: true, removed: await removeItems(done) });
}
