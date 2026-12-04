"use client";
import { useEffect, useState } from "react";

/**
 * 방문 사진 저장소 (IndexedDB).
 * localStorage는 약 5MB 한도라 사진을 담을 수 없어 IndexedDB에 Blob으로 저장한다.
 * - full: 긴 변 1600px JPEG(약 200~400KB) — 크게 보기·백업용
 * - thumb: 긴 변 360px JPEG(약 20~40KB) — 목록·방문기록 미리보기용
 */
const DB = "matzip";
const STORE = "photos";
const FULL_MAX = 1600;
const THUMB_MAX = 360;

type PhotoRow = { id: string; full: Blob; thumb: Blob; createdAt: string };

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(req ? (req.result as T) : (undefined as T));
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error("저장 공간이 부족합니다."));
      }),
  );
}

/** 이미지 축소. <img>로 그리면 아이폰 사진의 회전(EXIF) 정보가 자동 반영된다. */
async function resize(src: Blob, max: number, quality: number): Promise<Blob> {
  const url = URL.createObjectURL(src);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("사진 변환 실패"))), "image/jpeg", quality),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

const newId = () => `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

/** 사진 파일을 줄여서 저장하고 id를 돌려준다 */
export async function savePhoto(file: Blob, id = newId()): Promise<string> {
  const [full, thumb] = await Promise.all([resize(file, FULL_MAX, 0.82), resize(file, THUMB_MAX, 0.75)]);
  await tx("readwrite", (s) => s.put({ id, full, thumb, createdAt: new Date().toISOString() } satisfies PhotoRow));
  // 홈 화면 앱이 아니어도 브라우저가 임의로 지우지 않도록 영구 저장 요청 (지원 시)
  void navigator.storage?.persist?.();
  return id;
}

export async function getPhoto(id: string): Promise<PhotoRow | undefined> {
  return tx<PhotoRow | undefined>("readonly", (s) => s.get(id));
}

export async function deletePhotos(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx("readwrite", (s) => {
    ids.forEach((id) => s.delete(id));
  });
}

/** 어떤 방문 기록에도 연결되지 않은 사진 정리 (앱 시작 시 1회) */
export async function gcPhotos(referenced: Set<string>): Promise<number> {
  const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
  const orphans = keys.map(String).filter((k) => !referenced.has(k));
  await deletePhotos(orphans);
  return orphans.length;
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/** 백업용: id → JPEG data URL */
export async function exportPhotos(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const row = await getPhoto(id);
    if (row) out[id] = await blobToDataUrl(row.full);
  }
  return out;
}

/** 복원용: data URL을 같은 id로 다시 저장 (이미 있으면 건너뜀) */
export async function importPhotos(map: Record<string, string>): Promise<number> {
  let n = 0;
  for (const [id, dataUrl] of Object.entries(map)) {
    if (await getPhoto(id)) continue;
    const blob = await (await fetch(dataUrl)).blob();
    await savePhoto(blob, id);
    n++;
  }
  return n;
}

/** 사진 id → 화면 표시용 URL (컴포넌트가 사라지면 메모리 해제) */
export function usePhotoUrl(id: string | undefined, kind: "thumb" | "full" = "thumb"): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!id) return;
    let alive = true;
    let objectUrl: string | undefined;
    getPhoto(id)
      .then((row) => {
        if (!alive || !row) return;
        objectUrl = URL.createObjectURL(row[kind]);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, kind]);
  return url;
}

/** 저장된 맛집 전체에서 사진 id 모으기 */
export function allPhotoIds(places: { visits: { photos?: string[] }[] }[]): string[] {
  return places.flatMap((p) => p.visits.flatMap((v) => v.photos ?? []));
}
