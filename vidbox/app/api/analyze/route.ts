// 편집 화면 "링크 분석해서 정리": 링크 메타데이터를 가져와 제목·메모를 제안한다.
// 한국어가 아니면 번역해서 제안한다. 수집이 막히면 ok:false (기존 값 유지).
import { NextResponse } from "next/server";
import { parseVideoUrl } from "@/lib/video";
import { fetchMeta } from "@/lib/server-fetch";
import { translateToKorean } from "@/lib/translate";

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
  if (!v) return NextResponse.json({ ok: false, error: "주소를 알아볼 수 없어요" });
  const meta = await fetchMeta(v);
  if (meta.avail.state === "unavailable") {
    return NextResponse.json({
      ok: false,
      unavailable: true,
      error: `이용할 수 없는 콘텐츠예요. ${meta.avail.reason}. 기존 값을 유지합니다.`,
    });
  }
  if (!meta.title && !meta.desc) {
    return NextResponse.json({ ok: false, error: "링크 내용을 가져오지 못했어요. 기존 값을 유지합니다." });
  }
  const rawTitle = (meta.title ?? meta.desc ?? "").slice(0, 300);
  const rawNote = meta.desc && meta.desc !== meta.title ? meta.desc.slice(0, 1000) : "";
  const [title, note] = await Promise.all([translateToKorean(rawTitle), translateToKorean(rawNote)]);
  return NextResponse.json({
    ok: true,
    title: title.text,
    note: note.text,
    thumb: meta.thumb,
    translated: title.translated || note.translated,
    lang: title.lang ?? note.lang,
  });
}
