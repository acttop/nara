import { NextRequest, NextResponse } from "next/server";
import { cloudConfigured, listPhotoIds, listRows, upsertRows, type CloudRow } from "@/lib/cloud";
import { UpstreamError, checkSyncAccess, jsonError } from "@/lib/server";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  console.error("[sync]", e);
  const msg =
    e instanceof UpstreamError && e.hint
      ? e.hint
      : `클라우드 동기화 중 오류가 발생했습니다. (${String(e instanceof Error ? e.message : e).slice(0, 120)})`;
  return jsonError(502, "upstream_error", msg);
}

/** GET /api/sync → 클라우드의 전체 맛집 기록 + 사진 id 목록 */
export async function GET(req: NextRequest) {
  const denied = checkSyncAccess(req);
  if (denied) return denied;
  if (!cloudConfigured()) return jsonError(503, "not_configured", "클라우드 저장소(Supabase)가 설정되지 않았습니다.");
  try {
    const [rows, photos] = await Promise.all([listRows(), listPhotoIds()]);
    return NextResponse.json({ rows, photos });
  } catch (e) {
    return fail(e);
  }
}

/**
 * POST /api/sync  { rows: [{ id, data, updated_at, deleted }] }
 * 클라우드보다 오래된 수정본은 저장하지 않고 stale로 돌려준다.
 */
export async function POST(req: NextRequest) {
  const denied = checkSyncAccess(req);
  if (denied) return denied;
  if (!cloudConfigured()) return jsonError(503, "not_configured", "클라우드 저장소(Supabase)가 설정되지 않았습니다.");

  const body = (await req.json().catch(() => null)) as { rows?: CloudRow[] } | null;
  const rows = Array.isArray(body?.rows) ? body!.rows : null;
  if (!rows || rows.length > 500) return jsonError(400, "bad_request", "rows는 1~500건 배열이어야 합니다.");
  for (const r of rows) {
    if (
      typeof r?.id !== "string" ||
      !/^p_[a-z0-9_]+$/.test(r.id) ||
      Number.isNaN(Date.parse(r.updated_at)) ||
      typeof r.deleted !== "boolean"
    ) {
      return jsonError(400, "bad_request", "잘못된 기록 형식입니다.");
    }
  }
  try {
    return NextResponse.json(await upsertRows(rows.map((r) => ({ id: r.id, data: r.data, updated_at: r.updated_at, deleted: r.deleted }))));
  } catch (e) {
    return fail(e);
  }
}
