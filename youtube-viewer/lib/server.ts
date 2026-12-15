
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const cache = new Map<string, { at: number; body: string }>();
const ttlMs = () => Number(process.env.FEED_CACHE_TTL_SECONDS ?? 300) * 1000;

/** youtube.com 텍스트 GET (짧은 TTL 인메모리 캐시) */
export async function fetchText(url: string, useCache = true): Promise<string> {
  const hit = cache.get(url);
  if (useCache && hit && Date.now() - hit.at < ttlMs()) return hit.body;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", Cookie: "SOCS=CAI; CONSENT=YES+1" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (useCache && ttlMs() > 0) {
    cache.set(url, { at: Date.now(), body });
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
  }
  return body;
}

export function apiKey(): string | undefined {
  return process.env.YOUTUBE_API_KEY?.trim() || undefined;
}
