const MAX_RETRIES = 5;

/**
 * 0건일 때 다시 시도할 검색어들.
 * 기억한 구절은 길거나 앞뒤가 조금 틀리는 경우가 많아, 문장부호를 지운 뒤
 * 앞부분·뒷부분·가운데 몇 단어씩 잘라 순서대로 시도한다.
 * 예) "이 밤 그날의 반딧불을 당신의 창 가까이" →
 *     "이 밤 그날의 반딧불을" / "반딧불을 당신의 창 가까이" / "그날의 반딧불을 당신의" / …
 */
export function retryQueries(q: string): string[] {
  const cleaned = q.replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter(Boolean);
  const out: string[] = [];
  if (cleaned && cleaned !== q) out.push(cleaned);
  const n = words.length;
  for (const size of [4, 3, 2]) {
    if (n <= size) continue;
    out.push(words.slice(0, size).join(" "), words.slice(n - size).join(" "));
    if (n - size >= 2) {
      const mid = Math.floor((n - size) / 2);
      out.push(words.slice(mid, mid + size).join(" "));
    }
  }
  return [...new Set(out)].filter((x) => x !== q && x.length >= 2).slice(0, MAX_RETRIES);
}
