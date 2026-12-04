"use client";
import { useSyncExternalStore } from "react";
import type { PlaceCandidate, SavedPlace } from "./types";

const KEY = "matzip.places.v1";
const EMPTY: SavedPlace[] = [];
let cache: SavedPlace[] | null = null;
const listeners = new Set<() => void>();

function read(): SavedPlace[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as SavedPlace[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: SavedPlace[]) {
  cache = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

/** 현재 저장된 맛집 (React 밖에서 읽기용) */
export function readPlaces(): SavedPlace[] {
  return read();
}

export function usePlaces(): SavedPlace[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function findSaved(kakaoId: string): SavedPlace | undefined {
  return read().find((p) => p.kakaoId === kakaoId);
}

export function upsertPlace(p: SavedPlace) {
  const now = new Date().toISOString();
  const list = read();
  const i = list.findIndex((x) => x.id === p.id);
  const next = { ...p, updatedAt: now };
  write(i >= 0 ? list.map((x, j) => (j === i ? next : x)) : [next, ...list]);
}

/** 사용자가 편집 중인 다른 필드는 건드리지 않고 일부 필드만 갱신 */
export function patchPlace(id: string, patch: Partial<SavedPlace>) {
  write(read().map((x) => (x.id === id ? { ...x, ...patch } : x)));
}

export function removePlace(id: string) {
  write(read().filter((p) => p.id !== id));
}

export function newSavedPlace(c: PlaceCandidate, link?: string): SavedPlace {
  const now = new Date().toISOString();
  const { distanceM: _d, ...base } = c;
  return {
    ...base,
    id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    status: "want",
    myRating: 0,
    menus: [],
    tags: [],
    memo: "",
    visits: [],
    links: link ? [link] : [],
    info: c.info ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/** 백업 JSON 내보내기 */
export function exportJson(): string {
  return JSON.stringify({ app: "matzip", version: 1, exportedAt: new Date().toISOString(), places: read() }, null, 2);
}

/**
 * 백업 복원: 같은 id(또는 같은 카카오 장소)는 더 최근 수정본으로 병합.
 * 반환: { added, updated }
 */
export function importJson(text: string): { added: number; updated: number } {
  const data = JSON.parse(text) as { places?: SavedPlace[] } | SavedPlace[];
  const incoming = Array.isArray(data) ? data : data.places;
  if (!Array.isArray(incoming)) throw new Error("맛집 백업 파일 형식이 아닙니다.");
  const list = [...read()];
  let added = 0;
  let updated = 0;
  for (const p of incoming) {
    if (!p || typeof p.name !== "string" || typeof p.id !== "string") continue;
    const i = list.findIndex((x) => x.id === p.id || (p.kakaoId && x.kakaoId === p.kakaoId));
    if (i < 0) {
      list.push(p);
      added++;
    } else if ((p.updatedAt ?? "") > (list[i].updatedAt ?? "")) {
      list[i] = p;
      updated++;
    }
  }
  write(list);
  return { added, updated };
}
