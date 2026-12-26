// Upstash Redis REST 클라이언트 (서버 전용).
// 2026-12-26: Vercel Blob 무료 한도 초과 정지로 음악찾기 저장 큐·동기화를 Redis로 옮겼다.
// MyTube/VidBox와 같은 Redis를 쓰되 키 접두사로 분리한다.
const redisUrl = () => process.env.KV_REST_API_URL;
const redisToken = () => process.env.KV_REST_API_TOKEN;

export function redisEnabled() {
  return !!(redisUrl() && redisToken());
}

export async function redis(commands: (string | number)[][]): Promise<unknown[]> {
  if (!redisEnabled()) throw new Error("redis not configured");
  const r = await fetch(`${redisUrl()}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${redisToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const j = (await r.json()) as { result?: unknown; error?: string }[];
  return j.map((x) => {
    if (x.error) throw new Error(x.error);
    return x.result;
  });
}

/** 접두사로 시작하는 키들의 값을 모두 읽는다 (최대 100개). */
export async function redisScanValues(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = "0";
  do {
    const [next, batch] = (await redis([["SCAN", cursor, "MATCH", prefix + "*", "COUNT", "100"]]))[0] as [string, string[]];
    cursor = next;
    keys.push(...batch);
  } while (cursor !== "0" && keys.length < 100);
  if (!keys.length) return [];
  const values = (await redis([["MGET", ...keys.slice(0, 100)]]))[0] as (string | null)[];
  return values.filter((v): v is string => typeof v === "string");
}
