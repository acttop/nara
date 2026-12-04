import "server-only";
import { isMock } from "./server";
import * as real from "./supabase";
import type { CloudRow } from "./supabase";

export type { CloudRow };

/** MATZIP_MOCK=1 이고 Supabase 미설정이면 메모리 저장소로 동작 (화면 테스트용) */
const mem = { rows: new Map<string, CloudRow>(), photos: new Map<string, ArrayBuffer>() };
const useMem = () => isMock() && !real.cloudConfigured();

export const cloudConfigured = () => useMem() || real.cloudConfigured();

export async function listRows(): Promise<CloudRow[]> {
  return useMem() ? [...mem.rows.values()] : real.listRows();
}

export async function upsertRows(rows: CloudRow[]) {
  if (!useMem()) return real.upsertRows(rows);
  const saved: string[] = [];
  const stale: string[] = [];
  for (const r of rows) {
    const cur = mem.rows.get(r.id);
    if (cur && new Date(cur.updated_at) > new Date(r.updated_at)) stale.push(r.id);
    else {
      mem.rows.set(r.id, r);
      saved.push(r.id);
    }
  }
  return { saved, stale };
}

export const listPhotoIds = async () => (useMem() ? [...mem.photos.keys()] : real.listPhotoIds());
export const putPhoto = async (id: string, b: ArrayBuffer) =>
  useMem() ? void mem.photos.set(id, b) : real.putPhoto(id, b);
export const getPhoto = async (id: string) => (useMem() ? (mem.photos.get(id) ?? null) : real.getPhoto(id));
export const deletePhotos = async (ids: string[]) =>
  useMem() ? ids.forEach((id) => mem.photos.delete(id)) : real.deletePhotos(ids);
