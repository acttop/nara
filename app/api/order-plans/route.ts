import { NextRequest, NextResponse } from "next/server";
import {
  KINDS,
  MAX_LIMIT,
  OPTIONAL_PARAMS,
  normalizeDate,
  normalizeMonth,
  type Kind,
} from "@/lib/orderPlan";

const DEFAULT_PROXY_BASE_URL = "https://k-skill-proxy.nomadamas.org";
const ROUTE = "/v1/g2b/order-plans";
const UPSTREAM_TIMEOUT_MS = 30_000;

// 동일 조건 반복 조회용 짧은 TTL 인메모리 캐시 (PRD 10장)
const cacheTtlMs =
  Number(process.env.ORDER_PLAN_CACHE_TTL_SECONDS ?? "120") * 1000;
const cache = new Map<string, { expires: number; body: unknown }>();

function proxyBaseUrl(): string {
  const raw = process.env.KSKILL_PROXY_BASE_URL?.trim();
  return (raw || DEFAULT_PROXY_BASE_URL).replace(/\/+$/, "");
}

function badRequest(message: string) {
  return NextResponse.json({ error: "bad_request", message }, { status: 400 });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const kind = (params.get("kind") ?? "goods") as Kind;
  if (!KINDS.includes(kind)) {
    return badRequest(`kind는 ${KINDS.join(", ")} 중 하나여야 합니다.`);
  }

  const page = Number(params.get("page") ?? "1");
  if (!Number.isInteger(page) || page < 1) {
    return badRequest("page는 1 이상의 정수여야 합니다.");
  }
  const limit = Number(params.get("limit") ?? "20");
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return badRequest(`limit은 1~${MAX_LIMIT} 사이여야 합니다.`);
  }

  const query = new URLSearchParams({
    kind,
    page: String(page),
    limit: String(limit),
  });

  for (const key of OPTIONAL_PARAMS) {
    const raw = params.get(key)?.trim();
    if (!raw) continue;
    if (key === "orderFrom" || key === "orderTo") {
      const normalized = normalizeMonth(raw);
      if (!normalized) return badRequest(`${key}는 YYYY-MM 형식이어야 합니다.`);
      query.set(key, normalized);
    } else if (key === "postedFrom" || key === "postedTo") {
      const normalized = normalizeDate(raw);
      if (!normalized) return badRequest(`${key}는 YYYY-MM-DD 형식이어야 합니다.`);
      query.set(key, normalized);
    } else {
      query.set(key, raw);
    }
  }

  const cacheKey = query.toString();
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return NextResponse.json(cached.body, {
      headers: { "x-cache": "hit" },
    });
  }

  const url = `${proxyBaseUrl()}${ROUTE}?${cacheKey}`;
  try {
    const upstream = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });

    const body = await upstream.json().catch(() => null);

    if (!upstream.ok) {
      // 프록시 키 미설정/미승인 등 운영 원인은 서버 로그에만 남기고
      // 사용자에게는 일반화된 메시지를 반환한다 (PRD 9장).
      console.error(`[order-plans] upstream ${upstream.status}:`, body);
      if (upstream.status === 400) {
        return NextResponse.json(
          {
            error: "bad_request",
            message:
              (body as { message?: string })?.message ??
              "검색 조건이 올바르지 않습니다.",
          },
          { status: 400 },
        );
      }
      return NextResponse.json(
        {
          error: "upstream_unavailable",
          message:
            "일시적으로 조회가 불가능합니다. 잠시 후 다시 시도해주세요.",
        },
        { status: 503 },
      );
    }

    if (cacheTtlMs > 0) {
      cache.set(cacheKey, { expires: Date.now() + cacheTtlMs, body });
      if (cache.size > 500) {
        const now = Date.now();
        for (const [key, entry] of cache) {
          if (entry.expires <= now) cache.delete(key);
        }
      }
    }
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (error) {
    const isTimeout =
      error instanceof DOMException && error.name === "TimeoutError";
    console.error("[order-plans] proxy request failed:", error);
    return NextResponse.json(
      {
        error: isTimeout ? "timeout" : "network_error",
        message: isTimeout
          ? "응답이 지연되고 있습니다. 다시 시도해주세요."
          : "일시적으로 조회가 불가능합니다. 잠시 후 다시 시도해주세요.",
      },
      { status: 504 },
    );
  }
}
