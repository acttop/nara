// 이용 불가 확인: 삭제·비공개·링크 죽음이 확실한 경우만 unavailable.
// Facebook 등 확인할 수 없는 플랫폼은 unknown (정상 링크를 죽었다고 하지 않음).
import { NextResponse } from "next/server";
import { parseVideoUrl } from "@/lib/video";
import { checkAvailability } from "@/lib/server-fetch";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let url = "";
  try {
    const body = (await req.json()) as { url?: unknown };
    url = typeof body.url === "string" ? body.url : "";
  } catch {
    /* 본문 없음 */
  }
  const v = parseVideoUrl(url);
  if (!v) return NextResponse.json({ state: "unknown", reason: "주소를 알아볼 수 없어요" });
  return NextResponse.json(await checkAvailability(v));
}
