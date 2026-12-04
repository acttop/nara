import "server-only";
import { NextRequest, NextResponse } from "next/server";

export const isMock = () => process.env.MATZIP_MOCK === "1";

/** APP_ACCESS_TOKEN이 설정돼 있으면 x-app-token 헤더가 일치해야 한다. */
export function checkAccess(req: NextRequest): NextResponse | null {
  const expected = process.env.APP_ACCESS_TOKEN?.trim();
  if (!expected) return null;
  if (req.headers.get("x-app-token") === expected) return null;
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
