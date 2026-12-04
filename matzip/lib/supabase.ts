import "server-only";
import { UpstreamError } from "./server";

/**
 * Supabase REST 접근 (SDK 없이 fetch). 비밀 키는 서버에만 있다.
 * - 맛집 기록: Postgres 테이블 places (id, data jsonb, updated_at, deleted)
 * - 방문 사진: 비공개 Storage 버킷 photos/<photoId>.jpg
 */
export type CloudRow = { id: string; data: unknown; updated_at: string; deleted: boolean };

export function cloudConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SECRET_KEY?.trim());
}

export function normalizeSupabaseUrl(raw: string): string {
  // 흔한 실수 보정
  // 예) "abcd.supabase.co" → https://abcd.supabase.co
  //     "https://supabase.com/dashboard/project/abcd/settings" → https://abcd.supabase.co
  //     "https://abcd.supabase.co/rest/v1/" → https://abcd.supabase.co
  let v = raw.trim().replace(/^["']|["']$/g, "").trim();
  const dash = v.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/);
  if (dash) return `https://${dash[1]}.supabase.co`;
  if (!/^https?:\/\//.test(v)) v = `https://${v}`;
  return v.replace(/\/+$/, "").replace(/\/(rest|storage)\/v1$/, "").replace(/\/+$/, "");
}

function base(): string {
  return normalizeSupabaseUrl(process.env.SUPABASE_URL!);
}

function authHeaders(): Record<string, string> {
  const key = process.env.SUPABASE_SECRET_KEY!.trim();
  // 기존 service_role 키(JWT)는 Authorization도 필요, 새 sb_secret_ 키는 apikey 헤더만 사용
  return key.startsWith("eyJ") ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

async function call(path: string, init: RequestInit = {}, allow404 = false): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      ...init,
      headers: { ...authHeaders(), ...(init.headers as Record<string, string>) },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch (e) {
    const err = new UpstreamError("supabase", 0, String(e));
    err.hint = `Supabase 주소에 연결하지 못했습니다. ${describeUrl()} Vercel의 SUPABASE_URL을 https://<프로젝트ID>.supabase.co 형식으로 넣어 주세요. (원인: ${causeOf(e)})`;
    throw err;
  }
  if (!res.ok && !(allow404 && res.status === 404)) {
    const text = (await res.text().catch(() => "")).slice(0, 300);
    const err = new UpstreamError("supabase", res.status, text);
    err.hint = supabaseHint(res.status, text);
    throw err;
  }
  return res;
}

/** 등록된 주소의 모양만 알려 줌 (값은 가림). 예) "현재 값: https://abcd…….supabase.co/rest/v1 (경로가 붙어 있음)" */
function describeUrl(): string {
  const raw = process.env.SUPABASE_URL ?? "";
  const v = raw.trim();
  const problems: string[] = [];
  if (raw !== v) problems.push("앞뒤 공백");
  if (/^["']|["']$/.test(v)) problems.push("따옴표 포함");
  if (!/^https:\/\//.test(v)) problems.push("https://로 시작하지 않음");
  if (v.includes("supabase.com")) problems.push("대시보드 주소(supabase.com)임");
  let masked = v.slice(0, 12) + "…";
  try {
    const u = new URL(v.replace(/^["']|["']$/g, ""));
    const host = u.hostname;
    masked = `${u.protocol}//${host.slice(0, 4)}…${host.slice(host.indexOf("."))}${u.pathname !== "/" ? u.pathname : ""}`;
    if (!/^[a-z0-9]{20}\.supabase\.co$/.test(host)) problems.push("주소 형식이 <프로젝트ID 20자>.supabase.co가 아님");
    if (u.pathname !== "/" && u.pathname !== "") problems.push(`뒤에 경로(${u.pathname})가 붙어 있음`);
  } catch {
    problems.push("주소로 읽을 수 없음");
  }
  return `현재 값: ${masked} (길이 ${raw.length}자${problems.length ? ", 문제: " + problems.join(", ") : ""}).`;
}

function causeOf(e: unknown): string {
  const c = (e as { cause?: { code?: string; message?: string } })?.cause;
  return c?.code || c?.message || (e instanceof Error ? e.message : String(e));
}

/** 키 종류만 판별 (값은 노출하지 않음) */
function keyKind(): string {
  const k = (process.env.SUPABASE_SECRET_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  if (k.startsWith("sb_secret_")) return "secret";
  if (k.startsWith("sb_publishable_")) return "publishable";
  if (k.startsWith("eyJ")) {
    try {
      const role = JSON.parse(Buffer.from(k.split(".")[1], "base64url").toString()).role;
      return role === "service_role" ? "service_role" : String(role ?? "jwt");
    } catch {
      return "jwt";
    }
  }
  return "알 수 없는 형식";
}

/** Supabase 오류 → 조치 안내 */
export function supabaseHint(status: number, text: string): string {
  const t = text.toLowerCase();
  if (status === 401 || t.includes("invalid api key") || t.includes("jwt")) {
    return `Supabase 키가 올바르지 않습니다(키 종류: ${keyKind()}). Vercel의 SUPABASE_SECRET_KEY에 secret 키(sb_secret_…)를 넣어 주세요.`;
  }
  if (t.includes("<html") || t.includes("<!doctype")) {
    return "SUPABASE_URL이 프로젝트 API 주소가 아닙니다. Supabase → Project Settings → Data API의 Project URL(https://<프로젝트ID>.supabase.co)을 넣어 주세요.";
  }
  if (t.includes("places") && (t.includes("relation") || t.includes("schema cache") || t.includes("pgrst205"))) {
    return "Supabase에 places 테이블이 없습니다. SQL Editor에서 안내드린 SQL을 실행해 주세요.";
  }
  if (t.includes("column") || t.includes("pgrst204")) {
    return "places 테이블의 칸 구성이 다릅니다. 안내드린 SQL대로 id, data, updated_at, deleted 칸이 있는지 확인해 주세요.";
  }
  if (status === 403 || t.includes("permission denied") || t.includes("row-level security")) {
    const kind = keyKind();
    const detail = text.replace(/\s+/g, " ").slice(0, 100);
    if (kind === "publishable" || kind === "anon")
      return `권한이 없습니다. SUPABASE_SECRET_KEY에 공개 키(${kind})가 들어 있습니다. Supabase → Project Settings → API Keys의 secret 키(sb_secret_…)로 바꿔 주세요.`;
    if (t.includes("permission denied for"))
      return `키는 맞지만(${kind}) 테이블 접근 권한이 없습니다. Supabase SQL Editor에서 grant 문을 실행해 주세요. [${status}] ${detail}`;
    return `권한이 없습니다. (키 종류: ${kind}) [${status}] ${detail}`;
  }
  if (t.includes("bucket not found") || (status === 404 && t.includes("bucket"))) {
    return "Supabase에 photos 저장소가 없습니다. SQL Editor에서 안내드린 SQL을 실행해 주세요.";
  }
  if (status === 503 || status === 540 || t.includes("paused")) {
    return "Supabase 프로젝트가 일시정지 상태입니다. Supabase 대시보드에서 [Restore]를 눌러 주세요.";
  }
  const detail = text.replace(/\s+/g, " ").slice(0, 120);
  return `클라우드 저장소 오류입니다. [${status}] ${detail}`;
}

/** 전체 기록 조회 (1,000건씩 나눠서) */
export async function listRows(): Promise<CloudRow[]> {
  const out: CloudRow[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await call(`/rest/v1/places?select=id,data,updated_at,deleted&order=id`, {
      headers: { Range: `${from}-${from + 999}`, "Range-Unit": "items" },
    });
    const rows = (await res.json()) as CloudRow[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

/**
 * 기록 저장. 같은 id가 클라우드에 더 최신(updated_at)으로 있으면 덮어쓰지 않는다.
 * 예) 아이폰에서 12:00 수정본, 아이패드에서 12:05 수정본이 이미 올라가 있으면 12:00 본은 건너뜀
 */
export async function upsertRows(rows: CloudRow[]): Promise<{ saved: string[]; stale: string[] }> {
  if (rows.length === 0) return { saved: [], stale: [] };
  const ids = rows.map((r) => r.id);
  const existing = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100).map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const res = await call(`/rest/v1/places?select=id,updated_at&id=in.(${encodeURIComponent(chunk)})`);
    for (const r of (await res.json()) as { id: string; updated_at: string }[]) existing.set(r.id, r.updated_at);
  }
  const fresh = rows.filter((r) => {
    const cur = existing.get(r.id);
    return !cur || new Date(r.updated_at) >= new Date(cur);
  });
  const stale = rows.filter((r) => !fresh.includes(r)).map((r) => r.id);
  if (fresh.length) {
    await call(`/rest/v1/places`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(fresh),
    });
  }
  return { saved: fresh.map((r) => r.id), stale };
}

const objectPath = (id: string) => `/storage/v1/object/photos/${encodeURIComponent(id)}.jpg`;

/** 클라우드에 있는 사진 id 목록 */
export async function listPhotoIds(): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await call(`/storage/v1/object/list/photos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: "", limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
    });
    const items = (await res.json()) as { name: string }[];
    out.push(...items.map((i) => i.name.replace(/\.jpg$/, "")));
    if (items.length < 1000) return out;
  }
}

export async function putPhoto(id: string, bytes: ArrayBuffer): Promise<void> {
  await call(objectPath(id), {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "true" },
    body: bytes,
  });
}

export async function getPhoto(id: string): Promise<ArrayBuffer | null> {
  try {
    const res = await call(objectPath(id), {}, true);
    if (res.status === 404) return null;
    return res.arrayBuffer();
  } catch (e) {
    // Storage는 없는 파일에 400 + "not_found"를 주기도 함
    if (e instanceof UpstreamError && /not.?found/i.test(e.message)) return null;
    throw e;
  }
}

export async function deletePhotos(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await call(`/storage/v1/object/photos`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: ids.map((id) => `${id}.jpg`) }),
  });
}
