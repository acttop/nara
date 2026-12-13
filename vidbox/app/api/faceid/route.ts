// Face ID(WebAuthn)로 잠긴 폴더 열기. middleware 로 로그인한 사람만 부를 수 있음.
//  POST {action:"challenge"}                       → {challenge}
//  POST {action:"register", password, credential}  → {ticket}  (등록은 로그인 비밀번호를 한 번 더 확인)
//  POST {action:"unlock", ticket, credential}      → {ok}
import { NextRequest, NextResponse } from "next/server";
import { checkPassword, clientIp, PW_STATUS } from "@/lib/password-check";
import { b64u, makeChallenge, serverKey, verifyAssertion, verifyRegistration } from "@/lib/webauthn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 같은 Face ID 응답을 다시 보내는 것(재사용) 막기 — 서버 인스턴스 안에서만 기억
const used = new Map<string, number>();
function firstUse(clientDataJSON: unknown): boolean {
  if (typeof clientDataJSON !== "string") return false;
  const now = Date.now();
  for (const [k, t] of used) if (now - t > 15 * 60_000) used.delete(k);
  let c = "";
  try {
    c = String(JSON.parse(b64u.dec(clientDataJSON).toString()).challenge ?? "");
  } catch {
    return false;
  }
  if (!c || used.has(c)) return false;
  used.set(c, now);
  return true;
}

function originOf(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? req.nextUrl.protocol.replace(":", "");
  return `${proto}://${host}`;
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return json({ ok: false, reason: "disabled" }, 409);
  const key = serverKey(password);
  let j: Record<string, unknown> = {};
  try {
    j = (await req.json()) as Record<string, unknown>;
  } catch {
    /* 아래에서 잘못된 요청 처리 */
  }
  const cred = (j.credential ?? {}) as Record<string, string>;

  if (j.action === "challenge") return json({ challenge: makeChallenge(key) });

  if (j.action === "register") {
    const pw = await checkPassword(clientIp(req.headers), j.password);
    if (pw !== "ok") return json({ ok: false, reason: pw }, PW_STATUS[pw]);
    const r = verifyRegistration(key, originOf(req), {
      id: String(cred.id ?? ""),
      clientDataJSON: String(cred.clientDataJSON ?? ""),
      attestationObject: String(cred.attestationObject ?? ""),
    });
    if (!r.ok) console.warn("[faceid] register", r.reason);
    return r.ok ? json({ ok: true, ticket: r.ticket }) : json({ ok: false, reason: r.reason }, 400);
  }

  if (j.action === "unlock") {
    if (!firstUse(cred.clientDataJSON)) return json({ ok: false, reason: "이미 쓴 요청" }, 400);
    const r = verifyAssertion(key, originOf(req), String(j.ticket ?? ""), {
      id: String(cred.id ?? ""),
      clientDataJSON: String(cred.clientDataJSON ?? ""),
      authenticatorData: String(cred.authenticatorData ?? ""),
      signature: String(cred.signature ?? ""),
    });
    if (!r.ok) console.warn("[faceid] unlock", r.reason);
    return r.ok ? json({ ok: true }) : json({ ok: false, reason: r.reason }, 401);
  }
  return json({ ok: false, reason: "bad-request" }, 400);
}
