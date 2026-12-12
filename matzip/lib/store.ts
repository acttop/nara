"use client";
import { findDuplicates, mergePlaces } from "./place";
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

/* ── 클라우드 동기화용 변경 추적 ─────────────────────────────
 * dirty: 아직 클라우드에 올리지 않은 변경. id → { v: 변경 번호, del: 삭제 시각(삭제인 경우) }
 * 예) 맛집 수정 → { "p_abc": { v: 3 } }, 맛집 삭제 → { "p_abc": { v: 4, del: "2026-12-04T10:00:00Z" } }
 */
const DIRTY_KEY = "matzip.sync.dirty.v1";
export type DirtyEntry = { v: number; del?: string };
let dirtyCache: Record<string, DirtyEntry> | null = null;
let dirtySeq = Date.now();
const changeListeners = new Set<() => void>();

function readDirty(): Record<string, DirtyEntry> {
  if (dirtyCache) return dirtyCache;
  try {
    dirtyCache = JSON.parse(localStorage.getItem(DIRTY_KEY) ?? "{}");
  } catch {
    dirtyCache = {};
  }
  return dirtyCache!;
}

function writeDirty(next: Record<string, DirtyEntry>) {
  dirtyCache = next;
  localStorage.setItem(DIRTY_KEY, JSON.stringify(next));
}

function markDirty(ids: string[], deleted = false) {
  if (ids.length === 0) return;
  const d = { ...readDirty() };
  const now = new Date().toISOString();
  for (const id of ids) d[id] = deleted ? { v: ++dirtySeq, del: now } : { v: ++dirtySeq };
  writeDirty(d);
  changeListeners.forEach((l) => l());
}

export function getDirty(): Record<string, DirtyEntry> {
  return readDirty();
}

/** 올린 변경 정리. 업로드 중에 다시 바뀐 항목(v가 달라짐)은 남겨 둔다 */
export function clearDirty(sent: Record<string, DirtyEntry>) {
  const d = { ...readDirty() };
  for (const [id, e] of Object.entries(sent)) if (d[id]?.v === e.v) delete d[id];
  writeDirty(d);
}

/** 처음 클라우드를 켤 때: 기기에 있는 기록 전체를 올릴 대상으로 표시 */
export function markAllDirty() {
  markDirty(read().map((p) => p.id));
}

/** 로컬 변경 시 알림 (동기화 예약용) */
export function onLocalChange(l: () => void): () => void {
  changeListeners.add(l);
  return () => changeListeners.delete(l);
}

/**
 * 클라우드 기록을 기기에 반영. 아직 올리지 않은 로컬 변경(dirty)이 있는 항목은 건드리지 않는다.
 * 반환: 바뀐 건수
 */
export function applyRemote(rows: { id: string; data: SavedPlace; updated_at: string; deleted: boolean }[]): number {
  const dirty = readDirty();
  const list = [...read()];
  let changed = 0;
  for (const r of rows) {
    if (dirty[r.id]) continue;
    const i = list.findIndex((x) => x.id === r.id);
    if (r.deleted) {
      if (i >= 0) {
        list.splice(i, 1);
        changed++;
      }
    } else if (i < 0) {
      list.push(r.data);
      changed++;
    } else if (new Date(r.updated_at) > new Date(list[i].updatedAt)) {
      list[i] = r.data;
      changed++;
    }
  }
  if (changed) write(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  return changed;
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
  markDirty([p.id]);
}

/** 사용자가 편집 중인 다른 필드는 건드리지 않고 일부 필드만 갱신 */
export function patchPlace(id: string, patch: Partial<SavedPlace>) {
  const now = new Date().toISOString();
  write(read().map((x) => (x.id === id ? { ...x, ...patch, updatedAt: now } : x)));
  markDirty([id]);
}

/**
 * Google 영업정보·평점만 갱신. 언제든 다시 받을 수 있는 정보라 수정 시각을 바꾸지 않고 백업 대상으로도 표시하지 않는다.
 * (예전에는 수정 시각을 바꿔서, 다른 기기에서 평점만 새로 받아도 그 기기의 옛 기록이 클라우드의 새 방문 기록을 덮어쓸 수 있었음)
 */
export function patchInfo(id: string, info: SavedPlace["info"]) {
  write(read().map((x) => (x.id === id ? { ...x, info } : x)));
}

export function removePlace(id: string) {
  write(read().filter((p) => p.id !== id));
  markDirty([id], true);
}

export { newSavedPlace } from "./place";

/** 중복 저장된 곳 합치기 (설정·내 맛집의 [중복 합치기]). 반환: 지운 기록 수 */
export function mergeDuplicates(): number {
  const list = read();
  const groups = findDuplicates(list);
  if (!groups.length) return 0;
  const removed = new Set<string>();
  const kept = new Map<string, SavedPlace>();
  const now = new Date().toISOString();
  for (const g of groups) {
    const { keep, remove } = mergePlaces(g);
    kept.set(keep.id, { ...keep, updatedAt: now });
    remove.forEach((id) => removed.add(id));
  }
  write(list.filter((p) => !removed.has(p.id)).map((p) => kept.get(p.id) ?? p));
  markDirty([...kept.keys()]);
  markDirty([...removed], true);
  return removed.size;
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
  const touched: string[] = [];
  const replacedIds: string[] = [];
  for (const p of incoming) {
    if (!p || typeof p.name !== "string" || typeof p.id !== "string") continue;
    const i = list.findIndex((x) => x.id === p.id || (p.kakaoId && x.kakaoId === p.kakaoId));
    if (i < 0) {
      list.push(p);
      added++;
      touched.push(p.id);
    } else if ((p.updatedAt ?? "") > (list[i].updatedAt ?? "")) {
      // 같은 카카오 장소인데 id가 다르면 기존 id는 클라우드에서도 삭제 처리
      if (list[i].id !== p.id) replacedIds.push(list[i].id);
      list[i] = p;
      updated++;
      touched.push(p.id);
    }
  }
  write(list);
  markDirty(touched);
  markDirty(replacedIds, true);
  return { added, updated };
}
