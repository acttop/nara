// 기기 간 동기화: 서버·클라이언트 공용 병합 로직 (순수 함수)
import type { Channel, Video } from "./youtube";

export type Favorite = Channel & { group: string; addedAt: number; /** 이름·그룹을 마지막으로 바꾼 시각 (기기별 덮어쓰기 방지) */ updatedAt?: number };
export type Prog = { t: number; d: number; at: number };
export type LaterItem = Video & { addedAt: number };
export type MusicList = { name: string; tracks: Video[] };
/** 내 플레이리스트를 Apple Music 내 플레이리스트로 저장해 달라는 요청 (Muse가 처리) */
export type AppleSaveRequest = {
  id: string;
  name: string;
  tracks: { title: string; channelTitle?: string }[];
  status: "pending" | "done" | "failed";
  requestedAt: number;
  doneAt?: number;
  appleUrl?: string;
  excluded?: string[];
  note?: string;
};

export type SyncState = {
  favorites: Favorite[];
  groups: string[];
  hideShorts: boolean;
  /** 즐겨찾기·그룹·설정을 마지막으로 바꾼 시각 */
  favAt: number;
  /** 삭제한 채널 id → 삭제 시각 (다른 기기에서 되살아나지 않게) */
  tombs: Record<string, number>;
  history: Video[];
  histAt: number;
  progress: Record<string, Prog>;
  /** 나중에 볼 영상 (삭제 기록은 tombs 공유: 채널 id는 UC… 24자, 영상 id는 11자라 겹치지 않음) */
  later: LaterItem[];
  laterAt: number;
  /** 음악 플레이리스트 */
  musicLists: MusicList[];
  musicAt: number;
  appleSaveRequests: AppleSaveRequest[];
  appleSaveAt: number;
};

export const DEFAULT_GROUP = "기본";
export const HISTORY_MAX = 50;
export const PROGRESS_MAX = 300;
export const LATER_MAX = 200;
const TOMB_TTL = 90 * 86400_000;

export const EMPTY_SYNC: SyncState = {
  favorites: [],
  groups: [DEFAULT_GROUP],
  hideShorts: false,
  favAt: 0,
  tombs: {},
  history: [],
  histAt: 0,
  progress: {},
  later: [],
  laterAt: 0,
  musicLists: [],
  musicAt: 0,
  appleSaveRequests: [],
  appleSaveAt: 0,
};

const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** 외부 입력을 안전한 형태로 정리 (크기 제한 포함) */
export function sanitize(input: unknown): SyncState {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const favorites = (Array.isArray(o.favorites) ? o.favorites : [])
    .filter((f): f is Favorite => !!f && isStr(f.id) && isStr(f.title))
    .slice(0, 2000)
    .map((f) => ({
      id: f.id,
      title: f.title,
      ...(isStr(f.thumbnail) ? { thumbnail: f.thumbnail } : {}),
      ...(isStr(f.handle) ? { handle: f.handle } : {}),
      group: isStr(f.group) && f.group ? f.group : DEFAULT_GROUP,
      addedAt: isNum(f.addedAt) ? f.addedAt : 0,
      ...(isNum(f.updatedAt) ? { updatedAt: f.updatedAt } : {}),
    }));
  const groups = (Array.isArray(o.groups) ? o.groups : []).filter(isStr).slice(0, 200);
  const tombs: Record<string, number> = {};
  if (o.tombs && typeof o.tombs === "object")
    for (const [k, v] of Object.entries(o.tombs as Record<string, unknown>)) if (isNum(v)) tombs[k] = v;
  const history = (Array.isArray(o.history) ? o.history : [])
    .filter((v): v is Video => !!v && isStr(v.id) && isStr(v.title))
    .slice(0, HISTORY_MAX);
  const progress: Record<string, Prog> = {};
  if (o.progress && typeof o.progress === "object")
    for (const [k, v] of Object.entries(o.progress as Record<string, Prog>).slice(0, PROGRESS_MAX * 2))
      if (v && isNum(v.t) && isNum(v.d) && isNum(v.at)) progress[k] = { t: v.t, d: v.d, at: v.at };
  const later = (Array.isArray(o.later) ? o.later : [])
    .filter((v): v is LaterItem => !!v && isStr(v.id) && isStr(v.title))
    .slice(0, LATER_MAX)
    .map((v) => ({ ...v, addedAt: isNum(v.addedAt) ? v.addedAt : 0 }));
  const musicLists = (Array.isArray(o.musicLists) ? o.musicLists : [])
    .filter((l): l is MusicList => !!l && isStr(l.name) && Array.isArray(l.tracks))
    .slice(0, 100)
    .map((l) => ({
      name: l.name,
      tracks: l.tracks.filter((v) => !!v && isStr(v.id) && isStr(v.title)).slice(0, 500),
    }));
  const appleSaveRequests = (Array.isArray(o.appleSaveRequests) ? o.appleSaveRequests : [])
    .filter((r): r is AppleSaveRequest => !!r && isStr(r.id) && isStr(r.name) && Array.isArray(r.tracks))
    .slice(0, 50)
    .map((r) => ({
      id: r.id, name: r.name,
      tracks: r.tracks.filter((t) => !!t && isStr(t.title)).slice(0, 100)
        .map((t) => ({ title: t.title, ...(isStr(t.channelTitle) ? { channelTitle: t.channelTitle } : {}) })),
      status: r.status === "done" || r.status === "failed" ? r.status : "pending" as const,
      requestedAt: isNum(r.requestedAt) ? r.requestedAt : 0,
      ...(isNum(r.doneAt) ? { doneAt: r.doneAt } : {}),
      ...(isStr(r.appleUrl) ? { appleUrl: r.appleUrl } : {}),
      ...(Array.isArray(r.excluded) ? { excluded: r.excluded.filter(isStr).slice(0, 100) } : {}),
      ...(isStr(r.note) ? { note: r.note } : {}),
    }));
  return {
    favorites,
    groups: groups.length ? groups : [DEFAULT_GROUP],
    hideShorts: o.hideShorts === true,
    favAt: isNum(o.favAt) ? o.favAt : 0,
    tombs,
    history,
    histAt: isNum(o.histAt) ? o.histAt : 0,
    progress,
    later,
    laterAt: isNum(o.laterAt) ? o.laterAt : 0,
    musicLists,
    musicAt: isNum(o.musicAt) ? o.musicAt : 0,
    appleSaveRequests,
    appleSaveAt: isNum(o.appleSaveAt) ? o.appleSaveAt : 0,
  };
}

/** 최근에 바꾼 쪽 순서를 기준으로 합치고, 삭제 기록이 추가 시각보다 나중인 항목은 제거 */
function mergeItems<T extends { id: string; addedAt: number }>(
  a: T[], aAt: number, b: T[], bAt: number, tombs: Record<string, number>,
): T[] {
  const [base, other] = bAt > aAt ? [b, a] : [a, b];
  const ids = new Set(base.map((x) => x.id));
  return [...base, ...other.filter((x) => !ids.has(x.id))].filter((x) => !(tombs[x.id] && tombs[x.id] >= x.addedAt));
}

/**
 * 즐겨찾기 병합: 순서는 최근에 바꾼 쪽 기준, 같은 채널의 이름·그룹은
 * updatedAt이 더 나중인 쪽이 이긴다. 오래된 기기가 나중에 동기화해도
 * 다른 기기에서 바꾼 이름이 옛 이름으로 되돌아가지 않게 하기 위함.
 */
function mergeFavorites(a: Favorite[], aAt: number, b: Favorite[], bAt: number, tombs: Record<string, number>): Favorite[] {
  const [base, other] = bAt > aAt ? [b, a] : [a, b];
  const otherById = new Map(other.map((x) => [x.id, x]));
  const ids = new Set(base.map((x) => x.id));
  const pick = (x: Favorite, y?: Favorite): Favorite => {
    if (!y) return x;
    const winner = (y.updatedAt ?? 0) > (x.updatedAt ?? 0) ? y : x;
    const loser = winner === x ? y : x;
    return { ...winner, thumbnail: winner.thumbnail ?? loser.thumbnail, handle: winner.handle ?? loser.handle };
  };
  return [...base.map((x) => pick(x, otherById.get(x.id))), ...other.filter((x) => !ids.has(x.id))]
    .filter((x) => !(tombs[x.id] && tombs[x.id] >= Math.max(x.addedAt, x.updatedAt ?? 0)));
}

/**
 * 두 상태 병합. 같은 입력이면 a를 그대로 돌려준다(불필요한 저장 방지).
 * - 즐겨찾기: 더 최근에 바꾼 쪽의 목록·순서·그룹을 기준으로, 상대에만 있는 채널을 뒤에 추가.
 *   삭제 기록(tombs)이 추가 시각보다 나중이면 제거.
 * - 시청 기록: 더 최근 쪽을 앞에 두고 합침(최대 50개).
 * - 이어보기 위치: 영상별로 더 최근에 저장된 값.
 */
export function mergeState(a: SyncState, b: SyncState, now = Date.now()): SyncState {
  const tombs: Record<string, number> = {};
  for (const [k, v] of [...Object.entries(a.tombs), ...Object.entries(b.tombs)])
    if (now - v < TOMB_TTL && (!tombs[k] || v > tombs[k])) tombs[k] = v;

  const base = b.favAt > a.favAt ? b : a;
  const favorites = mergeFavorites(a.favorites, a.favAt, b.favorites, b.favAt, tombs);
  const later = mergeItems(a.later, a.laterAt, b.later, b.laterAt, tombs).slice(0, LATER_MAX);
  const groups = Array.from(new Set([...base.groups, ...favorites.map((f) => f.group)]));

  const [hNew, hOld] = b.histAt > a.histAt ? [b, a] : [a, b];
  const seen = new Set<string>();
  const history = [...hNew.history, ...hOld.history]
    .filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)))
    .slice(0, HISTORY_MAX);

  const progress: Record<string, Prog> = { ...a.progress };
  for (const [k, v] of Object.entries(b.progress)) if (!progress[k] || v.at > progress[k].at) progress[k] = v;
  const keys = Object.keys(progress);
  if (keys.length > PROGRESS_MAX)
    keys
      .sort((x, y) => progress[x].at - progress[y].at)
      .slice(0, keys.length - PROGRESS_MAX)
      .forEach((k) => delete progress[k]);

  const music = b.musicAt > a.musicAt ? b : a;
  const appleSave = b.appleSaveAt > a.appleSaveAt ? b : a;

  return {
    favorites,
    groups: groups.length ? groups : [DEFAULT_GROUP],
    hideShorts: base.hideShorts,
    favAt: Math.max(a.favAt, b.favAt),
    tombs,
    history,
    histAt: Math.max(a.histAt, b.histAt),
    progress,
    later,
    laterAt: Math.max(a.laterAt, b.laterAt),
    musicLists: music.musicLists,
    musicAt: Math.max(a.musicAt, b.musicAt),
    appleSaveRequests: appleSave.appleSaveRequests,
    appleSaveAt: Math.max(a.appleSaveAt, b.appleSaveAt),
  };
}
