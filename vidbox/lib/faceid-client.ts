// Face ID(WebAuthn) 브라우저 쪽 — 등록 티켓은 이 기기(localStorage)에만 둠.
// 아이폰 Safari는 탭(사용자 동작) 직후 바로 Face ID를 불러야 해서, 챌린지를 미리 받아 두고 동기적으로 꺼내 씀.
const TICKET_KEY = "vidbox:faceid";
const FRESH = 8 * 60_000; // 서버 챌린지 유효시간(10분)보다 조금 짧게

const enc = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const dec = (s: string) => {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
};

export function faceIdTicket(): string {
  try {
    return localStorage.getItem(TICKET_KEY) ?? "";
  } catch {
    return "";
  }
}
export function clearFaceId() {
  try {
    localStorage.removeItem(TICKET_KEY);
  } catch {
    /* 무시 */
  }
}

export async function faceIdSupported(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

let ready: { c: string; at: number } | null = null;
let loading: Promise<void> | null = null;

/** 챌린지를 미리 받아 둠 (화면이 뜰 때·쓰고 난 뒤) */
export function prefetchChallenge(): Promise<void> {
  if (ready && Date.now() - ready.at < FRESH) return Promise.resolve();
  loading ??= fetch("/api/faceid", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "challenge" }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { challenge?: string } | null) => {
      if (j?.challenge) ready = { c: j.challenge, at: Date.now() };
    })
    .catch(() => {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** 미리 받아 둔 챌린지를 꺼냄 (한 번 쓰면 버림) */
function takeChallenge(): string | null {
  const r = ready && Date.now() - ready.at < FRESH ? ready.c : null;
  ready = null;
  void prefetchChallenge();
  return r;
}

export function faceIdReadyNow(): boolean {
  return !!faceIdTicket() && !!ready && Date.now() - ready.at < FRESH;
}

export type FaceIdResult = { ok: true } | { ok: false; reason: "cancel" | "no-challenge" | "rejected" | "network"; status?: number };

/** 등록된 Face ID로 확인. 반드시 탭 핸들러 안에서 바로(await 전에) 부를 것 */
export function unlockWithFaceId(): Promise<FaceIdResult> {
  const ticket = faceIdTicket();
  const challenge = takeChallenge();
  if (!ticket || !challenge) return Promise.resolve({ ok: false, reason: "no-challenge" });
  let id = "";
  try {
    id = JSON.parse(new TextDecoder().decode(dec(ticket.split(".")[0]))).id;
  } catch {
    return Promise.resolve({ ok: false, reason: "rejected" });
  }
  return navigator.credentials
    .get({
      publicKey: {
        challenge: dec(challenge),
        allowCredentials: [{ type: "public-key", id: dec(id) }],
        userVerification: "required",
        timeout: 60_000,
      },
    })
    .then(
      async (c) => {
        const p = c as PublicKeyCredential;
        const a = p.response as AuthenticatorAssertionResponse;
        try {
          const r = await fetch("/api/faceid", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "unlock",
              ticket,
              credential: {
                id: enc(p.rawId),
                clientDataJSON: enc(a.clientDataJSON),
                authenticatorData: enc(a.authenticatorData),
                signature: enc(a.signature),
              },
            }),
          });
          return r.ok ? ({ ok: true } as const) : ({ ok: false, reason: "rejected", status: r.status } as const);
        } catch {
          return { ok: false, reason: "network" } as const;
        }
      },
      () => ({ ok: false, reason: "cancel" }) as const,
    );
}

export type RegisterResult = { ok: true } | { ok: false; reason: "cancel" | "no-challenge" | "wrong" | "too-many" | "failed" | "network" };

/** Face ID 등록: 로그인 비밀번호를 한 번 더 확인하고 이 기기에 키를 만듦. 탭 핸들러 안에서 바로 부를 것 */
export function registerFaceId(password: string): Promise<RegisterResult> {
  const challenge = takeChallenge();
  if (!challenge) return Promise.resolve({ ok: false, reason: "no-challenge" });
  return navigator.credentials
    .create({
      publicKey: {
        challenge: dec(challenge),
        rp: { name: "VidBox" },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "VidBox 잠긴 폴더", displayName: "VidBox 잠긴 폴더" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
        attestation: "none",
        timeout: 60_000,
      },
    })
    .then(
      async (c) => {
        const p = c as PublicKeyCredential;
        const a = p.response as AuthenticatorAttestationResponse;
        try {
          const r = await fetch("/api/faceid", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "register",
              password,
              credential: { id: enc(p.rawId), clientDataJSON: enc(a.clientDataJSON), attestationObject: enc(a.attestationObject) },
            }),
          });
          const j = (await r.json().catch(() => ({}))) as { ticket?: string };
          if (r.ok && j.ticket) {
            localStorage.setItem(TICKET_KEY, j.ticket);
            return { ok: true } as const;
          }
          return { ok: false, reason: r.status === 401 ? "wrong" : r.status === 429 ? "too-many" : "failed" } as const;
        } catch {
          return { ok: false, reason: "network" } as const;
        }
      },
      () => ({ ok: false, reason: "cancel" }) as const,
    );
}
