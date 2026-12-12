import { NextRequest, NextResponse } from "next/server";
import { resolveShare } from "@/lib/resolve";
import { checkAccess, googleBudget, jsonError, parseCoord, withGoogleCalls } from "@/lib/server";

/**
 * POST /api/resolve-link  { text: "공유 텍스트 또는 링크", lat?, lng? }
 * 링크에서 식당명을 뽑고 카카오 로컬에서 후보를 찾아 반환한다.
 */
export async function POST(req: NextRequest) {
  const denied = checkAccess(req);
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { text?: string; lat?: number; lng?: number };
  const text = String(body.text ?? "").slice(0, 2000);
  if (!text.trim()) return jsonError(400, "bad_request", "링크 또는 공유 텍스트를 입력해 주세요.");
  const userLat = parseCoord(body.lat == null ? null : String(body.lat), -90, 90);
  const userLng = parseCoord(body.lng == null ? null : String(body.lng), -180, 180);

  const { result, googleCalls, error } = await resolveShare(text, userLat, userLng, googleBudget(req));
  if (error) return withGoogleCalls(jsonError(502, "upstream_error", error), googleCalls);
  return withGoogleCalls(NextResponse.json(result), googleCalls);
}
