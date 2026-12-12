import { NextRequest, NextResponse } from "next/server";
import { explainPick } from "@/lib/autopick";
import { cloudConfigured, listRows, upsertRows } from "@/lib/cloud";
import { isSamePlace, newSavedPlace } from "@/lib/place";
import { resolveShare } from "@/lib/resolve";
import { guessList } from "@/lib/spot";
import { checkSyncAccess } from "@/lib/server";
import type { SavedPlace } from "@/lib/types";

export const dynamic = "force-dynamic";

/** 단축어 '알림 보기'에 그대로 보여 줄 짧은 문장으로 응답 */
const say = (status: number, text: string) =>
  new NextResponse(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * POST /api/quick-add — iOS 단축어(공유 시트)에서 지도 앱 공유 텍스트를 받아 바로 저장
 * 본문: JSON { text, token?, list? } · 양식(text=…&token=…&list=…) · 그냥 텍스트  /  토큰은 x-app-token 헤더로도 가능
 * list: "spot"(가볼 곳) | "food"(맛집). 생략하면 분류로 자동 구분 (음식점 → 맛집, 관광명소·공원·숙소 등 → 가볼 곳)
 * - 확실한 후보 1곳이면 클라우드에 저장 → 앱을 열면 동기화로 들어옴
 * - 애매하면 저장하지 않고 앱에서 고르도록 안내
 * 예) "[네이버 지도] 만선호프 https://naver.me/xxxx" → "✅ 만선호프 저장됨 · 서울 중구 을지로13길 19"
 */
export async function POST(req: NextRequest) {
  let text = "";
  let token = "";
  let listRaw = "";
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const b = (await req.json()) as { text?: unknown; token?: unknown; list?: unknown };
      text = String(b.text ?? "");
      token = String(b.token ?? "");
      listRaw = String(b.list ?? "");
    } else if (type.includes("form")) {
      const f = await req.formData();
      text = String(f.get("text") ?? "");
      token = String(f.get("token") ?? "");
      listRaw = String(f.get("list") ?? "");
    } else {
      text = await req.text();
    }
  } catch {
    return say(400, "⚠️ 공유 내용을 읽지 못했습니다.");
  }
  text = text.slice(0, 2000);

  // 단축어에서는 헤더 대신 본문에 토큰을 넣을 수 있게 함
  const headers = new Headers(req.headers);
  if (token && !headers.get("x-app-token")) headers.set("x-app-token", encodeURIComponent(token));
  const denied = checkSyncAccess(new NextRequest(req.url, { headers }));
  if (denied) {
    const { message } = (await denied.json().catch(() => ({}))) as { message?: string };
    return say(denied.status, `⚠️ ${message ?? "접근 토큰을 확인해 주세요."} (단축어의 토큰 값을 확인)`);
  }
  if (!cloudConfigured()) return say(503, "⚠️ 클라우드 백업(Supabase)이 설정되지 않아 단축어로 저장할 수 없습니다.");
  if (!text.trim()) return say(400, "⚠️ 공유된 내용이 없습니다. 지도 앱의 공유 버튼에서 단축어를 실행해 주세요.");

  const { result, error, hops } = await resolveShare(text, undefined, undefined, undefined);
  if (error) return say(502, `⚠️ ${error}`);
  const first = explainPick(result);
  const reason = first.reason;
  let pick = first.pick;
  // 첫 이름으로 못 고르면 공유 텍스트의 다른 줄로 다시 (예: 제목이 "베트남 Đà Nẵng" → 텍스트 줄 "Hội An Spa")
  for (const alt of pick ? [] : (result.alts ?? [])) {
    const again = await resolveShare(alt, result.coords?.lat, result.coords?.lng, undefined);
    if (again.error) continue;
    const r2 = explainPick({ ...again.result, coords: result.coords });
    if (r2.pick) {
      pick = r2.pick;
      break;
    }
  }
  if (!pick) {
    console.info("[quick-add] not saved", {
      text: text.slice(0, 300),
      alts: result.alts ?? [],
      hops: hops ?? [],
      query: result.query,
      coords: result.coords ?? null,
      candidates: result.candidates.slice(0, 5).map((c) => `${c.name} | ${c.roadAddress || c.address}`),
      reason,
    });
    return say(
      200,
      result.candidates.length
        ? `❓ 저장하지 않았습니다: ${reason}. (검색어 '${result.query}') 앱 [찾기 → 이름·링크]에서 검색해 골라 주세요.`
        : `❓ ${result.query ? `'${result.query}'을(를) 찾지 못했습니다.` : "링크에서 장소 이름을 찾지 못했습니다."} 앱 [찾기 → 이름·링크]에서 검색해 주세요.`,
    );
  }

  try {
    const now = new Date().toISOString();
    const rows = await listRows();
    // 같은 카카오 id뿐 아니라 Google로 저장된 같은 가게(이름 같고 150m 안)도 이미 저장된 곳으로 봄
    const existing =
      rows.find((r) => !r.deleted && (r.data as SavedPlace | null)?.kakaoId === pick.kakaoId) ??
      rows.find((r) => !r.deleted && r.data && (r.data as SavedPlace).name && isSamePlace(r.data as SavedPlace, pick));
    const where = pick.roadAddress || pick.address;
    if (existing) {
      const p = existing.data as SavedPlace;
      const label = p.list === "spot" ? "가볼 곳" : "맛집";
      if (result.url && !p.links.includes(result.url)) {
        await upsertRows([{ ...existing, data: { ...p, links: [...p.links, result.url], updatedAt: now }, updated_at: now }]);
      }
      return say(200, `☑️ ${p.name} — 이미 [${label}]에 저장된 곳입니다.`);
    }
    // 단축어에 list를 넣었으면 그대로, 없으면 분류로 자동 구분 (예: 경복궁 → 가볼 곳, 국밥집 → 맛집)
    const list = /^(spot|가볼\s*곳|place)$/i.test(listRaw.trim())
      ? "spot"
      : /^(food|맛집)$/i.test(listRaw.trim())
        ? "food"
        : guessList(pick);
    const place: SavedPlace = { ...newSavedPlace(pick, result.url ?? undefined, list), needsInfo: !pick.info };
    await upsertRows([{ id: place.id, data: place, updated_at: now, deleted: false }]);
    return say(200, `✅ ${place.name} → [${list === "spot" ? "가볼 곳" : "맛집"}] 저장됨${where ? ` · ${where}` : ""}`);
  } catch (e) {
    console.error("[quick-add]", e);
    return say(502, "⚠️ 클라우드에 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
