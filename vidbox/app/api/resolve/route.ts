// 단축 주소(naver.me, vt.tiktok.com, fb.watch 등) → 원래 주소. 정해진 단축 도메인만 받고, 본문은 읽지 않고 리디렉션 주소만 따라간다.
import { NextResponse } from "next/server";
import { isShortLink } from "@/lib/video";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const start = new URL(req.url).searchParams.get("url") ?? "";
  if (!isShortLink(start)) return NextResponse.json({ url: null }, { status: 400 });
  let cur = start;
  try {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(cur, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
        headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" },
      });
      r.body?.cancel().catch(() => {});
      const loc = r.headers.get("location");
      if (r.status < 300 || r.status >= 400 || !loc) break;
      const next = new URL(loc, cur);
      if (next.protocol !== "https:" && next.protocol !== "http:") break;
      cur = next.href;
      if (!isShortLink(cur)) break; // 원래 사이트에 도착하면 멈춤
    }
  } catch {
    /* 실패하면 지금까지 알아낸 주소를 돌려줌 */
  }
  return NextResponse.json({ url: cur === start ? null : cur }, { headers: { "Cache-Control": "public, max-age=3600" } });
}
