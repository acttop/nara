import { NextRequest, NextResponse } from "next/server";
import { cloudConfigured, deletePhotos, getPhoto, putPhoto } from "@/lib/cloud";
import { PHOTO_ID, UpstreamError, checkSyncAccess, jsonError } from "@/lib/server";

export const dynamic = "force-dynamic";
const MAX_BYTES = 3 * 1024 * 1024;

type Ctx = { params: Promise<{ id: string }> };

async function guard(req: NextRequest, ctx: Ctx): Promise<{ id: string } | NextResponse> {
  const denied = checkSyncAccess(req);
  if (denied) return denied;
  if (!cloudConfigured()) return jsonError(503, "not_configured", "클라우드 저장소가 설정되지 않았습니다.");
  const { id } = await ctx.params;
  if (!PHOTO_ID.test(id)) return jsonError(400, "bad_request", "잘못된 사진 id입니다.");
  return { id };
}

function fail(e: unknown) {
  console.error("[photos]", e);
  return jsonError(502, "upstream_error", e instanceof UpstreamError && e.hint ? e.hint : "사진 동기화 오류입니다.");
}

/** GET /api/photos/<id> → JPEG */
export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await guard(req, ctx);
  if (g instanceof NextResponse) return g;
  try {
    const bytes = await getPhoto(g.id);
    if (!bytes) return jsonError(404, "not_found", "클라우드에 없는 사진입니다.");
    return new NextResponse(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } });
  } catch (e) {
    return fail(e);
  }
}

/** PUT /api/photos/<id>  (본문: JPEG, 최대 3MB) */
export async function PUT(req: NextRequest, ctx: Ctx) {
  const g = await guard(req, ctx);
  if (g instanceof NextResponse) return g;
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    return jsonError(400, "bad_request", "사진은 3MB 이하여야 합니다.");
  }
  try {
    await putPhoto(g.id, bytes);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await guard(req, ctx);
  if (g instanceof NextResponse) return g;
  try {
    await deletePhotos([g.id]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
