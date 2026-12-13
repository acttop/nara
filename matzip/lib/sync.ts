"use client";
import { useSyncExternalStore } from "react";
import { ApiError, api, getToken } from "./client";
import { allPhotoIds, getPhoto, savePhoto } from "./photos";
import { applyRemote, clearDirty, getDirty, markAllDirty, readPlaces } from "./store";
import type { SavedPlace } from "./types";

/**
 * 클라우드 자동 백업 (Supabase).
 * 기기(localStorage/IndexedDB)가 원본이고, 바뀔 때마다 클라우드와 맞춘다.
 *
 * 한 번의 동기화 순서
 *  1) 클라우드 전체 기록·사진 목록 받기
 *  2) 기기에서 바뀐 기록 올리기 (클라우드가 더 최신이면 클라우드 우선)
 *  3) 클라우드 기록을 기기에 반영 (다른 기기에서 추가·수정·삭제한 것)
 *  4) 사진: 기기에만 있는 사진 업로드, 클라우드에만 있는 사진 다운로드, 아무 기록에도 없는 클라우드 사진 삭제
 */
export type SyncState = "off" | "idle" | "syncing" | "error" | "offline";
export type SyncStatus = {
  state: SyncState;
  message?: string;
  lastSyncAt?: number;
  cloudPlaces?: number;
  cloudPhotos?: number;
};

const INIT_KEY = "matzip.sync.init.v1";
const LAST_KEY = "matzip.sync.last.v1";

let status: SyncStatus = { state: "idle" };
const listeners = new Set<() => void>();
function set(next: Partial<SyncStatus>) {
  status = { ...status, ...next };
  listeners.forEach((l) => l());
}

let running = false;
let again = false;

type Row = { id: string; data: SavedPlace; updated_at: string; deleted: boolean };

async function photoFetch(id: string, init?: RequestInit) {
  return fetch(`/api/photos/${id}`, {
    ...init,
    headers: { ...(getToken() ? { "x-app-token": encodeURIComponent(getToken()) } : {}), ...init?.headers },
  });
}

export async function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    set({ state: "offline", message: "오프라인 — 연결되면 자동으로 백업합니다." });
    return;
  }
  running = true;
  set({ state: "syncing", message: undefined });
  try {
    // 1) 클라우드 현황
    const remote = await api<{ rows: Row[]; photos: string[] }>("/api/sync");
    if (!localStorage.getItem(INIT_KEY)) {
      markAllDirty(); // 처음 켜는 기기: 기존 기록 전체 업로드
      localStorage.setItem(INIT_KEY, new Date().toISOString());
    }

    // 2) 기기 변경 업로드 (200건씩)
    const dirty = { ...getDirty() };
    const places = readPlaces();
    const rows: Row[] = [];
    for (const [id, e] of Object.entries(dirty)) {
      if (e.del) rows.push({ id, data: {} as SavedPlace, updated_at: e.del, deleted: true });
      else {
        const p = places.find((x) => x.id === id);
        if (p) rows.push({ id, data: p, updated_at: p.updatedAt, deleted: false });
      }
    }
    for (let i = 0; i < rows.length; i += 200) {
      await api("/api/sync", { method: "POST", body: JSON.stringify({ rows: rows.slice(i, i + 200) }) });
    }
    clearDirty(dirty); // 클라우드가 더 최신이라 거절된(stale) 항목도 정리 → 아래에서 클라우드 본으로 교체

    // 3) 클라우드 → 기기
    applyRemote(remote.rows);

    // 4) 사진
    const referenced = new Set(allPhotoIds(readPlaces()));
    const inCloud = new Set(remote.photos);
    for (const id of referenced) {
      if (inCloud.has(id)) {
        if (!(await getPhoto(id))) {
          const res = await photoFetch(id);
          if (res.ok) await savePhoto(await res.blob(), id);
        }
      } else {
        const local = await getPhoto(id);
        if (local) {
          const res = await photoFetch(id, { method: "PUT", body: local.full, headers: { "Content-Type": "image/jpeg" } });
          if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).message ?? "사진 업로드 실패");
        }
      }
    }
    // 어떤 기록에도 없는 클라우드 사진 정리 (한 번에 최대 50장)
    for (const id of remote.photos.filter((id) => !referenced.has(id)).slice(0, 50)) {
      await photoFetch(id, { method: "DELETE" });
    }

    const live = remote.rows.filter((r) => !r.deleted).map((r) => r.id);
    const now = Date.now();
    localStorage.setItem(LAST_KEY, String(now));
    set({
      state: "idle",
      lastSyncAt: now,
      cloudPlaces: new Set([...live, ...readPlaces().map((p) => p.id)]).size,
      cloudPhotos: referenced.size,
    });
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 503) set({ state: "off", message: err.message });
    // 토큰을 아직 넣지 않은 것은 오류가 아니라 '꺼짐'. 넣었는데 틀리면 오류
    else if (err.status === 401 && !getToken()) set({ state: "off", message: "맨 위 「접근 토큰」을 입력하고 [저장]하면 백업이 켜집니다." });
    else if (err.status === 401) set({ state: "error", message: "접근 토큰이 맞지 않습니다. 맨 위 「접근 토큰」을 다시 확인해 주세요." });
    else set({ state: "error", message: err.message || "백업 중 오류가 발생했습니다." });
  } finally {
    running = false;
    if (again) {
      again = false;
      void syncNow();
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** 연속 수정 시 2초 모았다가 한 번에 동기화 */
export function scheduleSync(delayMs = 2000) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delayMs);
}

function read(): SyncStatus {
  if (status.lastSyncAt == null && typeof localStorage !== "undefined") {
    const last = Number(localStorage.getItem(LAST_KEY) ?? "");
    if (last) status = { ...status, lastSyncAt: last };
  }
  return status;
}
const SERVER: SyncStatus = { state: "idle" };
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => SERVER,
  );
}
