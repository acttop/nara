// 아이폰 단축어 → "VidBox에 저장". 앱을 열지 않고 영상을 보관함에 넣으면, 다음에 앱을 열 때 즐겨찾기로 들어간다.
// 쿠키 대신 비밀번호(APP_PASSWORD)를 헤더 x-vidbox-key 또는 본문 key 로 받는다 (middleware 예외 경로).
import { NextRequest } from "next/server";
import { authToken, timingSafeEqual } from "@/lib/auth";
import { parseSaveBody, type InboxItem } from "@/lib/inbox";
import { defaultTitle, pageHint } from "@/lib/video";
import { fetchMeta, parseWithResolve } from "@/lib/server-fetch";
import { inboxEnabled, putItem } from "@/lib/inbox-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fails = new Map<string, { n: number; at: number }>();

// 단축어 "결과 보기"에 그대로 보이도록 일반 글자로 응답
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return text("⚠️ VidBox 비밀번호(APP_PASSWORD)가 설정되지 않아 저장을 받지 않습니다.", 503);
  if (!inboxEnabled()) return text("⚠️ VidBox 보관함 저장소가 연결되지 않았습니다.", 503);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const f = fails.get(ip);
  const fresh = f && now - f.at < 600_000 ? f : undefined;
  if (fresh && fresh.n >= 10) return text("⛔ 비밀번호를 여러 번 틀렸습니다. 10분 뒤 다시 시도해 주세요.", 429);

  const raw = (await req.text()).slice(0, 20000);
  const body = parseSaveBody(req.headers.get("content-type") ?? "", raw);
  const key = req.headers.get("x-vidbox-key") ?? body.key;
  if (!timingSafeEqual(await authToken(key), await authToken(password))) {
    fails.set(ip, { n: (fresh?.n ?? 0) + 1, at: fresh?.at ?? now });
    return text("⛔ 비밀번호가 맞지 않습니다. 단축어의 x-vidbox-key 값을 확인해 주세요.", 401);
  }
  fails.delete(ip);

  const v = await parseWithResolve(body.text);
  if (!v) return text("⚠️ 동영상 주소를 찾지 못했습니다. 영상 화면에서 [공유]로 실행해 주세요.", 400);
  const hint = v.provider === "web" ? pageHint(v.url) : null;
  if (hint && !hint.canTry) return text(`⚠️ ${hint.title}\n${hint.body}`, 400);

  const meta = await fetchMeta(v);
  const item: InboxItem = {
    key: v.key,
    provider: v.provider,
    url: v.url,
    title: meta.title ?? defaultTitle(v),
    thumb: meta.thumb ?? v.thumb,
    start: v.start,
    folder: body.folder,
    note: body.note || (meta.desc ?? ""),
    savedAt: now,
  };
  try {
    await putItem(item);
  } catch (e) {
    console.error("save failed", e);
    return text("⚠️ 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 502);
  }
  return text(`✅ VidBox에 저장했습니다\n${item.title}${item.folder ? `\n📁 ${item.folder}` : ""}`);
}
