import type { MusicItem } from "./music";

export interface Playlist {
  id: string;
  name: string;
  note: string;
  tracks: MusicItem[];
  updatedAt: number;
}

/** 기기 간 동기화 문서. deleted는 삭제된 플레이리스트 ID → 삭제 시각(되살아남 방지용) */
export interface SyncDoc {
  playlists: Playlist[];
  deleted: Record<string, number>;
}

/** 플레이리스트 단위로 더 최근에 수정된 쪽을 채택해 두 문서를 합친다 */
export function mergeDocs(base: SyncDoc, incoming: SyncDoc): SyncDoc {
  const deleted: Record<string, number> = { ...base.deleted };
  for (const [id, t] of Object.entries(incoming.deleted ?? {})) deleted[id] = Math.max(deleted[id] ?? 0, t);

  const byId = new Map<string, Playlist>();
  const order: string[] = [];
  for (const p of [...base.playlists, ...incoming.playlists]) {
    const cur = byId.get(p.id);
    if (!cur) order.push(p.id);
    if (!cur || p.updatedAt > cur.updatedAt) byId.set(p.id, p);
  }
  const playlists = order
    .map((id) => byId.get(id)!)
    .filter((p) => !(deleted[p.id] && deleted[p.id] >= p.updatedAt));
  return { playlists, deleted };
}

export const SYNC_CODE_RE = /^[23456789A-HJKMNP-Z]{4}-[23456789A-HJKMNP-Z]{4}-[23456789A-HJKMNP-Z]{4}$/;

export function normalizeCode(raw: string): string {
  const c = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return c.length === 12 ? `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}` : raw.toUpperCase().trim();
}
