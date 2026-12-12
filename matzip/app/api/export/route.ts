import { NextRequest, NextResponse } from "next/server";
import { cloudConfigured, listRows } from "@/lib/cloud";
import { kindOf } from "@/lib/kind";
import { shareMapUrl } from "@/lib/share";
import { areaOf, isSpot, regionOf, spotKindOf } from "@/lib/spot";
import { checkSyncAccess } from "@/lib/server";
import type { SavedPlace } from "@/lib/types";

export const dynamic = "force-dynamic";

/** TripLog 등 다른 내 앱에서 읽을 수 있는 출처 (토큰도 함께 필요) */
const ALLOWED = [/^https:\/\/triplog-nine\.vercel\.app$/, /^https:\/\/triplog[a-z0-9-]*\.vercel\.app$/, /^http:\/\/localhost:\d+$/];

function cors(req: NextRequest, res: NextResponse) {
  const origin = req.headers.get("origin") ?? "";
  if (ALLOWED.some((re) => re.test(origin))) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Vary", "Origin");
    res.headers.set("Access-Control-Allow-Headers", "x-app-token");
    res.headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.headers.set("Access-Control-Max-Age", "86400");
  }
  return res;
}

export function OPTIONS(req: NextRequest) {
  return cors(req, new NextResponse(null, { status: 204 }));
}

/**
 * GET /api/export → 저장한 맛집 목록 (읽기 전용, 클라우드 백업 기준)
 * 예) { places: [{ name: "만선호프", kind: "술집", category: "호프", addr: "서울 중구 을지로13길 19",
 *        lat: 37.56, lng: 126.99, link: "https://place.map.kakao.com/123", memo: "", visited: false, myRating: 4,
 *        list: "food", region: "domestic", area: "서울" }] }
 * list: "food"(맛집) | "spot"(가볼 곳) · region: "domestic"(국내) | "overseas"(해외) · area: 시·도 또는 나라
 */
export async function GET(req: NextRequest) {
  const denied = checkSyncAccess(req);
  if (denied) return cors(req, denied);
  if (!cloudConfigured()) {
    return cors(req, NextResponse.json({ error: "not_configured", message: "나의 맛집 클라우드 백업이 설정되지 않았습니다." }, { status: 503 }));
  }
  try {
    const rows = await listRows();
    const places = rows
      .filter((r) => !r.deleted && r.data)
      .map((r) => r.data as SavedPlace)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({
        id: p.id,
        name: p.name,
        kind: isSpot(p) ? spotKindOf(p) : kindOf(p),
        category: p.category,
        categoryPath: p.categoryPath,
        addr: p.roadAddress || p.address,
        lat: p.lat,
        lng: p.lng,
        link: shareMapUrl(p),
        memo: [p.menus?.length ? p.menus.join(", ") : "", p.memo].filter(Boolean).join(" · "),
        visited: p.status === "visited",
        myRating: p.myRating,
        createdAt: p.createdAt,
        list: isSpot(p) ? "spot" : "food",
        region: regionOf(p),
        area: areaOf(p),
      }));
    return cors(req, NextResponse.json({ places }));
  } catch (e) {
    console.error("[export]", e);
    return cors(req, NextResponse.json({ error: "upstream_error", message: "목록을 읽지 못했습니다." }, { status: 502 }));
  }
}
