"use client";
import { useCallback, useEffect, useState } from "react";
import type { Coords } from "./geo";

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
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(getToken() ? { "x-app-token": getToken() } : {}),
      ...init?.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.message ?? `요청 실패 (${res.status})`);
  return body as T;
}

export type LocationState = {
  coords: Coords | null;
  accuracy?: number;
  error: string | null;
  loading: boolean;
  refresh: () => void;
};

/** 아이폰 GPS 현재 위치 (HTTPS 또는 localhost에서만 동작) */
export function useLocation(): LocationState {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [accuracy, setAccuracy] = useState<number>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setError("이 브라우저는 위치 기능을 지원하지 않습니다.");
      return;
    }
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setAccuracy(pos.coords.accuracy);
        setError(null);
        setLoading(false);
      },
      (err) => {
        setError(
          err.code === err.PERMISSION_DENIED
            ? "위치 권한이 꺼져 있습니다. 설정 > 개인정보 보호 > 위치 서비스 > Safari 웹 사이트에서 허용해 주세요."
            : "현재 위치를 가져오지 못했습니다.",
        );
        setLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { coords, accuracy, error, loading, refresh };
}
