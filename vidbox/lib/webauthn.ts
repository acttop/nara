// Face ID(WebAuthn) 로 잠긴 폴더 열기 — 서버 검증용 순수 함수 (node:crypto 만 사용, 외부 라이브러리 없음)
// 저장소 없이 동작: 등록한 공개키는 서버 비밀값으로 서명한 "티켓"에 담아 그 기기(localStorage)에 둔다.
// 서버 비밀값은 APP_PASSWORD 에서 파생 → 비밀번호를 바꾸면 기존 Face ID 등록은 모두 무효가 됨.
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";

export const b64u = {
  enc: (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url"),
  dec: (s: string) => Buffer.from(s, "base64url"),
};

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export function serverKey(password: string): Buffer {
  return sha256(`vidbox:faceid:v1:${password}`);
}

function mac(key: Buffer, s: string): string {
  return createHmac("sha256", key).update(s).digest("base64url");
}

function macOk(key: Buffer, s: string, sig: string): boolean {
  const a = Buffer.from(mac(key, s));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── 챌린지: "만료시각.난수.서명" 문자열 (서버에 저장하지 않음) ──
export const CHALLENGE_TTL = 10 * 60_000;

export function makeChallenge(key: Buffer, now = Date.now()): string {
  const body = `${now + CHALLENGE_TTL}.${b64u.enc(randomBytes(18))}`;
  return b64u.enc(Buffer.from(`${body}.${mac(key, body)}`));
}

export function checkChallenge(key: Buffer, challengeB64u: string, now = Date.now()): boolean {
  const s = b64u.dec(challengeB64u).toString();
  const i = s.lastIndexOf(".");
  if (i < 0) return false;
  const body = s.slice(0, i);
  if (!macOk(key, body, s.slice(i + 1))) return false;
  const exp = Number(body.split(".")[0]);
  return Number.isFinite(exp) && now <= exp;
}

// ── 최소 CBOR 디코더 (attestationObject·COSE 키 읽기에 필요한 만큼) ──
export function cborDecode(buf: Uint8Array, start = 0): { value: unknown; end: number } {
  let p = start;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const readLen = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) return buf[p++];
    if (info === 25) { const v = dv.getUint16(p); p += 2; return v; }
    if (info === 26) { const v = dv.getUint32(p); p += 4; return v; }
    if (info === 27) { const v = Number(dv.getBigUint64(p)); p += 8; return v; }
    throw new Error("cbor: 지원하지 않는 길이");
  };
  const item = (): unknown => {
    if (p >= buf.length) throw new Error("cbor: 데이터가 끝남");
    const ib = buf[p++];
    const major = ib >> 5;
    const info = ib & 31;
    switch (major) {
      case 0: return readLen(info);
      case 1: return -1 - readLen(info);
      case 2: { const n = readLen(info); const v = buf.slice(p, p + n); p += n; return v; }
      case 3: { const n = readLen(info); const v = Buffer.from(buf.slice(p, p + n)).toString("utf8"); p += n; return v; }
      case 4: { const n = readLen(info); const a: unknown[] = []; for (let i = 0; i < n; i++) a.push(item()); return a; }
      case 5: {
        const n = readLen(info);
        const m = new Map<unknown, unknown>();
        for (let i = 0; i < n; i++) { const k = item(); m.set(k, item()); }
        return m;
      }
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        throw new Error("cbor: 지원하지 않는 값");
      default:
        throw new Error("cbor: 지원하지 않는 형식");
    }
  };
  const value = item();
  return { value, end: p };
}

// ── authenticatorData ──
export type AuthData = { rpIdHash: Buffer; flags: number; signCount: number; credId?: Buffer; cose?: Map<unknown, unknown> };
export const FLAG_UP = 0x01; // 사용자가 있음
export const FLAG_UV = 0x04; // 생체/기기 인증으로 본인 확인
const FLAG_AT = 0x40;

export function parseAuthData(ad: Uint8Array): AuthData {
  if (ad.length < 37) throw new Error("authData 길이 부족");
  const b = Buffer.from(ad);
  const out: AuthData = { rpIdHash: b.subarray(0, 32), flags: b[32], signCount: b.readUInt32BE(33) };
  if (out.flags & FLAG_AT) {
    let p = 37 + 16; // aaguid
    const n = b.readUInt16BE(p);
    p += 2;
    out.credId = b.subarray(p, p + n);
    p += n;
    const { value } = cborDecode(b, p);
    if (!(value instanceof Map)) throw new Error("공개키 형식 오류");
    out.cose = value;
  }
  return out;
}

/** COSE 공개키 → JWK (ES256 / RS256 만 허용) */
export function coseToJwk(cose: Map<unknown, unknown>): { alg: number; jwk: Record<string, string> } {
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) {
    const x = cose.get(-2) as Uint8Array;
    const y = cose.get(-3) as Uint8Array;
    return { alg: -7, jwk: { kty: "EC", crv: "P-256", x: b64u.enc(x), y: b64u.enc(y) } };
  }
  if (kty === 3 && alg === -257) {
    return { alg: -257, jwk: { kty: "RSA", n: b64u.enc(cose.get(-1) as Uint8Array), e: b64u.enc(cose.get(-2) as Uint8Array) } };
  }
  throw new Error("지원하지 않는 키 종류");
}

// ── clientDataJSON 확인 ──
function checkClientData(key: Buffer, cdj: Buffer, type: string, origin: string): string | null {
  let cd: { type?: string; challenge?: string; origin?: string };
  try {
    cd = JSON.parse(cdj.toString("utf8"));
  } catch {
    return "clientData 형식 오류";
  }
  if (cd.type !== type) return "요청 종류가 다름";
  if (cd.origin !== origin) return "다른 사이트에서 온 요청";
  if (!cd.challenge || !checkChallenge(key, cd.challenge)) return "만료되었거나 잘못된 요청";
  return null;
}

function checkRp(ad: AuthData, origin: string): string | null {
  const host = new URL(origin).hostname;
  if (!ad.rpIdHash.equals(sha256(host))) return "다른 사이트용 인증";
  if (!(ad.flags & FLAG_UP) || !(ad.flags & FLAG_UV)) return "본인 확인(Face ID)이 되지 않음";
  return null;
}

// ── 티켓: 등록한 공개키를 서버 서명과 함께 기기에 보관 ──
type TicketBody = { id: string; alg: number; jwk: Record<string, string> };

export function makeTicket(key: Buffer, body: TicketBody): string {
  const s = b64u.enc(Buffer.from(JSON.stringify(body)));
  return `${s}.${mac(key, s)}`;
}

export function readTicket(key: Buffer, ticket: string): TicketBody | null {
  const [s, sig] = String(ticket).split(".");
  if (!s || !sig || !macOk(key, s, sig)) return null;
  try {
    return JSON.parse(b64u.dec(s).toString()) as TicketBody;
  } catch {
    return null;
  }
}

/** 등록: 기기가 만든 새 키를 확인하고 티켓을 돌려줌 */
export function verifyRegistration(
  key: Buffer,
  origin: string,
  cred: { id: string; clientDataJSON: string; attestationObject: string },
): { ok: true; ticket: string } | { ok: false; reason: string } {
  try {
    const bad = checkClientData(key, b64u.dec(cred.clientDataJSON), "webauthn.create", origin);
    if (bad) return { ok: false, reason: bad };
    const att = cborDecode(b64u.dec(cred.attestationObject)).value;
    if (!(att instanceof Map)) return { ok: false, reason: "등록 정보 형식 오류" };
    const ad = parseAuthData(att.get("authData") as Uint8Array);
    const rpBad = checkRp(ad, origin);
    if (rpBad) return { ok: false, reason: rpBad };
    if (!ad.credId || !ad.cose) return { ok: false, reason: "공개키가 없음" };
    if (b64u.enc(ad.credId) !== cred.id) return { ok: false, reason: "키 ID 불일치" };
    const { alg, jwk } = coseToJwk(ad.cose);
    return { ok: true, ticket: makeTicket(key, { id: cred.id, alg, jwk }) };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "확인 실패" };
  }
}

/** 열기: 티켓의 공개키로 Face ID 서명을 확인 */
export function verifyAssertion(
  key: Buffer,
  origin: string,
  ticket: string,
  cred: { id: string; clientDataJSON: string; authenticatorData: string; signature: string },
): { ok: true } | { ok: false; reason: string } {
  try {
    const t = readTicket(key, ticket);
    if (!t) return { ok: false, reason: "등록 정보가 없거나 만료됨 (다시 등록해 주세요)" };
    if (t.id !== cred.id) return { ok: false, reason: "등록한 키가 아님" };
    const cdj = b64u.dec(cred.clientDataJSON);
    const bad = checkClientData(key, cdj, "webauthn.get", origin);
    if (bad) return { ok: false, reason: bad };
    const adBytes = b64u.dec(cred.authenticatorData);
    const rpBad = checkRp(parseAuthData(adBytes), origin);
    if (rpBad) return { ok: false, reason: rpBad };
    const data = Buffer.concat([adBytes, sha256(cdj)]);
    const pub = createPublicKey({ key: t.jwk, format: "jwk" });
    const good =
      t.alg === -7
        ? verify("sha256", data, { key: pub, dsaEncoding: "der" }, b64u.dec(cred.signature))
        : verify("sha256", data, pub, b64u.dec(cred.signature));
    return good ? { ok: true } : { ok: false, reason: "서명이 맞지 않음" };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "확인 실패" };
  }
}
