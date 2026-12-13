import "server-only";
import { NextRequest, NextResponse } from "next/server";

export const isMock = () => process.env.MATZIP_MOCK === "1";

/** APP_ACCESS_TOKEN이 설정돼 있으면 x-app-token 헤더가 일치해야 한다. */
/** 토큰 정규화: 앞뒤 공백·따옴표 제거. 예) ' "abc" ' → abc */
export function normToken(v: string | null | undefined): string {
  return (v ?? "").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
}

export function checkAccess(req: NextRequest): NextResponse | null {
  const expected = normToken(process.env.APP_ACCESS_TOKEN);
  if (!expected) return null;
  const raw = req.headers.get("x-app-token");
  let got = normToken(raw);
  try {
    got = normToken(decodeURIComponent(raw ?? "")); // 한글 등 비ASCII 토큰은 인코딩해서 보냄
  } catch {}
  if (got === expected) return null;
  return NextResponse.json(
    { error: "unauthorized", message: "접근 토큰이 필요합니다. [설정] 탭에서 입력해 주세요." },
    { status: 401 },
  );
}

export function jsonError(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

/** 짧은 TTL 인메모리 캐시 (서버리스 인스턴스 단위) */
export class TtlCache<T> {
  private map = new Map<string, { expires: number; value: T }>();
  constructor(private ttlMs: number, private max = 500) {}
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, { expires: Date.now() + this.ttlMs, value });
  }
}

export class UpstreamError extends Error {
  /** 사용자에게 보여줄 조치 안내 (키 값은 포함하지 않음) */
  hint?: string;
  constructor(public service: string, public status: number, detail: string) {
    super(`${service} ${status}: ${detail}`);
  }
}

export function parseCoord(v: string | null, min: number, max: number): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/**
 * 기기에서 보낸 오늘 남은 Google 호출 수 (x-google-budget 헤더).
 * 헤더가 없으면 제한 없음(undefined).
 */
export function googleBudget(req: NextRequest): number | undefined {
  const raw = req.headers.get("x-google-budget");
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export const GOOGLE_QUOTA_MESSAGE =
  "오늘 Google 호출 한도를 모두 사용했습니다. 해외 검색·영업시간 조회는 내일 다시 가능합니다. (한도 변경: 설정 탭)";

export function googleQuotaExceeded() {
  return NextResponse.json({ error: "google_quota", message: GOOGLE_QUOTA_MESSAGE }, { status: 429 });
}

/** 이번 요청에서 실제로 Google을 호출한 횟수를 기기에 알려준다 (캐시 적중 시 0) */
export function withGoogleCalls(res: NextResponse, calls: number): NextResponse {
  res.headers.set("x-google-calls", String(calls));
  return res;
}

/**
 * 클라우드 동기화 전용 접근 검사: 토큰이 서버에 설정되어 있어야만 허용 (개인 데이터 보호)
 */
export function checkSyncAccess(req: NextRequest): NextResponse | null {
  const expected = normToken(process.env.APP_ACCESS_TOKEN);
  if (!expected) {
    return NextResponse.json(
      { error: "token_required", message: "클라우드 백업이 아직 켜지지 않았습니다. Vercel 프로젝트 → Settings → Environment Variables에 APP_ACCESS_TOKEN(접근 토큰으로 쓸 값)을 추가하고 다시 배포하면 켜집니다." },
      { status: 503 },
    );
  }
  return checkAccess(req);
}

/** 사진 id 형식 검증. 예) ph_m3x9k2_ab12c */
export const PHOTO_ID = /^ph_[a-z0-9]+_[a-z0-9]+$/;
