"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { distanceM, type Coords } from "./geo";
import { addGoogleCalls, remaining } from "./quota";

const TOKEN_KEY = "matzip.token";

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}
export function setToken(t: string) {
  localStorage.setItem(TOKEN_KEY, t.trim());
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const left = remaining();
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(getToken() ? { "x-app-token": encodeURIComponent(getToken()) } : {}),
      // 오늘 남은 Google 호출 수 → 0이면 서버가 Google을 부르지 않음
      ...(Number.isFinite(left) ? { "x-google-budget": String(left) } : {}),
      ...init?.headers,
    },
  });
  addGoogleCalls(Number(res.headers.get("x-google-calls") ?? "0") || 0);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.message ?? `요청 실패 (${res.status})`);
  return body as T;
}

export type LocationState = {
  coords: Coords | null;
  accuracy?: number;
  /** 마지막으로 위치를 받은 시각 */
  updatedAt?: number;
  /** 행정동 이름. 예: "중구 을지로동" */
  region?: string | null;
  /** 직전 위치에서 이동한 거리(m). 첫 위치면 undefined */
  movedM?: number;
  error: string | null;
  loading: boolean;
  /** GPS를 새로 받는다 (캐시된 위치 사용 안 함) */
  refresh: () => void;
};

/** 아이폰 GPS 현재 위치 (HTTPS 또는 localhost에서만 동작) */
export function useLocation(): LocationState {
  const [state, setState] = useState<Omit<LocationState, "refresh" | "loading">>({ coords: null, error: null });
  const [loading, setLoading] = useState(false);
  const prev = useRef<Coords | null>(null);

  const request = useCallback((fresh: boolean) => {
    if (!("geolocation" in navigator)) {
      setState((s) => ({ ...s, error: "이 브라우저는 위치 기능을 지원하지 않습니다." }));
      return;
    }
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const movedM = prev.current ? Math.round(distanceM(prev.current, coords)) : undefined;
        prev.current = coords;
        setState((s) => ({ ...s, coords, accuracy: pos.coords.accuracy, updatedAt: Date.now(), movedM, error: null }));
        setLoading(false);
        api<{ name: string | null }>(`/api/region?lat=${coords.lat}&lng=${coords.lng}`)
          .then(({ name }) => setState((s) => ({ ...s, region: name })))
          .catch(() => {});
      },
      (err) => {
        setState((s) => ({
          ...s,
          error:
            err.code === err.PERMISSION_DENIED
              ? "위치 권한이 꺼져 있습니다. 설정 > 개인정보 보호 > 위치 서비스 > Safari 웹 사이트에서 허용해 주세요."
              : "현재 위치를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.",
        }));
        setLoading(false);
      },
      // 수동 새로고침은 캐시 없이 GPS를 새로 받는다
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: fresh ? 0 : 60_000 },
    );
  }, []);

  useEffect(() => {
    request(false);
  }, [request]);

  const refresh = useCallback(() => request(true), [request]);
  return { ...state, loading, refresh };
}
