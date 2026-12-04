"use client";
import { useSyncExternalStore } from "react";

/**
 * Google Places 일일 호출 한도 (기기 기준).
 * 서버가 응답 헤더 x-google-calls로 "이번 요청에서 실제 Google을 부른 횟수"를 알려주면
 * 한국 날짜 기준으로 누적한다. 캐시 적중·카카오 검색은 0회로 집계된다.
 * 예) 한도 100, 오늘 사용 98 → 남은 2회. 0이 되면 서버가 Google 호출을 하지 않는다.
 */
const KEY = "matzip.googleQuota.v1";
export const DEFAULT_LIMIT = 100;

export type QuotaState = { date: string; used: number; limit: number };

const todayKst = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());

let cache: QuotaState | null = null;
const listeners = new Set<() => void>();

function read(): QuotaState {
  const today = todayKst();
  if (cache && cache.date === today) return cache;
  let saved: Partial<QuotaState> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    /* 무시 */
  }
  const limit = typeof saved.limit === "number" ? saved.limit : DEFAULT_LIMIT;
  // 날짜가 바뀌면 사용량 0부터
  cache = { date: today, used: saved.date === today ? (saved.used ?? 0) : 0, limit };
  return cache;
}

function write(next: QuotaState) {
  cache = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

export function getQuota(): QuotaState {
  return read();
}

/** 남은 호출 수. 한도 0 = 무제한 */
export function remaining(q: QuotaState = read()): number {
  return q.limit === 0 ? Number.POSITIVE_INFINITY : Math.max(0, q.limit - q.used);
}

export function addGoogleCalls(n: number) {
  if (n > 0) {
    const q = read();
    write({ ...q, used: q.used + n });
  }
}

export function setGoogleLimit(limit: number) {
  write({ ...read(), limit: Math.max(0, Math.floor(limit)) });
}

const SERVER: QuotaState = { date: "", used: 0, limit: DEFAULT_LIMIT };
export function useQuota(): QuotaState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => SERVER,
  );
}
