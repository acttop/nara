
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const cache = new Map<string, { at: number; body: string }>();
const ttlMs = () => Number(process.env.FEED_CACHE_TTL_SECONDS ?? 300) * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** youtube.com 텍스트 GET (짧은 TTL 캐시, 429/5xx·네트워크 오류 시 재시도, 실패 시 만료 캐시라도 반환) */
export async function fetchText(url: string, useCache = true): Promise<string> {
  const hit = cache.get(url);
  if (useCache && hit && Date.now() - hit.at < ttlMs()) return hit.body;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(400 * attempt + Math.random() * 300);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", Cookie: "SOCS=CAI; CONSENT=YES+1" },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        if (res.status === 429 || res.status >= 500) {
          lastError = err;
          continue;
        }
        throw err;
      }
      const body = await res.text();
      if (useCache && ttlMs() > 0) {
        cache.set(url, { at: Date.now(), body });
        if (cache.size > 500) cache.delete(cache.keys().next().value!);
      }
      return body;
    } catch (e) {
      lastError = e;
    }
  }
  if (useCache && hit) return hit.body;
  throw lastError instanceof Error ? lastError : new Error("fetch failed");
}

export function apiKey(): string | undefined {
  return process.env.YOUTUBE_API_KEY?.trim() || undefined;
}
