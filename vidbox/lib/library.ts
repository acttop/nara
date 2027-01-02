// 즐겨찾기(다시 볼 영상)·최근 본 영상 데이터와 순수 함수. 저장은 화면 쪽에서 localStorage에 한다.

import { defaultTitle, parseVideoUrl, type Provider } from "./video.ts";
import { classifyFolder, planAutoOrganize, type OrganizePlan } from "./classify.ts";
import type { UnavailableMark } from "./availability.ts";

export type { UnavailableMark };

export { planAutoOrganize, type OrganizePlan };

export type Favorite = {
  key: string;
  provider: Provider;
  url: string;
  title: string;
  thumb?: string;
  /** 폴더 이름. "" = 폴더 없음 */
  folder: string;
  note: string;
  /** 다시 볼 때 시작할 위치(초) */
  start: number;
  addedAt: number;
  lastPlayedAt: number;
  playCount: number;
  /** 세로(9:16) 화면으로 볼지. 없으면 주소로 판단 (릴스·쇼츠는 세로) */
  vertical?: boolean;
  /** 이용 불가(삭제·비공개·링크 죽음)로 확인된 표시. 없으면 정상이거나 미확인 */
  unavail?: UnavailableMark;
};

export type HistoryItem = {
  key: string;
  provider: Provider;
  url: string;
  title: string;
  thumb?: string;
  at: number;
};

export type Library = {
  version: 1;
  favorites: Favorite[];
  folders: string[];
  history: HistoryItem[];
  /** 잠근 폴더 이름. 로그인 비밀번호를 넣어야 안의 영상이 보임 (기기 안 화면 잠금이지 암호화는 아님) */
  locked?: string[];
};

export const HISTORY_MAX = 50;
export const STORAGE_KEY = "vidbox:v1";

export function emptyLibrary(): Library {
  return { version: 1, favorites: [], folders: [], history: [] };
}

export type SortKey = "added" | "played" | "title";

/** 즐겨찾기 추가. 이미 있으면 제목·썸네일만 보강하고 그대로 둔다. */
export function addFavorite(
  lib: Library,
  item: Omit<Favorite, "addedAt" | "lastPlayedAt" | "playCount" | "note" | "folder"> &
    Partial<Pick<Favorite, "note" | "folder">>,
  now = Date.now(),
): Library {
  const exist = lib.favorites.find((f) => f.key === item.key);
  if (exist) {
    const title = isBetterTitle(item.title, exist.title, exist.url) ? item.title : exist.title;
    const note = exist.note || item.note || "";
    const folder =
      exist.folder ||
      (item.folder ?? "").trim() ||
      classifyFolder({ title, note, provider: exist.provider, url: exist.url }, lib.folders, lib.locked ?? []) ||
      "";
    return updateFavorite(lib, item.key, { title, note, folder, thumb: exist.thumb ?? item.thumb });
  }
  // 폴더를 직접 고르지 않았으면 제목·메모로 자동 분류 (못 고르면 폴더 없음)
  const folder =
    (item.folder ?? "").trim() ||
    classifyFolder({ title: item.title, note: item.note, provider: item.provider, url: item.url }, lib.folders, lib.locked ?? []) ||
    "";
  const fav: Favorite = {
    ...item,
    folder,
    note: item.note ?? "",
    addedAt: now,
    lastPlayedAt: 0,
    playCount: 0,
  };
  return {
    ...lib,
    favorites: [fav, ...lib.favorites],
    folders: folder && !lib.folders.includes(folder) ? [...lib.folders, folder] : lib.folders,
  };
}

/** 제목을 못 받아 임시로 붙인 이름 (예: "Facebook 릴스") — 진짜 제목이 오면 바꿈 */
export function isPlaceholderTitle(t: string) {
  return /^(Facebook 릴스|Facebook 영상 \S+|Instagram 릴스 \S+|TikTok 영상 \S+|Threads 게시물( \S+)?)$/.test(t);
}

/**
 * 제목이 빈약해 실제 제목으로 교체해도 되는 상태인지.
 * 판별: 주소 그대로, "Facebook 릴스" 같은 일반 제목, 주소에서 자동 생성한 기본 제목
 * (예: "yozm.wishket.com · 4132"), 도메인·숫자 형태. 사용자가 직접 고친 제목은
 * 이 형태들과 달라서 건드리지 않는다(기본 제목과 똑같이 고친 경우는 구분 불가).
 */
export function isWeakTitle(title: string, url: string): boolean {
  const t = (title ?? "").trim();
  if (!t || t === url || isPlaceholderTitle(t)) return true;
  const v = parseVideoUrl(url);
  if (v && t === defaultTitle(v)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+\s*·\s*\S+$/i.test(t) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(t);
}

function isBetterTitle(next: string, prev: string, url: string) {
  return !!next && next !== url && !isPlaceholderTitle(next) && !isWeakTitle(next, url) && isWeakTitle(prev, url);
}

export function removeFavorite(lib: Library, key: string): Library {
  return { ...lib, favorites: lib.favorites.filter((f) => f.key !== key) };
}

/** 선택한 영상들을 한 번에 삭제 */
export function removeFavorites(lib: Library, keys: Iterable<string>): Library {
  const set = new Set(keys);
  if (!set.size) return lib;
  return { ...lib, favorites: lib.favorites.filter((f) => !set.has(f.key)) };
}

/** 이용 불가 표시를 붙이거나(mark) 지운다(null). 잠긴 폴더 항목은 건드리지 않는다. */
export function markAvailability(lib: Library, marks: Map<string, UnavailableMark | null>): Library {
  if (!marks.size) return lib;
  const locked = new Set(lib.locked ?? []);
  return {
    ...lib,
    favorites: lib.favorites.map((f) => {
      if (!marks.has(f.key) || locked.has(f.folder)) return f;
      const mark = marks.get(f.key);
      if (!mark) {
        const { unavail: _drop, ...rest } = f;
        return rest;
      }
      return { ...f, unavail: mark };
    }),
  };
}

/** 선택한 영상들을 한 번에 폴더 지정("" = 폴더 없음). 없는 폴더면 새로 만든다. */
export function setFavoritesFolder(lib: Library, keys: Iterable<string>, folder: string): Library {
  const set = new Set(keys);
  const name = folder.trim().slice(0, 40);
  if (!set.size) return lib;
  return {
    ...lib,
    favorites: lib.favorites.map((f) => (set.has(f.key) ? { ...f, folder: name } : f)),
    folders: name && !lib.folders.includes(name) ? [...lib.folders, name] : lib.folders,
  };
}

/** 자동 정리 계획 적용. 계획에 없는 항목(이미 폴더 있음·잠긴 폴더·분류 불가)은 그대로 둔다. */
export function applyAutoOrganize(lib: Library, plan: OrganizePlan): Library {
  if (!plan.assignments.size) return lib;
  const folders = [...lib.folders];
  for (const folder of plan.assignments.values()) if (!folders.includes(folder)) folders.push(folder);
  return {
    ...lib,
    folders,
    favorites: lib.favorites.map((f) => {
      const folder = plan.assignments.get(f.key);
      return folder && !f.folder ? { ...f, folder } : f;
    }),
  };
}

export function updateFavorite(lib: Library, key: string, patch: Partial<Favorite>): Library {
  const folder = patch.folder?.trim();
  return {
    ...lib,
    favorites: lib.favorites.map((f) =>
      f.key === key ? { ...f, ...patch, ...(folder !== undefined ? { folder } : {}), key: f.key } : f,
    ),
    folders: folder && !lib.folders.includes(folder) ? [...lib.folders, folder] : lib.folders,
  };
}

export function addFolder(lib: Library, name: string): Library {
  const n = name.trim();
  if (!n || lib.folders.includes(n)) return lib;
  return { ...lib, folders: [...lib.folders, n] };
}

/** 폴더 삭제 — 들어 있던 영상은 지우지 않고 "폴더 없음"으로 옮긴다. */
export function removeFolder(lib: Library, name: string): Library {
  return {
    ...lib,
    folders: lib.folders.filter((f) => f !== name),
    locked: (lib.locked ?? []).filter((f) => f !== name),
    favorites: lib.favorites.map((f) => (f.folder === name ? { ...f, folder: "" } : f)),
  };
}

/** 재생할 때 호출: 최근 본 영상 맨 앞에 넣고, 즐겨찾기라면 재생 횟수·시각을 올린다. */
export function recordPlay(lib: Library, item: Omit<HistoryItem, "at">, now = Date.now()): Library {
  const prev = lib.history.find((h) => h.key === item.key);
  const title = prev && !isBetterTitle(item.title, prev.title, prev.url) ? prev.title : item.title;
  const entry: HistoryItem = { ...item, title, thumb: item.thumb ?? prev?.thumb, at: now };
  return {
    ...lib,
    history: [entry, ...lib.history.filter((h) => h.key !== item.key)].slice(0, HISTORY_MAX),
    favorites: lib.favorites.map((f) =>
      f.key === item.key ? { ...f, lastPlayedAt: now, playCount: f.playCount + 1 } : f,
    ),
  };
}

/**
 * 나중에 제목·요약을 알게 되면(oEmbed·웹 메타데이터) 기록·즐겨찾기를 채운다.
 * 사용자가 고친 제목·메모·폴더는 건드리지 않고, 폴더 없는 항목만 새 제목·메모로 분류한다.
 * 잠긴 폴더 항목은 제외한다.
 */
export function fillTitle(lib: Library, key: string, title: string, thumb?: string, desc?: string): Library {
  if (!title && !thumb && !desc) return lib;
  const locked = new Set(lib.locked ?? []);
  let folders = lib.folders;
  const favorites = lib.favorites.map((f) => {
    if (f.key !== key || locked.has(f.folder)) return f;
    const nextTitle = title && isBetterTitle(title, f.title, f.url) ? title : f.title;
    const note = f.note || (desc ?? "").slice(0, 500);
    let folder = f.folder;
    if (!folder) {
      folder = classifyFolder({ title: nextTitle, note, provider: f.provider, url: f.url }, folders, lib.locked ?? []) || "";
      if (folder && !folders.includes(folder)) folders = [...folders, folder];
    }
    // 제목을 실제로 받아 왔으면 다시 이용 가능한 것이므로 이용 불가 표시를 지운다
    const base = title ? { ...f, unavail: undefined } : f;
    return { ...base, title: nextTitle, note, folder, thumb: f.thumb ?? thumb };
  });
  return {
    ...lib,
    folders,
    history: lib.history.map((h) =>
      h.key === key ? { ...h, title: title && isBetterTitle(title, h.title, h.url) ? title : h.title, thumb: h.thumb ?? thumb } : h,
    ),
    favorites,
  };
}

/** 콘텐츠 정리 제안 하나. 없는 필드는 바꾸지 않음 */
export type CleanupProposal = { key: string; title?: string; note?: string; folder?: string; thumb?: string };

/**
 * 메타데이터 하나로 정리 제안을 만든다. 바꿀 게 없으면 null.
 * 제목은 빈약할 때만, 메모는 비어 있을 때만, 폴더는 없을 때만(분류 결과) 제안한다.
 */
export function proposeCleanup(
  lib: Library,
  fav: Favorite,
  meta: { title?: string | null; desc?: string | null; thumb?: string | null },
): CleanupProposal | null {
  if ((lib.locked ?? []).includes(fav.folder) || fav.unavail) return null;
  const title = meta.title && isBetterTitle(meta.title, fav.title, fav.url) ? meta.title : undefined;
  const note = !fav.note && meta.desc ? meta.desc.slice(0, 500) : undefined;
  const thumb = !fav.thumb && meta.thumb ? meta.thumb : undefined;
  let folder: string | undefined;
  if (!fav.folder) {
    folder =
      classifyFolder(
        { title: title ?? fav.title, note: note ?? fav.note, provider: fav.provider, url: fav.url },
        lib.folders,
        lib.locked ?? [],
      ) ?? undefined;
  }
  if (!title && !note && !thumb && !folder) return null;
  return { key: fav.key, title, note, folder, thumb };
}

/** 콘텐츠 정리 제안 적용. 적용 시점에도 사용자가 고친 값(제목·메모·폴더)은 다시 검사해 덮어쓰지 않는다. */
export function applyCleanup(lib: Library, proposals: CleanupProposal[]): Library {
  if (!proposals.length) return lib;
  const byKey = new Map(proposals.map((p) => [p.key, p]));
  const locked = new Set(lib.locked ?? []);
  const folders = [...lib.folders];
  const favorites = lib.favorites.map((f) => {
    const p = byKey.get(f.key);
    if (!p || locked.has(f.folder)) return f;
    const title = p.title && isBetterTitle(p.title, f.title, f.url) ? p.title : f.title;
    const note = f.note || p.note || "";
    let folder = f.folder;
    if (!folder && p.folder && !locked.has(p.folder)) {
      folder = p.folder;
      if (!folders.includes(folder)) folders.push(folder);
    }
    return { ...f, title, note, folder, thumb: f.thumb ?? p.thumb };
  });
  return { ...lib, folders, favorites };
}

export function clearHistory(lib: Library): Library {
  return { ...lib, history: [] };
}

/** 폴더("" = 전체, "\u0000none" = 폴더 없음)·검색어·정렬로 즐겨찾기 목록을 만든다. */
export const NO_FOLDER = "\u0000none";

export function filterFavorites(
  favs: Favorite[],
  opts: { folder?: string; query?: string; sort?: SortKey },
): Favorite[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  let list = favs;
  if (opts.folder === NO_FOLDER) list = list.filter((f) => !f.folder);
  else if (opts.folder) list = list.filter((f) => f.folder === opts.folder);
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((f) => {
      const hay = `${f.title} ${f.note} ${f.folder} ${f.url}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  const sorted = [...list];
  switch (opts.sort ?? "added") {
    case "added":
      sorted.sort((a, b) => b.addedAt - a.addedAt);
      break;
    case "played":
      sorted.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt || b.addedAt - a.addedAt);
      break;
    case "title":
      sorted.sort((a, b) => a.title.localeCompare(b.title, "ko"));
      break;
  }
  return sorted;
}

/** 예전에 "web"으로 저장됐지만 지금은 알아보는 주소(예: Threads 공유 링크)면 키·제공자를 바로잡음 */
function reclassify(key: string, provider: Provider, url: string): { key: string; provider: Provider; url: string } {
  if (provider !== "web") return { key, provider, url };
  const v = parseVideoUrl(url);
  return v && v.provider !== "web" ? { key: v.key, provider: v.provider, url: v.url } : { key, provider, url };
}

/** 백업 파일·localStorage에서 읽은 값을 검사해 안전한 Library로 만든다. */
export function normalizeLibrary(data: unknown): Library {
  const lib = emptyLibrary();
  if (!data || typeof data !== "object") return lib;
  const d = data as Record<string, unknown>;
  const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const okUrl = (v: unknown) => typeof v === "string" && /^https?:\/\//i.test(v);
  if (Array.isArray(d.favorites)) {
    const seen = new Set<string>();
    for (const x of d.favorites as Record<string, unknown>[]) {
      if (!x || typeof x !== "object" || !str(x.key) || !okUrl(x.url)) continue;
      const rc = reclassify(str(x.key), (str(x.provider) || "web") as Provider, str(x.url));
      if (seen.has(rc.key)) continue;
      seen.add(rc.key);
      lib.favorites.push({
        key: rc.key,
        provider: rc.provider,
        url: rc.url,
        title: str(x.title, 300) || str(x.url),
        thumb: okUrl(x.thumb) ? str(x.thumb) : undefined,
        folder: str(x.folder, 40).trim(),
        note: str(x.note, 1000),
        start: Math.max(0, Math.floor(num(x.start))),
        addedAt: num(x.addedAt),
        lastPlayedAt: num(x.lastPlayedAt),
        playCount: Math.max(0, Math.floor(num(x.playCount))),
        ...(typeof x.vertical === "boolean" ? { vertical: x.vertical } : {}),
        ...(x.unavail && typeof x.unavail === "object" && str((x.unavail as Record<string, unknown>).reason, 200)
          ? {
              unavail: {
                reason: str((x.unavail as Record<string, unknown>).reason, 200),
                checkedAt: num((x.unavail as Record<string, unknown>).checkedAt),
              },
            }
          : {}),
      });
    }
  }
  if (Array.isArray(d.folders)) {
    for (const f of d.folders) {
      const n = str(f, 40).trim();
      if (n && !lib.folders.includes(n)) lib.folders.push(n);
    }
  }
  for (const f of lib.favorites) if (f.folder && !lib.folders.includes(f.folder)) lib.folders.push(f.folder);
  if (Array.isArray(d.locked)) {
    const locked = (d.locked as unknown[]).map((x) => str(x, 40).trim()).filter((n) => n && lib.folders.includes(n));
    if (locked.length) lib.locked = [...new Set(locked)];
  }
  if (Array.isArray(d.history)) {
    for (const x of (d.history as Record<string, unknown>[]).slice(0, HISTORY_MAX)) {
      if (!x || typeof x !== "object" || !str(x.key) || !okUrl(x.url)) continue;
      const rc = reclassify(str(x.key), (str(x.provider) || "web") as Provider, str(x.url));
      lib.history.push({
        key: rc.key,
        provider: rc.provider,
        url: rc.url,
        title: str(x.title, 300) || str(x.url),
        thumb: okUrl(x.thumb) ? str(x.thumb) : undefined,
        at: num(x.at),
      });
    }
  }
  return lib;
}

/** 백업 가져오기: 기존 목록에 합친다(같은 영상은 기존 것을 유지). */
export function mergeLibrary(base: Library, incoming: Library): Library {
  const have = new Set(base.favorites.map((f) => f.key));
  const favorites = [...base.favorites, ...incoming.favorites.filter((f) => !have.has(f.key))];
  const folders = [...base.folders];
  for (const f of incoming.folders) if (!folders.includes(f)) folders.push(f);
  const hk = new Set(base.history.map((h) => h.key));
  const history = [...base.history, ...incoming.history.filter((h) => !hk.has(h.key))]
    .sort((a, b) => b.at - a.at)
    .slice(0, HISTORY_MAX);
  const locked = [...new Set([...(base.locked ?? []), ...(incoming.locked ?? [])])];
  return { version: 1, favorites, folders, history, ...(locked.length ? { locked } : {}) };
}

/** 폴더 잠금 켜기/끄기 */
export function setFolderLock(lib: Library, name: string, on: boolean): Library {
  const cur = lib.locked ?? [];
  if (on && !lib.folders.includes(name)) return lib;
  const locked = on ? (cur.includes(name) ? cur : [...cur, name]) : cur.filter((f) => f !== name);
  return { ...lib, locked };
}

/**
 * 화면에 보여 줄 목록. 잠긴 폴더의 영상은 즐겨찾기·최근 본 영상 모두에서 빠진다.
 * open: 비밀번호로 지금 열어 둔 잠긴 폴더 하나(그 폴더를 보는 동안만). 없으면 null.
 * 예: 폴더 '비밀'을 잠그면 그 안의 영상 3개는 '전체'·검색·최근 본 영상에 안 나옴.
 */
export function visibleLibrary(lib: Library, open: string | null): { favorites: Favorite[]; history: HistoryItem[]; hiddenCount: number } {
  const locked = new Set((lib.locked ?? []).filter((f) => f !== open));
  if (!locked.size) return { favorites: lib.favorites, history: lib.history, hiddenCount: 0 };
  const hidden = new Set(lib.favorites.filter((f) => locked.has(f.folder)).map((f) => f.key));
  return {
    favorites: lib.favorites.filter((f) => !hidden.has(f.key)),
    history: lib.history.filter((h) => !hidden.has(h.key)),
    hiddenCount: hidden.size,
  };
}

/** 여러 영상을 메시지 한 통으로 공유할 글. 예:
 *  🎬 다시 볼 영상 · 📁 요리 (2개)
 *
 *  1. 김치찌개 끓이는 법 (1:30부터)
 *  https://youtu.be/…?t=90
 *  💬 7분부터 양념 비율 */
export function shareListText(
  favs: Favorite[],
  opts: { folder?: string; toUrl: (f: Favorite) => string; fmtTime: (s: number) => string },
): string {
  const head = `🎬 다시 볼 영상${opts.folder ? ` · 📁 ${opts.folder}` : ""} (${favs.length}개)`;
  const lines = favs.map((f, i) => {
    const parts = [`${i + 1}. ${f.title}${f.start > 0 ? ` (${opts.fmtTime(f.start)}부터)` : ""}`, opts.toUrl(f)];
    if (f.note) parts.push(`💬 ${f.note}`);
    return parts.join("\n");
  });
  return [head, ...lines].join("\n\n");
}
