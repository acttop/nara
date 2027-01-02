// 제목·설명이 한국어가 아니면 한국어로 번역한다.
// AI API 키가 없어 무료 공개 번역 엔드포인트(Google Translate gtx)를 쓴다.
// 공식 API가 아니라 예고 없이 막힐 수 있어, 실패하면 원문을 그대로 돌려준다.
// 번역 요청에는 제목·설명 텍스트만 보낸다(길이 제한).

/** 한글 비중이 낮으면 번역이 필요한 외국어로 본다. 숫자·기호만 있으면 번역 불필요. */
export function needsTranslation(text: string): boolean {
  const letters = text.replace(/[^A-Za-zÀ-ɏḀ-ỿЀ-ӿ぀-ヿ一-鿿가-힣]/g, "");
  if (letters.length < 2) return false;
  const hangul = (letters.match(/[가-힣]/g) ?? []).length;
  return hangul / letters.length < 0.3;
}

/** gtx 응답([[["번역","원문",...],...],null,"vi",...])에서 번역문과 감지 언어를 꺼낸다. */
export function parseTranslateResponse(json: unknown): { text: string; lang: string | null } | null {
  if (!Array.isArray(json) || !Array.isArray(json[0])) return null;
  const parts: string[] = [];
  for (const seg of json[0]) {
    if (Array.isArray(seg) && typeof seg[0] === "string") parts.push(seg[0]);
  }
  const text = parts.join("").trim();
  if (!text) return null;
  return { text, lang: typeof json[2] === "string" ? json[2] : null };
}

export type Translated = { text: string; translated: boolean; lang: string | null };

/** 한국어로 번역. 이미 한국어거나 실패하면 원문 그대로(translated=false). */
export async function translateToKorean(
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Translated> {
  const clean = text.trim().slice(0, 1000);
  if (!clean || !needsTranslation(clean)) return { text: clean, translated: false, lang: null };
  try {
    const url =
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ko&dt=t&q=" +
      encodeURIComponent(clean);
    const r = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!r.ok) return { text: clean, translated: false, lang: null };
    const parsed = parseTranslateResponse(await r.json());
    if (!parsed || parsed.text === clean) return { text: clean, translated: false, lang: parsed?.lang ?? null };
    return { text: parsed.text, translated: true, lang: parsed.lang };
  } catch {
    return { text: clean, translated: false, lang: null };
  }
}
