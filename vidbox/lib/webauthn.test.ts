import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { b64u, checkChallenge, cborDecode, makeChallenge, serverKey, verifyAssertion, verifyRegistration } from "./webauthn.ts";

// 테스트용 최소 CBOR 인코더
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("x");
}
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest();

const ORIGIN = "https://vidbox.example.com";
const KEY = serverKey("테스트-비밀번호");

function device() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const credId = Buffer.from("credential-id-123");
  const cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, b64u.dec(jwk.x)], [-3, b64u.dec(jwk.y)]]);
  const authData = (flags: number, withKey: boolean) => {
    const base = Buffer.concat([sha("vidbox.example.com"), Buffer.from([flags, 0, 0, 0, 1])]);
    if (!withKey) return base;
    const len = Buffer.from([0, credId.length]);
    return Buffer.concat([base, Buffer.alloc(16), len, credId, cbor(cose)]);
  };
  const cd = (type: string, challenge: string, origin = ORIGIN) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  return {
    id: b64u.enc(credId),
    register(challenge: string, flags = 0x45, origin = ORIGIN) {
      const att = cbor(new Map<string, unknown>([["fmt", "none"], ["authData", authData(flags, true)]]));
      return { id: b64u.enc(credId), clientDataJSON: b64u.enc(cd("webauthn.create", challenge, origin)), attestationObject: b64u.enc(att) };
    },
    assert(challenge: string, flags = 0x05) {
      const ad = authData(flags, false);
      const c = cd("webauthn.get", challenge);
      const sig = sign("sha256", Buffer.concat([ad, sha(c)]), privateKey);
      return { id: b64u.enc(credId), clientDataJSON: b64u.enc(c), authenticatorData: b64u.enc(ad), signature: b64u.enc(sig) };
    },
  };
}

test("챌린지: 서버 서명·만료 확인", () => {
  const c = makeChallenge(KEY);
  assert.equal(checkChallenge(KEY, c), true);
  assert.equal(checkChallenge(serverKey("다른 비번"), c), false); // 비밀번호 바꾸면 무효
  assert.equal(checkChallenge(KEY, c, Date.now() + 11 * 60_000), false); // 10분 지나면 만료
  assert.equal(checkChallenge(KEY, "zzz"), false);
});

test("CBOR 디코드", () => {
  const m = cborDecode(cbor(new Map<unknown, unknown>([["a", 1], [-2, Buffer.from([1, 2])]]))).value as Map<unknown, unknown>;
  assert.equal(m.get("a"), 1);
  assert.deepEqual([...(m.get(-2) as Uint8Array)], [1, 2]);
});

test("Face ID 등록 → 열기 성공, 위조·다른 사이트·본인확인 없음은 거절", () => {
  const d = device();
  const reg = verifyRegistration(KEY, ORIGIN, d.register(makeChallenge(KEY)));
  assert.ok(reg.ok);
  const ticket = reg.ok ? reg.ticket : "";

  // 정상 열기
  assert.deepEqual(verifyAssertion(KEY, ORIGIN, ticket, d.assert(makeChallenge(KEY))), { ok: true });
  // 다른 기기(다른 키)로 서명 → 거절
  const other = device();
  assert.equal(verifyAssertion(KEY, ORIGIN, ticket, other.assert(makeChallenge(KEY))).ok, false);
  // 티켓 변조 → 거절
  assert.equal(verifyAssertion(KEY, ORIGIN, ticket.replace(/.$/, "x"), d.assert(makeChallenge(KEY))).ok, false);
  // 비밀번호가 바뀐 서버 → 기존 등록 무효
  assert.equal(verifyAssertion(serverKey("새 비번"), ORIGIN, ticket, d.assert(makeChallenge(KEY))).ok, false);
  // 서버가 만들지 않은 챌린지 → 거절
  assert.equal(verifyAssertion(KEY, ORIGIN, ticket, d.assert(b64u.enc(Buffer.from("fake")))).ok, false);
  // Face ID(본인 확인, UV) 없이 누르기만 한 경우 → 거절
  assert.equal(verifyAssertion(KEY, ORIGIN, ticket, d.assert(makeChallenge(KEY), 0x01)).ok, false);
  // 다른 사이트에서 등록 시도 → 거절
  assert.equal(verifyRegistration(KEY, ORIGIN, d.register(makeChallenge(KEY), 0x45, "https://evil.example.com")).ok, false);
});
