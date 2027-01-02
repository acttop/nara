"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { embedUrl, parseTakeoutCsv, parseVideoId, type Channel, type Video } from "@/lib/youtube";
import { DEFAULT_GROUP, LATER_MAX, mergeState, type Favorite, type LaterItem, type AppleSaveRequest, type MusicList, type Prog, type SyncState } from "@/lib/sync";

// ───────────────────────── 저장소 (localStorage) ─────────────────────────

type Store = {
  favorites: Favorite[];
  groups: string[];
  history: Video[];
  hideShorts: boolean;
  favAt: number;
  histAt: number;
  tombs: Record<string, number>;
  later: LaterItem[];
  laterAt: number;
	musicLists: MusicList[];
	musicAt: number;
	appleSaveRequests: AppleSaveRequest[];
	appleSaveAt: number;
};

const KEY = "mytube:v1";
// 화면에 보이는 버전 표시 — 폰이 구버전(캐시)인지 한눈에 확인용. 배포마다 올림
export const APP_VERSION = "2027.01.02-1";
const EMPTY: Store = {
  favorites: [], groups: [DEFAULT_GROUP], history: [], hideShorts: false, favAt: 0, histAt: 0, tombs: {}, later: [], laterAt: 0, musicLists: [], musicAt: 0, appleSaveRequests: [], appleSaveAt: 0,
};

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const s = JSON.parse(raw);
    return { ...EMPTY, ...s, groups: s.groups?.length ? s.groups : [DEFAULT_GROUP] };
  } catch {
    return EMPTY;
  }
}

type SetStore = React.Dispatch<React.SetStateAction<Store>>;

function useStore() {
  const [store, setRaw] = useState<Store>(EMPTY);
  const [ready, setReady] = useState(false);
  // 이 기기에서 바꾼 내용은 변경 시각을 남겨 두고(동기화 병합 기준), 삭제한 채널은 삭제 기록을 남김
  const setStore: SetStore = useCallback((action) => {
    setRaw((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      if (next === prev) return prev;
      const now = Date.now();
      const out = { ...next };
      if (next.favorites !== prev.favorites || next.groups !== prev.groups || next.hideShorts !== prev.hideShorts) {
        out.favAt = now;
        const keep = new Set(next.favorites.map((f) => f.id));
        const removed = prev.favorites.filter((f) => !keep.has(f.id));
        if (removed.length) out.tombs = { ...prev.tombs, ...Object.fromEntries(removed.map((f) => [f.id, now])) };
      }
      if (next.history !== prev.history) out.histAt = now;
			if (next.musicLists !== prev.musicLists) out.musicAt = now;
			if (next.appleSaveRequests !== prev.appleSaveRequests) out.appleSaveAt = now;
      if (next.later !== prev.later) {
        out.laterAt = now;
        const keep = new Set(next.later.map((v) => v.id));
        const removed = prev.later.filter((v) => !keep.has(v.id));
        if (removed.length) out.tombs = { ...(out.tombs ?? prev.tombs), ...Object.fromEntries(removed.map((v) => [v.id, now])) };
      }
      return out;
    });
  }, []);
  useEffect(() => {
    // 불러오기는 변경이 아니다: setStore를 쓰면 favAt 등이 '지금'으로 올라
    // 오래된 기기가 최신인 것처럼 동기화돼 다른 기기의 변경을 덮는다.
    setRaw(load());
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
    } catch {
      /* 저장 실패 무시 */
    }
  }, [store, ready]);
  return { store, setStore, setRaw, ready };
}

// ───────────────────────── 공용 ─────────────────────────

function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!t) return "";
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(m, 1)}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}일 전`;
  if (d < 365) return `${Math.floor(d / 30)}개월 전`;
  return `${Math.floor(d / 365)}년 전`;
}

function fmtViews(n?: number) {
  if (n == null) return "";
  if (n >= 1e8) return `조회수 ${(n / 1e8).toFixed(1)}억회`;
  if (n >= 1e4) return `조회수 ${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}만회`;
  return `조회수 ${n.toLocaleString()}회`;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `요청 실패 (${res.status})`);
  return data as T;
}

// ───────────────────────── 이어보기 (영상별 시청 위치) ─────────────────────────

const PROG_KEY = "mytube:progress";
let progCache: Record<string, Prog> | null = null;

function allProgress(): Record<string, Prog> {
  if (progCache) return progCache;
  try {
    progCache = JSON.parse(localStorage.getItem(PROG_KEY) || "{}");
  } catch {
    progCache = {};
  }
  return progCache!;
}

function getProgress(id: string): Prog | undefined {
  if (typeof window === "undefined") return undefined;
  return allProgress()[id];
}

let progressListener: (() => void) | null = null;

function replaceProgress(all: Record<string, Prog>) {
  progCache = all;
  try {
    localStorage.setItem(PROG_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

/** notify=false: 재생 중 주기 저장(서버 동기화는 일시정지·닫기·전환 때만 → 저장 횟수 절약) */
function saveProgress(id: string, t: number, d: number, notify = true) {
  if (!id || !(d > 0) || !(t >= 0)) return;
  const all = { ...allProgress(), [id]: { t: Math.min(t, d), d, at: Date.now() } };
  const ids = Object.keys(all);
  if (ids.length > 300) ids.sort((a, b) => all[a].at - all[b].at).slice(0, ids.length - 300).forEach((k) => delete all[k]);
  replaceProgress(all);
  if (notify) progressListener?.();
}

/** 링크(?v=&t=)로 열 때 지정된 시작 위치 — 한 번 쓰고 지움 */
let linkStart: { id: string; t: number } | null = null;

/** 이어볼 위치(초). 처음 10초 이내이거나 끝 15초 이내(다 본 영상)는 처음부터 */
function resumeAt(id: string): number {
  if (linkStart?.id === id && linkStart.t > 0) return linkStart.t;
  const p = getProgress(id);
  return p && p.t > 10 && p.t < p.d - 15 ? Math.floor(p.t) : 0;
}

function fmtTime(sec: number): string {
  const s = Math.floor(sec % 60), m = Math.floor((sec / 60) % 60), h = Math.floor(sec / 3600);
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? h + ":" : ""}${mm}:${String(s).padStart(2, "0")}`;
}

function ProgressBar({ id }: { id: string }) {
  const p = getProgress(id);
  if (!p || !p.d || p.t < 5) return null;
  return (
    <span className="prog">
      <span style={{ width: `${Math.min(100, (p.t / p.d) * 100)}%` }} />
    </span>
  );
}

/** 24시간 이내 올라온 영상 */
function isNew(v: Video): boolean {
  const t = Date.parse(v.publishedAt);
  return Number.isFinite(t) && Date.now() - t < 24 * 3600 * 1000;
}

/** 거의 다 본 영상 (90% 이상 또는 끝 15초 이내) */
function isWatched(id: string): boolean {
  const p = getProgress(id);
  return !!p && p.d > 0 && p.t > 10 && (p.t / p.d >= 0.9 || p.t >= p.d - 15);
}

function NewBadge({ v }: { v: Video }) {
  return isNew(v) && !isWatched(v.id) ? <span className="badge new">NEW</span> : null;
}

type Tab = "feed" | "search" | "manage"	|	"music";

// ───────────────────────── 마지막 재생 복원 (이 기기 전용) ─────────────────────────
// 동기화 Store(mytube:v1)와 분리된 키라 채널 이름·추가, v6 병합(favAt/updatedAt/CAS)에 영향 없음.
// 앱을 완전히 닫았다 열면 재생 중이던 영상을 같은 자리(이어보기 위치)에서 되살리기 위함.
// 소리 있는 자동재생은 iOS가 사용자 제스처 없이 막으므로, 복원된 플레이어는
// '▶ 눌러서 이어서 재생' 버튼을 띄우고 탭 한 번(제스처)으로 바로 재생한다.
const LAST_PLAYER_KEY = "mytube:lastPlayer";
type LastPlayer = { list: Video[]; index: number; music?: boolean; minimized: boolean; at: number };
function saveLastPlayer(lp: Omit<LastPlayer, "at"> | null) {
  try {
    if (!lp) { localStorage.removeItem(LAST_PLAYER_KEY); return; }
    // 목록이 길면 현재 영상 주변만 저장 (localStorage 용량 보호)
    const from = Math.max(0, lp.index - 5);
    const list = lp.list.slice(from, lp.index + 46);
    localStorage.setItem(LAST_PLAYER_KEY, JSON.stringify({ ...lp, list, index: lp.index - from, at: Date.now() }));
  } catch { /* ignore */ }
}
function loadLastPlayer(): LastPlayer | null {
  try {
    const lp = JSON.parse(localStorage.getItem(LAST_PLAYER_KEY) || "null") as LastPlayer | null;
    if (!lp?.list?.length || !lp.list[lp.index]?.id) return null;
    if (Date.now() - lp.at > 7 * 24 * 3600 * 1000) return null; // 일주일 지난 복원은 하지 않음
    return lp;
  } catch { return null; }
}

// ───────────────────────── 메인 ─────────────────────────

// ───────────────────────── 기기 간 동기화 ─────────────────────────

type SyncStatus = { state: "off" | "idle" | "syncing" | "ok" | "error"; at?: number; message?: string };

function toSync(s: Store): SyncState {
  return {
    favorites: s.favorites,
    groups: s.groups,
    hideShorts: s.hideShorts,
    favAt: s.favAt,
    tombs: s.tombs,
    history: s.history,
    histAt: s.histAt,
    progress: allProgress(),
    later: s.later,
    laterAt: s.laterAt,
		musicLists: s.musicLists,
		musicAt: s.musicAt,
		appleSaveRequests: s.appleSaveRequests,
		appleSaveAt: s.appleSaveAt,
  };
}

function useSync(store: Store, setRaw: SetStore, ready: boolean) {
  const [status, setStatus] = useState<SyncStatus>({ state: "idle" });
  const storeRef = useRef(store);
  storeRef.current = store;
  const busy = useRef(false);
  const again = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef("");

  const syncNow = useCallback(async (opts: { keepalive?: boolean } = {}) => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    let failed = false;
    setStatus((s) => (s.state === "off" ? s : { ...s, state: "syncing" }));
    try {
      const local = toSync(storeRef.current);
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(local),
        keepalive: opts.keepalive,
      });
      const data = await res.json().catch(() => ({}));
      if (data.disabled) {
        setStatus({ state: "off", message: data.error });
        return;
      }
      if (!res.ok || !data.state) throw new Error(data.error ?? `동기화 실패 (${res.status})`);
      const remote = data.state as SyncState;
      // 요청하는 동안 바뀐 내용도 잃지 않도록 현재 값과 한 번 더 병합해서 반영
      const merged = mergeState(toSync(storeRef.current), remote);
      // 병합으로 이 기기 채널이 줄거나 이름이 바뀌면 직전 목록을 백업해 둔다 (복구용)
      try {
        const cur = storeRef.current.favorites;
        const byId = new Map(merged.favorites.map((f) => [f.id, f]));
        if (cur.some((f) => !byId.has(f.id) || byId.get(f.id)!.title !== f.title))
          localStorage.setItem("mytube:backup-favorites", JSON.stringify({ at: Date.now(), favorites: cur, groups: storeRef.current.groups }));
      } catch { /* ignore */ }
      replaceProgress(merged.progress);
      lastSent.current = JSON.stringify(merged);
      setRaw((prev) => ({
        ...prev,
        favorites: merged.favorites,
        groups: merged.groups,
        hideShorts: merged.hideShorts,
        favAt: merged.favAt,
        tombs: merged.tombs,
        history: merged.history,
        histAt: merged.histAt,
        later: merged.later,
        laterAt: merged.laterAt,
			musicLists: merged.musicLists,
			musicAt: merged.musicAt,
			appleSaveRequests: merged.appleSaveRequests,
			appleSaveAt: merged.appleSaveAt,
      }));
      setStatus({ state: "ok", at: Date.now() });
    } catch (e) {
      failed = true;
      setStatus({ state: "error", at: Date.now(), message: (e as Error).message });
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        schedule(1000);
      } else if (failed) schedule(30_000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setRaw]);

  const schedule = useCallback(
    (ms: number) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void syncNow(), ms);
    },
    [syncNow],
  );

  // 앱을 열 때, 다시 화면으로 돌아올 때 받아오기 / 화면을 벗어날 때 올리기
  useEffect(() => {
    if (!ready) return;
    void syncNow();
    const onVis = () => {
      if (document.visibilityState === "visible") void syncNow();
      else if (JSON.stringify(toSync(storeRef.current)) !== lastSent.current) void syncNow({ keepalive: true });
    };
    document.addEventListener("visibilitychange", onVis);
    progressListener = () => schedule(2000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      progressListener = null;
    };
  }, [ready, syncNow, schedule]);

  // 이 기기에서 즐겨찾기·기록을 바꾸면 3초 뒤 올리기
  useEffect(() => {
    if (!ready || status.state === "off") return;
    if (JSON.stringify(toSync(store)) === lastSent.current) return;
    schedule(3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.favAt, store.histAt, store.laterAt, store.musicAt, store.appleSaveAt, ready]);

  return { status, syncNow };
}

export default function App() {
  const { store, setStore, setRaw, ready } = useStore();
  const sync = useSync(store, setRaw, ready);
  const [tab, setTab] = useState<Tab>("feed");
  const [player, setPlayer] = useState<{ list: Video[]; index: number; music?: boolean; restored?: boolean } | null>(null);
const[minimized,setMinimized]=useState(false);
  // 영상을 누르기 전에 YouTube 플레이어 스크립트를 미리 받아 둠 → 누르자마자 바로 재생.
  // 1.5초 지연이 있으면 재실행 직후 빨리 누른 탭이 스크립트 로딩을 기다리며
  // iOS 자동재생 허용(제스처 연결)이 끊길 수 있어 즉시 받는다.
  useEffect(() => { void loadYT(); }, []);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const favIds = useMemo(() => new Set(store.favorites.map((f) => f.id)), [store.favorites]);

  const notify = useCallback((msg: string, undo?: () => void) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, undo });
    toastTimer.current = setTimeout(() => setToast(null), undo ? 5000 : 2200);
  }, []);

  const addFavorite = useCallback(
    (c: Channel, group = DEFAULT_GROUP) => {
      setStore((s) =>
        s.favorites.some((f) => f.id === c.id)
          ? s
          : {
              ...s,
              groups: s.groups.includes(group) ? s.groups : [...s.groups, group],
              tombs: Object.fromEntries(Object.entries(s.tombs).filter(([k]) => k !== c.id)),
              favorites: [...s.favorites, { ...c, group, addedAt: Date.now(), updatedAt: Date.now() }],
            },
      );
      notify(`★ ${c.title} 즐겨찾기에 추가`);
    },
    [setStore, notify],
  );

  useEffect(() => {
    if (!ready) return;
    const missing = store.favorites.filter((f) => !f.thumbnail).slice(0, 10);
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const f of missing) {
        try {
          const { channel } = await getJson<{ channel: Channel }>(`/api/channel?q=${f.id}`);
          if (cancelled) return;
          // 썸네일 보충은 변경이 아니다: favAt을 올리면 오래된 기기가 최신으로 둔갑한다
          setRaw((s) => ({
            ...s,
            favorites: s.favorites.map((x) =>
              x.id === f.id ? { ...x, thumbnail: channel.thumbnail ?? x.thumbnail, handle: x.handle ?? channel.handle } : x,
            ),
          }));
        } catch {
          /* 다음 방문 때 다시 시도 */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, store.favorites.length]);

  const removeFavorite = useCallback(
    (id: string) => setStore((s) => ({ ...s, favorites: s.favorites.filter((f) => f.id !== id) })),
    [setStore],
  );

  const toggleFavorite = useCallback(
    (c: Channel) => {
      if (!favIds.has(c.id)) return addFavorite(c);
      const prev = store.favorites.find((f) => f.id === c.id);
      removeFavorite(c.id);
      notify(
        `${c.title} 즐겨찾기 해제`,
        prev
          ? () =>
              setStore((s) =>
                s.favorites.some((f) => f.id === c.id)
                  ? s
                  : { ...s, favorites: [...s.favorites, prev], favAt: Date.now() },
              )
          : undefined,
      );
    },
    [favIds, addFavorite, removeFavorite, notify, store.favorites, setStore],
  );

  const laterIds = useMemo(() => new Set(store.later.map((v) => v.id)), [store.later]);
  const laterApi = useMemo<LaterApi>(
    () => ({
      has: (id) => laterIds.has(id),
      toggle: (v) => {
        if (laterIds.has(v.id)) {
          const idx = store.later.findIndex((x) => x.id === v.id);
          const prev = store.later[idx];
          setStore((s) => ({ ...s, later: s.later.filter((x) => x.id !== v.id) }));
          notify(
            "나중에 볼 영상에서 제거됨",
            prev
              ? () =>
                  setStore((s) =>
                    s.later.some((x) => x.id === v.id)
                      ? s
                      : { ...s, later: [...s.later.slice(0, idx), prev, ...s.later.slice(idx)] },
                  )
              : undefined,
          );
        } else {
          setStore((s) => ({ ...s, later: [...s.later, { ...v, addedAt: Date.now() }].slice(-LATER_MAX) }));
          notify("＋ 나중에 볼 영상에 추가됨");
        }
      },
    }),
    [laterIds, setStore, notify, store.later],
  );
  const onFinished = useCallback(
    (id: string) => setStore((s) => (s.later.some((v) => v.id === id) ? { ...s, later: s.later.filter((v) => v.id !== id) } : s)),
    [setStore],
  );

  const play = useCallback(
    (list: Video[], index: number, music = false) => {
      setPlayer({ list, index, music });
      setMinimized(false);
      saveLastPlayer({ list, index, music, minimized: false });
      const v = list[index];
      if (!music) setStore((s) => ({ ...s, history: [v, ...s.history.filter((h) => h.id !== v.id)].slice(0, 50) }));
    },
    [setStore],
  );

  // 링크로 열기: /?v=영상ID&t=초 (예: Safari → Brave로 넘길 때)
  const linkHandled = useRef(false);
  useEffect(() => {
    if (!ready || linkHandled.current) return;
    linkHandled.current = true;
    const q = new URLSearchParams(location.search);
    const id = parseVideoId(q.get("v") ?? "");
    if (!id) return;
    const t = Math.max(0, Math.floor(Number(q.get("t")) || 0));
    linkStart = { id, t };
    history.replaceState(null, "", location.pathname);
    const known = [...store.history, ...store.later].find((v) => v.id === id);
    play([known ?? { id, title: q.get("title") || "이어 보기", channelId: "", channelTitle: "", publishedAt: "", thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }], 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);


  // 완전히 닫았다 다시 연 경우: 마지막 재생 영상을 복원 (링크 ?v=로 연 경우는 제외).
  // 복원 플레이어는 자동재생하지 않고 탭 한 번으로 재생 (iOS 제스처 정책).
  const restoreTried = useRef(false);
  useEffect(() => {
    if (!ready || restoreTried.current) return;
    restoreTried.current = true;
    if (new URLSearchParams(location.search).get("v")) return;
    const lp = loadLastPlayer();
    if (!lp) return;
    setPlayer({ list: lp.list, index: lp.index, music: lp.music, restored: true });
    setMinimized(lp.minimized);
  }, [ready]);

  return (
    <LaterCtx.Provider value={laterApi}>
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="logo" src="/logo.svg" alt="" /> MyTube
        </div>
        <nav className="tabs">
          {(
            [
              ["feed", "피드"],
              ["search", "검색"],
			["music",	"🎵\u0020음악"],
              ["manage", `채널 관리 (${store.favorites.length})`],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
        <form method="post" action="/api/logout" className="logout">
          <button title="로그아웃">로그아웃</button>
        </form>
      </header>

      <main className={player && minimized ? "main has-mini" : "main"}>
        {!ready ? (
          <p className="muted">불러오는 중…</p>
        ) : tab === "feed" ? (
          <FeedView store={store} setStore={setStore} onPlay={play} goManage={() => setTab("manage")} />
        ) : tab === "search" ? (
          <SearchView favIds={favIds} onToggleFav={toggleFavorite} onPlay={play} />
        				)	:	tab	===	"music"	?	(
					<MusicView onPlay={(l, i) => play(l, i, true)} notify={notify} store={store} setStore={setStore} />
) : (
          <ManageView store={store} setStore={setStore} addFavorite={addFavorite} notify={notify} onPlay={play} sync={sync} />
        )}
      </main>

      {player && (
        <Player
          list={player.list}
          index={player.index}
		music={player.music}
          restored={player.restored}
          favIds={favIds}
          onToggleFav={toggleFavorite}
          onNavigate={(i) => play(player.list, i, player.music)}
          onClose={() => { setPlayer(null); saveLastPlayer(null); }}
          minimized={minimized}
          onMinimize={() => { setMinimized(true); saveLastPlayer({ list: player.list, index: player.index, music: player.music, minimized: true }); }}
          onExpand={() => { setMinimized(false); saveLastPlayer({ list: player.list, index: player.index, music: player.music, minimized: false }); }}
          onQueueNext={(vid) => {
            setPlayer((cur) => {
              if (!cur) return cur;
              const rest = cur.list.filter((x, i) => i <= cur.index || x.id !== vid.id);
              return { list: [...rest.slice(0, cur.index + 1), vid, ...rest.slice(cur.index + 1)], index: cur.index };
            });
            notify("⏭ 바로 다음에 재생됩니다");
          }}
          onFinished={onFinished}
        />
      )}
      {toast && (
        <div className="toast">
          <span>{toast.msg}</span>
          {toast.undo && (
            <button
              className="toast-undo"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              실행 취소
            </button>
          )}
        </div>
      )}
      {!player && <ToTop />}
    </div>
    </LaterCtx.Provider>
  );
}

// ───────────────────────── 영상 카드 ─────────────────────────

// ───────────────────────── 나중에 볼 영상 ─────────────────────────

type LaterApi = { has: (id: string) => boolean; toggle: (v: Video) => void };
const LaterCtx = createContext<LaterApi>({ has: () => false, toggle: () => {} });

function LaterButton({ v, className = "later-btn" }: { v: Video; className?: string }) {
  const later = useContext(LaterCtx);
  const on = later.has(v.id);
  return (
    <button
      className={on ? `${className} on` : className}
      aria-label={on ? "나중에 볼 영상에서 빼기" : "나중에 볼 영상에 담기"}
      onClick={(e) => {
        e.stopPropagation();
        later.toggle(v);
      }}
    >
      {on ? "✓" : "＋"}
    </button>
  );
}

function LaterPill({ v }: { v: Video }) {
  const later = useContext(LaterCtx);
  const on = later.has(v.id);
  return (
    <button className={on ? "pill on" : "pill"} onClick={() => later.toggle(v)}>
      {on ? "✓ 나중에 볼 영상" : "＋ 나중에"}
    </button>
  );
}

function LaterRow({ later, onPlay }: { later: LaterItem[]; onPlay: (list: Video[], i: number) => void }) {
  if (later.length === 0) return null;
  return (
    <section className="continue later">
      <div className="row-between">
        <h3 className="section">나중에 볼 영상 ({later.length})</h3>
        <button className="pill on" onClick={() => onPlay(later, 0)}>
          ▶ 모두 재생
        </button>
      </div>
      <div className="continue-row">
        {later.map((v, i) => (
          <div key={v.id} className="card cont-card">
            <button className="plain" onClick={() => onPlay(later, i)}>
              <div className="thumb">
                <Thumb src={v.thumbnail} small />
                {v.duration != null && <span className="badge dark">{fmtTime(v.duration)}</span>}
                <ProgressBar id={v.id} />
              </div>
              <div className="title">{v.title}</div>
              <div className="meta">{v.channelTitle}</div>
            </button>
            <LaterButton v={v} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ───────────────────────── 썸네일 (휴대폰 데이터 절약) ─────────────────────────

/** YouTube 썸네일 주소를 다른 크기로: mqdefault 320×180, hqdefault 480×360 */
function ytThumb(url: string, size: "mqdefault" | "hqdefault"): string {
  const m = url.match(/^https:\/\/i\d?\.ytimg\.com\/vi\/([\w-]{11})\/\w+\.jpg/);
  return m ? `https://i.ytimg.com/vi/${m[1]}/${size}.jpg` : url;
}

/**
 * 휴대폰(화면 폭 640 이하)과 작은 목록 썸네일은 320×180(용량 약 절반),
 * 아이패드·PC의 큰 카드는 기존 480×360 유지
 */
function Thumb({ src, small }: { src: string; small?: boolean }) {
  const mq = ytThumb(src, "mqdefault");
  if (small || mq === src) return <img src={small ? mq : src} alt="" loading="lazy" decoding="async" />;
  return (
    <picture>
      <source media="(max-width: 640px)" srcSet={mq} />
      <img src={ytThumb(src, "hqdefault")} alt="" loading="lazy" decoding="async" />
    </picture>
  );
}

// ───────────────────────── 맨 위로 버튼 ─────────────────────────

/** 스크롤 영역(없으면 페이지 전체)을 일정 이상 내리면 나타나는 '맨 위로' 버튼 */
function ToTop({ target, className = "" }: { target?: React.RefObject<HTMLElement | null>; className?: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = target?.current ?? null;
    const src: HTMLElement | Window = el ?? window;
    const pos = () => (el ? el.scrollTop : window.scrollY);
    const onScroll = () => setShow(pos() > 600);
    onScroll();
    src.addEventListener("scroll", onScroll, { passive: true });
    return () => src.removeEventListener("scroll", onScroll);
  }, [target]);
  if (!show) return null;
  return (
    <button
      className={`to-top ${className}`}
      aria-label="맨 위로"
      onClick={() => (target?.current ?? window).scrollTo({ top: 0, behavior: "smooth" })}
    >
      ↑
    </button>
  );
}

function VideoGrid({ videos, onPlay, empty }: { videos: Video[]; onPlay: (i: number) => void; empty?: string }) {
  const later = useContext(LaterCtx);
  const [menu, setMenu] = useState<Video | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  if (videos.length === 0) return <p className="muted center">{empty ?? "영상이 없습니다."}</p>;
  const clearPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const startPress = (v: Video) => {
    clearPress();
    longPressed.current = false;
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      setMenu(v);
    }, 500);
  };
  const share = async (v: Video) => {
    const url = `https://www.youtube.com/watch?v=${v.id}`;
    setMenu(null);
    try {
      if (navigator.share) await navigator.share({ title: v.title, url });
      else await navigator.clipboard.writeText(url);
    } catch {
      /* 공유 취소 */
    }
  };
  return (
    <>
    <div className="grid">
      {videos.map((v, i) => (
        <div
          key={v.id + i}
          className={isWatched(v.id) ? "card watched" : "card"}
          onClickCapture={(e) => {
            if (menu || longPressed.current) {
              e.preventDefault();
              e.stopPropagation();
              longPressed.current = false;
            }
          }}
          onTouchStart={() => startPress(v)}
          onTouchEnd={clearPress}
          onTouchMove={clearPress}
          onTouchCancel={clearPress}
          onContextMenu={(e) => {
            e.preventDefault();
            clearPress();
            longPressed.current = true;
            setMenu(v);
          }}
        >
          <button className="plain" onClick={() => onPlay(i)}>
            <div className="thumb">
              <Thumb src={v.thumbnail} />
              <NewBadge v={v} />
              {v.isShort ? (
                <span className="badge">Shorts</span>
              ) : (
                v.duration != null && <span className="badge dark">{fmtTime(v.duration)}</span>
              )}
              <ProgressBar id={v.id} />
            </div>
            <div className="title">{v.title}</div>
            <div className="meta">
              {v.channelTitle} · {[fmtViews(v.views), timeAgo(v.publishedAt)].filter(Boolean).join(" · ")}
            </div>
          </button>
          <LaterButton v={v} />
        </div>
      ))}
    </div>
    {menu && (
      <div
        className="sheet-back"
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          setMenu(null);
        }}
      >
        <div className="sheet" onClick={(e) => e.stopPropagation()}>
          <div className="sheet-title">{menu.title}</div>
          <button
            onClick={() => {
              later.toggle(menu);
              setMenu(null);
            }}
          >
            {later.has(menu.id) ? "나중에 보기에서 제거" : "나중에 보기"}
          </button>
          <a href={`https://www.youtube.com/watch?v=${menu.id}`} target="_blank" rel="noreferrer">
            YouTube 열기 ↗
          </a>
          <button onClick={() => void share(menu)}>공유하기</button>
          <button onClick={() => setMenu(null)}>닫기</button>
        </div>
      </div>
    )}
    </>
  );
}

/**
 * 이어보기 기록 지우기: 위치를 0으로 '최신 저장'해서 지움.
 * (기록을 아예 삭제하면 다른 기기의 옛 위치가 동기화로 되살아나므로, 더 최근 시각의 0초 기록으로 덮어씀)
 */
function clearProgress(id: string) {
  const p = getProgress(id);
  if (p) saveProgress(id, 0, p.d);
}

function ContinueRow({ history, onPlay }: { history: Video[]; onPlay: (list: Video[], i: number) => void }) {
  const [, bump] = useState(0);
  const items = history.filter((v) => resumeAt(v.id) > 0).slice(0, 12);
  if (items.length === 0) return null;
  return (
    <section className="continue">
      <div className="row-between">
        <h3 className="section">이어보기</h3>
        <button
          className="clear-all"
          onClick={() => {
            if (!confirm(`이어보기 ${items.length}개를 모두 지울까요?`)) return;
            history.filter((v) => resumeAt(v.id) > 0).forEach((v) => clearProgress(v.id));
            bump((n) => n + 1);
          }}
        >
          모두 지우기
        </button>
      </div>
      <div className="continue-row">
        {items.map((v, i) => {
          const p = getProgress(v.id)!;
          return (
            <div key={v.id} className="card cont-card">
              <button className="plain" onClick={() => onPlay(items, i)}>
                <div className="thumb">
                  <Thumb src={v.thumbnail} small />
                  <span className="badge dark">
                    {fmtTime(p.t)} / {fmtTime(p.d)}
                  </span>
                  <ProgressBar id={v.id} />
                </div>
                <div className="title">{v.title}</div>
                <div className="meta">{Math.max(1, Math.round((p.d - p.t) / 60))}분 남음</div>
              </button>
              <button
                className="later-btn x-btn"
                aria-label="이어보기에서 지우기"
                onClick={() => {
                  clearProgress(v.id);
                  bump((n) => n + 1);
                }}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ───────────────────────── 채널 영상 더 보기 (Data API, 50개씩) ─────────────────────────

/** RSS 최근 15개 + API로 불러온 이전 영상을 합침 (중복 제거, 최신순). 1분 이하 영상은 Shorts로 간주 */
function mergeVideos(base: Video[], extra: Video[]): Video[] {
  const map = new Map<string, Video>();
  for (const v of base) map.set(v.id, v);
  for (const v of extra) {
    const b = map.get(v.id);
    map.set(v.id, b ? { ...v, ...b, duration: v.duration ?? b.duration, views: b.views ?? v.views } : v);
  }
  return [...map.values()]
    .map((v) => (v.isShort == null && v.duration != null && v.duration <= 60 ? { ...v, isShort: true } : v))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

function useChannelMore(channelId: string | null) {
  const [extra, setExtra] = useState<Video[]>([]);
  const [token, setToken] = useState<string | null | undefined>(undefined); // undefined: 아직, null: 끝
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(channelId);
  useEffect(() => {
    current.current = channelId;
    setExtra([]);
    setToken(undefined);
    setError(null);
    setLoading(false);
  }, [channelId]);

  const loadMore = useCallback(async () => {
    if (!channelId || loading || token === null) return;
    setLoading(true);
    setError(null);
    try {
      const p = new URLSearchParams({ id: channelId });
      if (token) p.set("pageToken", token);
      const r = await getJson<{ videos: Video[]; nextPageToken: string | null }>(`/api/channel-videos?${p}`);
      if (current.current !== channelId) return; // 그 사이 다른 채널로 바뀜
      setExtra((e) => [...e, ...r.videos]);
      setToken(r.nextPageToken);
    } catch (e) {
      if (current.current === channelId) setError((e as Error).message);
    } finally {
      if (current.current === channelId) setLoading(false);
    }
  }, [channelId, loading, token]);

  return { extra, loadMore, loading, error, done: token === null, started: token !== undefined };
}

function MoreButton({ more }: { more: ReturnType<typeof useChannelMore> }) {
  return (
    <div className="center more">
      {more.error && <div className="error">{more.error}</div>}
      {more.done ? (
        <p className="muted small">이 채널의 영상을 모두 불러왔습니다.</p>
      ) : (
        <button onClick={() => void more.loadMore()} disabled={more.loading}>
          {more.loading ? "불러오는 중…" : more.started ? "더 보기 (50개)" : "이전 영상 더 보기"}
        </button>
      )}
    </div>
  );
}

// ───────────────────────── 피드 ─────────────────────────

function FeedView({
  store,
  setStore,
  onPlay,
  goManage,
}: {
  store: Store;
  setStore: React.Dispatch<React.SetStateAction<Store>>;
  onPlay: (list: Video[], i: number) => void;
  goManage: () => void;
}) {
  const [group, setGroup] = useState<string>("__all");
  const [channelId, setChannelId] = useState<string | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [unwatchedOnly, setUnwatchedOnly] = useState(() => {
    try { return localStorage.getItem("mytube:unwatchedOnly") === "1"; } catch { return false; }
  });
  const [sort, setSort] = useState<"new" | "views" | "short">("new");
  // 음악 플레이리스트 곡은 이어보기·최근 시청에서 제외
  const history = useMemo(() => {
    const musicIds = new Set(store.musicLists.flatMap((l) => l.tracks.map((t) => t.id)));
    return store.history.filter((v) => !musicIds.has(v.id));
  }, [store.history, store.musicLists]);

  const channels = useMemo(
    () => store.favorites.filter((f) => group === "__all" || f.group === group),
    [store.favorites, group],
  );
  // 항상 그룹 내 전체 채널을 불러온다. 채널 선택은 shown에서만 거르므로
  // 다른 채널의 새 영상 배지가 사라지지 않고 재요청도 없다.
  const targetIds = useMemo(() => channels.map((c) => c.id), [channels]);
  const idsKey = targetIds.join(",");

  const reload = useCallback(async () => {
    if (!idsKey) {
      setVideos([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const ids = idsKey.split(",");
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 60) chunks.push(ids.slice(i, i + 60));
      const results = await Promise.all(
        chunks.map((c) => getJson<{ videos: Video[]; errors: string[] }>(`/api/feed?ids=${c.join(",")}`)),
      );
      const all = results.flatMap((r) => r.videos).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      setVideos(all);
      setFailed(results.flatMap((r) => r.errors));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [idsKey]);

  useEffect(() => {
    reload();
  }, [reload]);

  // 채널 아바타 무한 루프 스크롤: 목록을 9벌 복제해 가운데(4번째) 벌에서 시작하고,
  // 가운데 구간을 벗어나면 한 벌 너비의 배수만큼 scrollLeft를 보정해 이어지게 한다.
  // 단, 손가락을 대고 미는 중이나 관성 스크롤 중에 scrollLeft를 바꾸면 iOS에서
  // 스크롤이 끊기고 내용이 사라져 보이므로, 보정은 스크롤이 멈춘 뒤에만 한다.
  // 양쪽 4벌 버퍼가 있어 보정을 미뤄도 물리적 끝에 닿지 않는다.
  const AVATAR_COPIES = 9;
  const AVATAR_CENTER = 4;
  const avatarsRef = useRef<HTMLDivElement>(null);
  const avatarsTouching = useRef(false);
  const avatarsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loopChannels = channels.length >= 6;
  const setWidth = useCallback(() => {
    const el = avatarsRef.current;
    if (!el || el.children.length < 2) return 0;
    const first = el.children[0] as HTMLElement;
    const second = el.children[channels.length] as HTMLElement | undefined;
    return second ? second.offsetLeft - first.offsetLeft : 0;
  }, [channels.length]);
  useEffect(() => {
    const el = avatarsRef.current;
    if (!el || !loopChannels) return;
    const w = setWidth();
    if (w > 0) el.scrollLeft = w * AVATAR_CENTER;
  }, [loopChannels, setWidth, group]);
  useEffect(() => () => {
    if (avatarsTimer.current) clearTimeout(avatarsTimer.current);
  }, []);
  const correctAvatars = useCallback(() => {
    const el = avatarsRef.current;
    if (!el || !loopChannels || avatarsTouching.current) return;
    const w = setWidth();
    if (w <= 0) return;
    // 가운데 구간[3.5벌, 4.5벌] 밖이면 한 벌 너비의 배수만큼 옮긴다.
    // 복제본이 동일하므로 화면에 보이는 채널은 그대로다.
    let x = el.scrollLeft;
    while (x < w * (AVATAR_CENTER - 0.5)) x += w;
    while (x > w * (AVATAR_CENTER + 0.5)) x -= w;
    if (x !== el.scrollLeft) el.scrollLeft = x;
  }, [loopChannels, setWidth]);
  const scheduleAvatarsCorrect = useCallback(() => {
    if (avatarsTimer.current) clearTimeout(avatarsTimer.current);
    // 마지막 스크롤 이벤트 후 160ms 동안 조용하면 멈춘 것으로 보고 보정한다.
    avatarsTimer.current = setTimeout(correctAvatars, 160);
  }, [correctAvatars]);
  const onAvatarsScroll = () => {
    if (!loopChannels) return;
    scheduleAvatarsCorrect();
  };

  const more = useChannelMore(channelId);
  const shown = useMemo(() => {
    let list = channelId ? videos.filter((v) => v.channelId === channelId) : videos;
    if (channelId && more.extra.length) list = mergeVideos(list, more.extra);
    if (store.hideShorts) list = list.filter((v) => !v.isShort);
    if (unwatchedOnly) list = list.filter((v) => !isWatched(v.id));
    if (sort === "views") list = [...list].sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
    else if (sort === "short") list = [...list].sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity));
    return list;
  }, [videos, more.extra, channelId, store.hideShorts, unwatchedOnly, sort]);

  // 채널별 새 영상(24시간 이내, 안 본 것) 개수
  const newCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of videos) if (isNew(v) && !isWatched(v.id)) m.set(v.channelId, (m.get(v.channelId) ?? 0) + 1);
    return m;
  }, [videos]);

  if (store.favorites.length === 0) {
    return (
      <div className="empty">
        <h2>즐겨찾는 채널이 아직 없습니다</h2>
        <p className="muted">채널을 추가하면 새 영상이 이곳에 최신순으로 모입니다.</p>
        <button className="primary" onClick={goManage}>
          채널 추가하기
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="toolbar">
        <div className="chips">
          {["__all", ...store.groups].map((g) => (
            <button
              key={g}
              className={group === g && !channelId ? "chip on" : "chip"}
              onClick={() => {
                setGroup(g);
                setChannelId(null);
              }}
            >
              {g === "__all" ? "전체" : g}
            </button>
          ))}
        </div>
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={store.hideShorts}
              onChange={(e) => setStore((s) => ({ ...s, hideShorts: e.target.checked }))}
            />
            Shorts 숨기기
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={unwatchedOnly}
              onChange={(e) => {
                setUnwatchedOnly(e.target.checked);
                try { localStorage.setItem("mytube:unwatchedOnly", e.target.checked ? "1" : "0"); } catch { /* ignore */ }
              }}
            />
            안 본 영상만
          </label>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="정렬">
            <option value="new">최신순</option>
            <option value="views">조회수순</option>
            <option value="short">짧은 순</option>
          </select>
          <button className={showHistory ? "chip on" : "chip"} onClick={() => setShowHistory((v) => !v)}>
            최근 시청 ({history.length})
          </button>
          <button onClick={reload} disabled={loading}>
            {loading ? "불러오는 중…" : "새로고침"}
          </button>
        </div>
      </div>

      <div
        className="avatars"
        ref={avatarsRef}
        onScroll={onAvatarsScroll}
        onTouchStart={() => {
          avatarsTouching.current = true;
          if (avatarsTimer.current) clearTimeout(avatarsTimer.current);
        }}
        onTouchEnd={() => {
          avatarsTouching.current = false;
          scheduleAvatarsCorrect();
        }}
        onTouchCancel={() => {
          avatarsTouching.current = false;
          scheduleAvatarsCorrect();
        }}
      >
        {(loopChannels ? Array.from({ length: AVATAR_COPIES }, (_, i) => i) : [AVATAR_CENTER]).flatMap((copy) =>
          channels.map((c) => (
          <button
            key={`${copy}-${c.id}`}
            tabIndex={copy === AVATAR_CENTER ? undefined : -1}
            aria-hidden={copy === AVATAR_CENTER ? undefined : true}
            className={channelId === c.id ? "avatar on" : "avatar"}
            title={c.title}
            onClick={() => setChannelId(channelId === c.id ? null : c.id)}
          >
            <span className="avatar-wrap">
              {c.thumbnail ? <img src={c.thumbnail} alt="" /> : <span>{c.title.slice(0, 1)}</span>}
              {(newCount.get(c.id) ?? 0) > 0 && <span className="avatar-count">{newCount.get(c.id)}</span>}
            </span>
            <small>{c.title}</small>
          </button>
          )),
        )}
      </div>

      {showHistory ? (
        <>
          <h3 className="section">최근 시청한 영상</h3>
          <VideoGrid videos={history} onPlay={(i) => onPlay(history, i)} empty="시청 기록이 없습니다." />
        </>
      ) : (
        <>
          <LaterRow later={store.later} onPlay={onPlay} />
          <ContinueRow history={history} onPlay={onPlay} />
          {error && <div className="error">{error}</div>}
          {failed.length > 0 && (
            <div className="notice">{failed.length}개 채널의 피드를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>
          )}
          {loading && videos.length === 0 ? (
            <div className="grid" aria-label="피드를 불러오는 중">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skel">
                  <div className="skel-thumb" />
                  <div className="skel-line" />
                  <div className="skel-line short" />
                </div>
              ))}
            </div>
          ) : (
            <VideoGrid videos={shown} onPlay={(i) => onPlay(shown, i)} />
          )}
          {channelId ? (
            !loading && <MoreButton more={more} />
          ) : (
            <p className="muted small center">채널별 최근 15개 영상이 표시됩니다. 위에서 채널을 누르면 이전 영상도 더 볼 수 있습니다.</p>
          )}
        </>
      )}
    </>
  );
}

//	───	음악	───
const MUSIC_PRESETS: Record<string, string> = {"여자아이돌 히트곡 20": "소녀시대 Gee|원더걸스 Tell Me|카라 WHEN I MOVE|2NE1 내가 제일 잘나가|f(x) Electric Shock|TWICE TT|BLACKPINK 뚜두뚜두|Red Velvet 빨간 맛|마마무 Decalcomanie|아이들 TOMBOY|aespa Next Level|IVE After LIKE|NewJeans Hype Boy|LE SSERAFIM ANTIFRAGILE|ITZY 달라달라|ILLIT Magnetic|브레이브걸스 Rollin|miss A Bad Girl Good Girl|걸스데이 Something|EXID 위아래", "90년대 한국팝송": "서태지 난 알아요|서태지와 아이들 컴백홈|H.O.T. 캔디|터보 트위스트 킹|S.E.S. I'm Your Girl|조성모 To Heaven", "자기 전 편안한 음악": "Norah Jones Come Away With Me|Norah Jones Don't Know Why|Ed Sheeran Thinking Out Loud|Ed Sheeran Perfect|Sam Smith Stay With Me|Adele Make You Feel My Love|Coldplay The Scientist|BTS 봄날|폴킴 모든 날 모든 순간|볼빨간사춘기 우주를 줄게|John Legend All of Me|Christina Perri A Thousand Years|Lewis Capaldi Someone You Loved|BTS Life Goes On|Coldplay Yellow|James Arthur Say You Won't Let Go|Adele Someone Like You|Jack Johnson Better Together|Jason Mraz I'm Yours|악뮤 어떻게 이별까지 사랑하겠어", "아침 출근길 드라이브": "BTS Dynamite|BTS Butter|BLACKPINK 뚜두뚜두|TWICE FANCY|NewJeans Hype Boy|NewJeans Super Shy|aespa Next Level|SEVENTEEN 손오공|Stray Kids 신메뉴|IVE After LIKE|LE SSERAFIM ANTIFRAGILE|Red Velvet 빨간 맛|EXO Love Shot|Pharrell Williams Happy|Maroon 5 Sugar|Coldplay Viva La Vida|Dua Lipa Levitating|Ed Sheeran Shape of You|Mark Ronson Uptown Funk|Justin Timberlake CAN'T STOP THE FEELING|Katy Perry Roar|Taylor Swift Shake It Off|Imagine Dragons Believer|OneRepublic Counting Stars|Avicii Wake Me Up|Calvin Harris Summer|Queen Don't Stop Me Now|BTS Permission to Dance|BLACKPINK How You Like That|TWICE CHEER UP|Stray Kids 특|aespa Savage|BLACKPINK Pink Venom|Dua Lipa Don't Start Now|Coldplay A Sky Full of Stars|Ed Sheeran Castle on the Hill|Maroon 5 Moves Like Jagger|SEVENTEEN HOT|LE SSERAFIM FEARLESS|EXO 으르렁|ITZY 달라달라|아이들 TOMBOY|TWICE Dance The Night Away|Imagine Dragons Thunder|David Guetta Titanium|WALK THE MOON Shut Up and Dance|Olivia Rodrigo good 4 u|Harry Styles As It Was|Red Velvet Psycho|Red Velvet Bad Boy", "발라드 명곡 50": "김범수 보고싶다|박효신 눈의 꽃|박효신 야생화|성시경 너의 모든 순간|성시경 두 사람|임창정 소주 한 잔|백지영 그 여자|거미 기억상실|다비치 이 사랑|폴킴 너를 만나|박재정 헤어지자 말해요|정승환 너였다면|케이윌 말해 뭐해|이소라 바람이 분다|김광석 사랑했지만|신승훈 I Believe|이문세 사랑이 지나가면|김동률 다시 사랑한다 말할까|윤종신 좋니|휘성 불치병|에일리 첫눈처럼 너에게 가겠다|태연 Fine|김나영 어땠을까|SG워너비 살다가|버즈 가시|장혜진 1994년 어느 늦은 밤|Adele Hello|벤 Can't Go|Celine Dion My Heart Will Go On|Whitney Houston I Will Always Love You|Mariah Carey Hero|Sam Smith Too Good at Goodbyes|Ed Sheeran Photograph|John Legend Ordinary People|Lewis Capaldi Before You Go|Bruno Mars When I Was Your Man|Elton John Your Song|Eric Clapton Tears in Heaven|Boyz II Men End of the Road|Richard Marx Right Here Waiting|Air Supply All Out of Love|Extreme More Than Words|Celine Dion Because You Loved Me|Whitney Houston I Have Nothing|조장혁 중독된 사랑|볼빨간사춘기 좋다고 말해|거미 어른아이|백지영 한참 지나서|성시경 거리에서|Adele Easy On Me", "강원도 저녁 드라이브": "BTS Euphoria|NewJeans Ditto|NewJeans OMG|IVE I AM|TWICE Feel Special|BLACKPINK STAY|SEVENTEEN Darl+ing|aespa Welcome To MY World|Stray Kids Levanter|SEVENTEEN Circles|EXO Universe|BTS Mikrokosmos|BTS Magic Shop|DAY6 한 페이지가 될 수 있게|DAY6 예뻤어|볼빨간사춘기 여행|볼빨간사춘기 썸 탈꺼야|악뮤 Love Lee|10CM 폰서트|멜로망스 선물|N.Flying 옥탑방|로이킴 봄봄봄|Zion.T 양화대교|Crush Beautiful|DEAN instagram|헤이즈 비도 오고 그래서|태연 11:11|태연 I|이하이 한숨|Coldplay Fix You|Coldplay Sparks|Ed Sheeran Give Me Love|John Mayer Slow Dancing in a Burning Room|John Mayer Gravity|The Weeknd Blinding Lights|The Weeknd Save Your Tears|Dua Lipa Love Again|Taylor Swift Lover|Taylor Swift cardigan|Harry Styles Adore You|Maroon 5 Memories|Maroon 5 Payphone|OneRepublic Secrets|Lana Del Rey Summertime Sadness|Lana Del Rey Young and Beautiful|Billie Eilish ocean eyes|Billie Eilish BIRDS OF A FEATHER|Fleetwood Mac Dreams|Eagles Hotel California|Norah Jones Sunrise", "크리스마스 캐롤": "Mariah Carey All I Want for Christmas Is You|Wham Last Christmas|Michael Buble It's Beginning To Look a Lot Like Christmas|Nat King Cole The Christmas Song|Bing Crosby White Christmas|Frank Sinatra Let It Snow|Ariana Grande Santa Tell Me|Kelly Clarkson Underneath the Tree|Justin Bieber Mistletoe|Brenda Lee Rockin' Around the Christmas Tree|Bobby Helms Jingle Bell Rock|Andy Williams It's the Most Wonderful Time of the Year|Jose Feliciano Feliz Navidad|Darlene Love Christmas Baby Please Come Home|The Ronettes Sleigh Ride|Paul McCartney Wonderful Christmastime|John Lennon Happy Xmas|Elton John Step Into Christmas|Band Aid Do They Know It's Christmas|Chris Rea Driving Home for Christmas|Eartha Kitt Santa Baby|Michael Buble Holly Jolly Christmas|Michael Buble Santa Claus Is Coming To Town|Frank Sinatra Have Yourself a Merry Little Christmas|Bing Crosby I'll Be Home for Christmas|Nat King Cole Deck The Halls|Gene Autry Rudolph the Red-Nosed Reindeer|Jimmy Durante Frosty The Snowman|Mariah Carey O Holy Night|Josh Groban Believe|Pentatonix Mary Did You Know|Pentatonix Carol of the Bells|Sia Snowman|Sia Santa's Coming For Us|Taylor Swift Christmas Tree Farm|Ed Sheeran Elton John Merry Christmas|Coldplay Christmas Lights|Elvis Presley Blue Christmas|Chuck Berry Run Rudolph Run|The Beach Boys Little Saint Nick|Stevie Wonder What Christmas Means To Me|Jackson 5 I Saw Mommy Kissing Santa Claus|Frank Sinatra Jingle Bells|Kelly Clarkson Please Come Home for Christmas|Pentatonix Hallelujah|태연 This Christmas|EXO 12월의 기적|TWICE Merry & Happy|Stray Kids Christmas EveL|V Christmas Tree"};

function MusicView({
	onPlay,
	notify,
	store,
	setStore,
}: {
	onPlay: (list: Video[], i: number) => void;
	notify: (m: string) => void;
	store: Store;
	setStore: SetStore;
}) {
	const	[q,	setQ]	=	useState("");
	const	[results,	setResults]	=	useState<Video[]>([]);
	const	[busy,	setBusy]	=	useState(false);
	const lists = store.musicLists;
	const [importing, setImporting] = useState("");
	const [view, setView] = useState<"list" | "search" | "import">("list");
	const [appleUrl, setAppleUrl] = useState("");
	// 선택한 플레이리스트는 이름으로 기억한다(기기 전용, 동기화 상태와 분리).
	// 목록 순서가 바뀌거나 동기화로 다시 와도 같은 플레이리스트를 가리킨다.
	const [selName, setSelName] = useState<string | null>(null);
	const [pickerOpen, setPickerOpen] = useState(false);
	useEffect(() => {
		try {
			const saved = localStorage.getItem("mytube:musicSel");
			if (saved) setSelName(saved);
		} catch {}
	}, []);
	const chooseList = (name: string | null) => {
		setSelName(name);
		setPickerOpen(false);
		try {
			if (name) localStorage.setItem("mytube:musicSel", name);
			else localStorage.removeItem("mytube:musicSel");
		} catch {}
	};
	const selFound = lists.findIndex((l) => l.name === selName);
	const sel = selFound >= 0 ? selFound : 0;

	useEffect(() => {
		// 동기화 전 로컬 목록은 한 번만 가져온다 (동기화된 목록이 있으면 그쪽 우선)
		try {
			const raw = localStorage.getItem("mytube:musicLists");
			if (!raw) return;
			localStorage.removeItem("mytube:musicLists");
			if (store.musicLists.length) return;
			const parsed = JSON.parse(raw) as MusicList[];
			if (Array.isArray(parsed) && parsed.length)
				setStore((s) => (s.musicLists.length ? s : { ...s, musicLists: parsed }));
		} catch {}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const save = (next: MusicList[]) => {
		setStore((s) => ({ ...s, musicLists: next }));
	};

	const toggleLike = (v: Video) => {
		const liked = lists.find((l) => l.name === "♥ 좋아요");
		if (liked?.tracks.some((t) => t.id === v.id)) {
			save(
				lists.map((l) =>
					l.name === "♥ 좋아요" ? { ...l, tracks: l.tracks.filter((t) => t.id !== v.id) } : l,
				),
			);
			notify("좋아요에서 뺐어요");
		} else if (liked) {
			save(lists.map((l) => (l.name === "♥ 좋아요" ? { ...l, tracks: [...l.tracks, v] } : l)));
			notify("♥ 좋아요에 담았어요");
		} else {
			save([...lists, { name: "♥ 좋아요", tracks: [v] }]);
			notify("♥ 좋아요에 담았어요");
		}
	};

	const	cur	=	lists[Math.min(sel,	lists.length	-	1)]	as	MusicList	|	undefined;

	const	search	=	async	(e:	{	preventDefault:	()	=>	void	})	=>	{
		e.preventDefault();
		const	query	=	q.trim();
		if	(!query	||	busy)	return;
		setBusy(true);
		try	{
			const	d	=	await	getJson<{	videos:	Video[]	}>(
				`/api/search?q=${encodeURIComponent(query	+	"\u0020official\u0020audio")}`,
			);
			setResults(d.videos	??	[]);
			if	(!d.videos?.length)	notify("검색\u0020결과가\u0020없습니다.");
		}	catch	(err)	{
			notify(err	instanceof	Error	?	err.message	:	"검색에\u0020실패했습니다.");
		}	finally	{
			setBusy(false);
		}
	};

	const importTitles = async (name: string, titles: string[]) => {
		if (importing || !titles.length) return;
		const tracks: Video[] = [];
		try {
			for (let i = 0; i < titles.length; i++) {
				setImporting(name + " 가져오는 중… " + (i + 1) + "/" + titles.length);
				try {
					const d = await getJson<{ videos: Video[] }>(
						"/api/search?q=" + encodeURIComponent(titles[i] + " official audio"),
					);
					const first = (d.videos ?? [])[0];
					if (first) tracks.push(first);
				} catch {}
			}
			if (!tracks.length) {
				notify(name + " 가져오기에 실패했습니다.");
				return;
			}
			const next = [...lists.filter((l) => l.name !== name), { name, tracks }];
			save(next);
			chooseList(name);
			notify(name + " " + tracks.length + "곡 가져왔습니다.");
		} finally {
			setImporting("");
		}
	};

	const importPreset = (name: string) =>
		importTitles(name, (MUSIC_PRESETS[name] ?? "").split("|").filter(Boolean));

	const importApple = async (e: { preventDefault: () => void }) => {
		e.preventDefault();
		const url = appleUrl.trim();
		if (!url || importing) return;
		setImporting("Apple Music 플레이리스트 불러오는 중…");
		try {
			const d = await getJson<{ name: string; titles: string[] }>(
				"/api/apple?url=" + encodeURIComponent(url),
			);
			if (!d.titles?.length) {
				setImporting("");
				notify("플레이리스트에서 곡을 찾지 못했습니다.");
				return;
			}
			await importTitles(d.name || "Apple Music 플레이리스트", d.titles);
			setAppleUrl("");
		} catch (err) {
			setImporting("");
			notify(err instanceof Error ? err.message : "Apple Music 가져오기에 실패했습니다.");
		}
	};
	const addTrack	=	(v:	Video)	=>	{
		if	(!lists.length)	{
			save([{	name:	"내\u0020플레이리스트",	tracks:	[v]	}]);
			chooseList("내 플레이리스트");
			notify("내\u0020플레이리스트에\u0020담았습니다.");
			return;
		}
		const	i	=	Math.min(sel,	lists.length	-	1);
		if	(lists[i].tracks.some((t)	=>	t.id	===	v.id))	{
			notify("이미\u0020플레이리스트에\u0020있는\u0020곡입니다.");
			return;
		}
		save(
			lists.map((l,	j)	=>
				j	===	i	?	{	...l,	tracks:	[...l.tracks,	v]	}	:	l,
			),
		);
				notify(`'${lists[i].name}'에\u0020담았습니다.`);
	};

	const	createList	=	()	=>	{
		const	name	=	prompt("새\u0020플레이리스트\u0020이름")?.trim();
		if	(!name)	return;
		save([...lists,	{	name,	tracks:	[]	}]);
		chooseList(name);
	};

	const	deleteList	=	()	=>	{
		if	(!cur)	return;
		if	(!confirm(`'${cur.name}'\u0020플레이리스트를\u0020삭제할까요?`))	return;
		const rest = lists.filter((_,	i)	=>	i	!==	sel);
		save(rest);
		chooseList(rest[0]?.name ?? null);
	};

	const	removeTrack	=	(index:	number)	=>	{
		save(
			lists.map((l,	i)	=>
				i	===	sel
					?	{	...l,	tracks:	l.tracks.filter((_,	j)	=>	j	!==	index)	}
					:	l,
			),
		);
	};

	const	shufflePlay	=	()	=>	{
		if	(!cur?.tracks.length)	return;
		const	shuffled	=	[...cur.tracks];
		for	(let	i	=	shuffled.length	-	1;	i	>	0;	i--)	{
			const	j	=	Math.floor(Math.random()	*	(i	+	1));
			[shuffled[i],	shuffled[j]]	=	[shuffled[j],	shuffled[i]];
		}
		onPlay(shuffled,	0);
	};

	// Muse가 애플뮤직 저장을 끝내면 ?appleDone=<요청id>&appleUrl=<링크>&excluded=<곡|곡> 로 열어 완료 표시
	useEffect(() => {
		try {
			const q = new URLSearchParams(location.search);
			const doneId = q.get("appleDone"); const failId = q.get("appleFailed");
			if (!doneId && !failId) return;
			setStore((s) => ({ ...s, appleSaveRequests: s.appleSaveRequests.map((r) =>
				r.id === doneId ? { ...r, status: "done" as const, doneAt: Date.now(), appleUrl: q.get("appleUrl") || undefined, excluded: (q.get("excluded") || "").split("|").filter(Boolean) }
				: r.id === failId ? { ...r, status: "failed" as const, doneAt: Date.now(), note: q.get("note") || undefined } : r) }));
			history.replaceState(null, "", location.pathname);
		} catch {}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	const appleReq = cur ? store.appleSaveRequests.filter((r) => r.name === cur.name).sort((x, y) => y.requestedAt - x.requestedAt)[0] : undefined;
	const saveToApple = () => {
		if (!cur?.tracks.length) return;
		if (appleReq?.status === "pending") { notify("이미 애플뮤직 저장 대기 중이에요. iPhone이 온라인이면 Muse가 만들어요."); return; }
		if (!confirm(`'${cur.name}' ${cur.tracks.length}곡을 애플뮤직 내 플레이리스트로 저장할까요? iPhone이 온라인일 때 Muse가 원곡만 찾아 만들어요.`)) return;
		const req: AppleSaveRequest = {
			id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
			name: cur.name,
			tracks: cur.tracks.slice(0, 100).map((t) => ({ title: t.title, channelTitle: t.channelTitle })),
			status: "pending", requestedAt: Date.now(),
		};
		setStore((s) => ({ ...s, appleSaveRequests: [req, ...s.appleSaveRequests].slice(0, 50) }));
		notify("애플뮤직 저장 요청을 넣었어요. iPhone 온라인이면 5분 안에 만들어요.");
	};
	const cancelAppleSave = () => {
		if (!appleReq) return;
		setStore((s) => ({ ...s, appleSaveRequests: s.appleSaveRequests.filter((r) => r.id !== appleReq.id) }));
		notify("애플뮤직 저장 요청을 취소했어요.");
	};

				return	(
		<div	className="music">
		<div className="chips" style={{ gridColumn: "1 / -1" }}>
			<button type="button" className={view === "list" ? "chip on" : "chip"} onClick={() => setView("list")}>내 플레이리스트</button>
			<button type="button" className={view === "search" ? "chip on" : "chip"} onClick={() => setView("search")}>곡 검색</button>
			<button type="button" className={view === "import" ? "chip on" : "chip"} onClick={() => setView("import")}>가져오기</button>
		</div>
		{view === "search" && (
			<section	className="panel" style={{ gridColumn: "1 / -1" }}>
				<h2>🎵	음악</h2>
				<form	className="searchbar"	onSubmit={search}>
					<input
						value={q}
						onChange={(e)	=>	setQ(e.target.value)}
						type="search" inputMode="search" enterKeyHint="search" lang="ko" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} placeholder="곡 또는 가수 검색 (예: 아이유 밤편지)"
						aria-label="곡	검색"
					/>
					<button	className="primary"	disabled={busy}>
						{busy	?	"검색\u0020중…"	:	"검색"}
					</button>
				</form>
				{results.length	?	(
					<div>
						{results.map((v,	i)	=>	(
							<div	className="track-row"	key={v.id}>
								<button
									type="button"
									className="track-main"
									onClick={()	=>	onPlay(results,	i)}
								>
									<img	src={v.thumbnail}	alt=""	loading="lazy"	/>
									<span>
										<strong>{v.title}</strong>
										<small>{v.channelTitle}</small>
									</span>
								</button>
								<button
									type="button"
									className={"chip" + (lists.some((l) => l.name === "♥ 좋아요" && l.tracks.some((t) => t.id === v.id)) ? " on" : "")}
									onClick={() => toggleLike(v)}
									aria-label="좋아요"
									title="좋아요"
								>
									♥
								</button>
								<button
									type="button"
									className="chip"
									onClick={() => addTrack(v)}
								>
									＋	담기
								</button>
							</div>
						))}
					</div>
				)	:	(
					<p	className="empty">
						곡을	검색해	보세요.	예:	아이유,	뉴진스.	검색	결과에서	＋	담기를	누르면	내	플레이리스트에	저장됩니다.
					</p>
				)}
			</section>
		)}
		{view !== "search" && (
		<section className="panel" style={{ gridColumn: "1 / -1" }}>
			<h2>{view === "import" ? "가져오기" : "내 플레이리스트"}</h2>
			{view === "import" && (<>
			<form className="searchbar" onSubmit={importApple}>
				<input
					value={appleUrl}
					onChange={(e) => setAppleUrl(e.target.value)}
					placeholder="Apple Music 플레이리스트 링크 붙여넣기"
					aria-label="Apple Music 플레이리스트 링크"
				/>
				<button className="primary" disabled={!!importing}>
					가져오기
				</button>
			</form>
			<div className="chips">
				{Object.keys(MUSIC_PRESETS).map((name) => (
					<button
						type="button"
						key={name}
						className="chip"
						disabled={!!importing}
						onClick={() => importPreset(name)}
					>
						⬇ {name}
					</button>
				))}
			</div>
			{importing && <p className="muted small">{importing}</p>}
			</>)}
			{view === "list" && (<>
			<div className="plist-bar">
				{cur ? (
					<>
						<span className="plist-cur">
							<strong>{cur.name}</strong>
							<small>{cur.tracks.length}곡</small>
						</span>
						<button type="button" className="chip" aria-expanded={pickerOpen} onClick={() => setPickerOpen((o) => !o)}>
							{pickerOpen ? "닫기" : "바꾸기"}
						</button>
					</>
				) : (
					<button type="button" className="chip" onClick={createList}>
						＋ 새 플레이리스트
					</button>
				)}
			</div>
			{pickerOpen && cur && (
				<div className="plist-picker">
					<button type="button" className="plist-item plist-new" onClick={createList}>
						<span>＋ 새 플레이리스트</span>
					</button>
					{lists.map((l, i) => (
						<button
							type="button"
							key={`${l.name}-${i}`}
							className={i === sel ? "plist-item on" : "plist-item"}
							aria-current={i === sel || undefined}
							onClick={() => chooseList(l.name)}
						>
							<span className="plist-name">{l.name}</span>
							<small>{l.tracks.length}곡{i === sel ? " · 선택됨" : ""}</small>
						</button>
					))}
				</div>
			)}
				{cur	?	(
					<>
						<div	className="chips">
							<button
								type="button"
								className="chip"
								disabled={!cur.tracks.length}
								onClick={()	=>	onPlay(cur.tracks,	0)}
							>
								▶	전체	재생
							</button>
							<button
								type="button"
								className="chip"
								disabled={!cur.tracks.length}
								onClick={shufflePlay}
							>
								🔀	셔플
							</button>
							<button type="button" className="chip" disabled={!cur.tracks.length || appleReq?.status === "pending"} onClick={saveToApple}>🍎 애플뮤직에 저장</button>
							<button
								type="button"
								className="chip	danger"
								onClick={deleteList}
							>
								삭제
							</button>
						</div>
						{appleReq && (
							<p className="muted small">
								{appleReq.status === "pending" && <>🍎 애플뮤직 저장 대기 중 — iPhone이 온라인이면 Muse가 만들어요. <button type="button" className="chip" onClick={cancelAppleSave}>취소</button></>}
								{appleReq.status === "done" && <>🍎 애플뮤직에 저장됨{appleReq.excluded?.length ? ` · 못 찾은 곡 ${appleReq.excluded.length}곡 제외` : ""}{appleReq.appleUrl && <> · <a href={appleReq.appleUrl} target="_blank" rel="noreferrer">열기</a></>}</>}
								{appleReq.status === "failed" && <>🍎 애플뮤직 저장 실패{appleReq.note ? `: ${appleReq.note}` : ""} <button type="button" className="chip" onClick={saveToApple}>다시 시도</button></>}
							</p>
						)}
						{cur.tracks.length	?	(
							<div>
								{cur.tracks.map((v,	i)	=>	(
									<div	className="track-row"	key={`${v.id}-${i}`}>
										<button
											type="button"
											className="track-main"
											onClick={()	=>	onPlay(cur.tracks,	i)}
										>
											<img	src={v.thumbnail}	alt=""	loading="lazy"	/>
											<span>
												<strong>{v.title}</strong>
												<small>{v.channelTitle}</small>
											</span>
										</button>
										<button
											type="button"
											className="chip	danger"
											aria-label="곡	삭제"
											onClick={()	=>	removeTrack(i)}
										>
											✕
										</button>
									</div>
								))}
							</div>
						)	:	(
							<p	className="empty">
								아직	담긴	곡이	없습니다.	곡 검색에서	곡을	검색해	＋	담기를	눌러	보세요.	예:	아이유
							</p>
						)}
					</>
				)	:	(
					<p	className="empty">
						아직	플레이리스트가	없습니다.	곡을	검색해	＋	담기를	누르거나	＋	새	플레이리스트로	만들어	보세요.	예:	아이유
					</p>
				)}
			</>)}
		</section>
		)}
	</div>
	);
}

// ───────────────────────── 검색 ─────────────────────────

function SearchView({
  favIds,
  onToggleFav,
  onPlay,
}: {
  favIds: Set<string>;
  onToggleFav: (c: Channel) => void;
  onPlay: (list: Video[], i: number) => void;
}) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<"video" | "channel">("video");
  const [order, setOrder] = useState("relevance");
  const [videos, setVideos] = useState<Video[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("mytube:recentSearches");
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        setRecent(parsed.filter((x): x is string => typeof x === "string").slice(0, 8));
      }
    } catch {
      /* 저장된 검색 기록을 읽을 수 없음 */
    }
  }, []);

  const saveRecent = (query: string) => {
    setRecent((prev) => {
      const next = [query, ...prev.filter((x) => x !== query)].slice(0, 8);
      try {
        localStorage.setItem("mytube:recentSearches", JSON.stringify(next));
      } catch {
        /* 저장 실패 무시 */
      }
      return next;
    });
  };

  const clearRecent = () => {
    setRecent([]);
    try {
      localStorage.removeItem("mytube:recentSearches");
    } catch {
      /* 삭제 실패 무시 */
    }
  };

  async function run(pageToken?: string, preset?: string) {
    const query = (preset ?? q).trim();
    if (!query) return;
    // 영상 URL을 붙여넣으면 바로 재생
    const vid = parseVideoId(query);
    if (vid && !pageToken) {
      onPlay([{ id: vid, title: "붙여넣은 영상", channelId: "", channelTitle: "", publishedAt: "", thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` }], 0);
      return;
    }
    if (!pageToken) saveRecent(query);
    setLoading(true);
    setError(null);
    try {
      const p = new URLSearchParams({ q: query, type, order });
      if (pageToken) p.set("pageToken", pageToken);
      const r = await getJson<{ videos?: Video[]; channels?: Channel[]; nextPageToken: string | null }>(`/api/search?${p}`);
      if (type === "video") setVideos((prev) => (pageToken ? [...prev, ...(r.videos ?? [])] : r.videos ?? []));
      else setChannels((prev) => (pageToken ? [...prev, ...(r.channels ?? [])] : r.channels ?? []));
      setNext(r.nextPageToken);
      setSearched(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <form
        className="searchbar search-main"
        onSubmit={(e) => {
          e.preventDefault();
          setVideos([]);
          setChannels([]);
          run();
        }}
      >
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          lang="ko"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="검색어"
          aria-label="검색어"
        />
        {q && (
          <button type="button" className="chip" aria-label="검색어 지우기" onClick={() => setQ("")}>
            ✕
          </button>
        )}
        <select value={type} onChange={(e) => setType(e.target.value as "video" | "channel")}>
          <option value="video">영상</option>
          <option value="channel">채널</option>
        </select>
        {type === "video" && (
          <select value={order} onChange={(e) => setOrder(e.target.value)}>
            <option value="relevance">관련성순</option>
            <option value="date">최신순</option>
            <option value="viewCount">조회수순</option>
          </select>
        )}
        <button className="primary" disabled={loading}>
          검색
        </button>
      </form>
      {recent.length > 0 && (
        <div className="chips recent-chips">
          <span className="recent-label">최근 검색</span>
          {recent.map((term) => (
            <button
              key={term}
              className="chip"
              onClick={() => {
                setQ(term);
                setVideos([]);
                setChannels([]);
                run(undefined, term);
              }}
            >
              🕘 {term}
            </button>
          ))}
          <button className="chip" onClick={clearRecent}>
            기록 지우기
          </button>
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {type === "video" ? (
        <>
          {videos.length > 0 && (
            <div className="grid">
              {videos.map((v, i) => (
                <div key={v.id + i} className="card">
                  <button className="plain" onClick={() => onPlay(videos, i)}>
                    <div className="thumb">
                      <Thumb src={v.thumbnail} />
                      <ProgressBar id={v.id} />
                    </div>
                    <div className="title">{v.title}</div>
                  </button>
                  <LaterButton v={v} />
                  <div className="meta row-between">
                    <span>
                      {v.channelTitle} · {timeAgo(v.publishedAt)}
                    </span>
                    <button
                      className={favIds.has(v.channelId) ? "star on" : "star"}
                      title="채널 즐겨찾기"
                      onClick={() => onToggleFav({ id: v.channelId, title: v.channelTitle })}
                    >
                      ★
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {searched && !loading && videos.length === 0 && <p className="muted center">검색 결과가 없습니다.</p>}
        </>
      ) : (
        <div className="channel-list">
          {channels.map((c) => (
            <div key={c.id} className="channel-row">
              {c.thumbnail ? <img src={c.thumbnail} alt="" /> : <span className="ph" />}
              <span className="grow">{c.title}</span>
              <button className={favIds.has(c.id) ? "primary" : ""} onClick={() => onToggleFav(c)}>
                {favIds.has(c.id) ? "★ 즐겨찾기됨" : "☆ 즐겨찾기"}
              </button>
            </div>
          ))}
          {searched && !loading && channels.length === 0 && <p className="muted center">검색 결과가 없습니다.</p>}
        </div>
      )}

      {next && (
        <div className="center">
          <button onClick={() => run(next)} disabled={loading}>
            {loading ? "불러오는 중…" : "더 보기"}
          </button>
        </div>
      )}
      {!searched && !error && (
        <p className="muted center small">
          검색 1회당 YouTube API 할당량 100 units 사용 (무료 한도 일 10,000 units ≈ 100회)
        </p>
      )}
    </>
  );
}

// ───────────────────────── 채널 관리 ─────────────────────────

function ManageView({
  store,
  setStore,
  addFavorite,
  notify,
  onPlay,
  sync,
}: {
  store: Store;
  setStore: React.Dispatch<React.SetStateAction<Store>>;
  addFavorite: (c: Channel, group?: string) => void;
  notify: (m: string) => void;
  onPlay: (list: Video[], i: number) => void;
  sync: { status: SyncStatus; syncNow: () => Promise<void> };
}) {
  const [input, setInput] = useState("");
  const [group, setGroup] = useState(DEFAULT_GROUP);
  const [addOpen, setAddOpen] = useState(store.favorites.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newGroup, setNewGroup] = useState("");
  const [filter, setFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [sort, setSort] = useState<string>(() => {
    try { return localStorage.getItem("mytube:channelSort") || "manual"; } catch { return "manual"; }
  });
  useEffect(() => {
    try { localStorage.setItem("mytube:channelSort", sort); } catch { /* 무시 */ }
  }, [sort]);
  // 선택한 그룹이 삭제되면 전체로
  useEffect(() => {
    if (groupFilter && !store.groups.includes(groupFilter)) setGroupFilter(null);
  }, [groupFilter, store.groups]);
  const csvRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { channel } = await getJson<{ channel: Channel }>(`/api/channel?q=${encodeURIComponent(input.trim())}`);
      if (store.favorites.some((f) => f.id === channel.id)) setError(`이미 추가된 채널입니다: ${channel.title}`);
      else {
        addFavorite(channel, group);
        setInput("");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function update(id: string, patch: Partial<Favorite>) {
    setStore((s) => ({ ...s, favorites: s.favorites.map((f) => (f.id === id ? { ...f, ...patch, updatedAt: Date.now() } : f)) }));
  }
  function rename(f: Favorite) {
    const name = prompt("채널 이름 변경", f.title)?.trim();
    if (name && name !== f.title) update(f.id, { title: name });
  }

  function move(id: string, dir: -1 | 1) {
    setStore((s) => {
      const arr = [...s.favorites];
      const i = arr.findIndex((f) => f.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= arr.length) return s;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return { ...s, favorites: arr };
    });
  }

  function addGroup() {
    const g = newGroup.trim();
    if (!g || store.groups.includes(g)) return;
    setStore((s) => ({ ...s, groups: [...s.groups, g] }));
    setNewGroup("");
  }

  function deleteGroup(g: string) {
    if (g === DEFAULT_GROUP) return;
    if (!confirm(`'${g}' 그룹을 삭제할까요? 소속 채널은 '${DEFAULT_GROUP}' 그룹으로 이동합니다.`)) return;
    setStore((s) => ({
      ...s,
      groups: s.groups.filter((x) => x !== g),
      favorites: s.favorites.map((f) => (f.group === g ? { ...f, group: DEFAULT_GROUP } : f)),
    }));
  }

  async function importCsv(file: File) {
    const list = parseTakeoutCsv(await file.text());
    const existing = new Set(store.favorites.map((f) => f.id));
    const fresh = list.filter((c) => !existing.has(c.id));
    const g = "구독";
    setStore((s) => ({
      ...s,
      groups: s.groups.includes(g) ? s.groups : [...s.groups, g],
      favorites: [...s.favorites, ...fresh.map((c) => ({ ...c, group: g, addedAt: Date.now(), updatedAt: Date.now() }))],
    }));
    notify(`구독 채널 ${list.length}개 중 신규 ${fresh.length}개를 '구독' 그룹에 가져왔습니다.`);
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify({ favorites: store.favorites, groups: store.groups }, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mytube-channels-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function importJson(file: File) {
    try {
      const data = JSON.parse(await file.text());
      const favs: Favorite[] = (data.favorites ?? []).filter((f: Favorite) => f?.id && f?.title);
      setStore((s) => {
        const ids = new Set(s.favorites.map((f) => f.id));
        const add = favs
          .filter((f) => !ids.has(f.id))
          .map((f) => ({ ...f, group: f.group || DEFAULT_GROUP, addedAt: Date.now(), updatedAt: Date.now() }));
        const groups = Array.from(new Set([...s.groups, ...(data.groups ?? []), ...add.map((f) => f.group)]));
        return { ...s, groups, favorites: [...s.favorites, ...add] };
      });
      notify(`백업에서 채널 ${favs.length}개를 확인했습니다(중복 제외 후 추가).`);
    } catch {
      notify("JSON 파일을 읽지 못했습니다.");
    }
  }

  const filtered = store.favorites.filter(
    (f) => (!groupFilter || f.group === groupFilter) && (!filter || f.title.toLowerCase().includes(filter.toLowerCase())),
  );
  const byName = (a: Favorite, b: Favorite) => a.title.localeCompare(b.title, "ko", { numeric: true, sensitivity: "base" });
  const list = [...filtered].sort((a, b) => {
    if (sort === "name") return byName(a, b);
    if (sort === "name-desc") return byName(b, a);
    if (sort === "recent") return (b.addedAt || 0) - (a.addedAt || 0) || byName(a, b);
    if (sort === "oldest") return (a.addedAt || 0) - (b.addedAt || 0) || byName(a, b);
    if (sort === "group") return a.group.localeCompare(b.group, "ko") || byName(a, b);
    return 0; // manual: 저장된 순서 그대로 (위/아래 버튼으로 조정)
  });

  return (
    <div className="manage">
      <div className="manage-top">
        <button
          className={addOpen ? "primary" : ""}
          onClick={() => {
            if (!addOpen) setGroup(groupFilter ?? DEFAULT_GROUP);
            setAddOpen((o) => !o);
          }}
        >
          {addOpen ? "✕ 닫기" : "＋ 채널 추가"}
        </button>
        <button
          className={`sync-mini ${sync.status.state}`}
          onClick={() => void sync.syncNow()}
          disabled={sync.status.state === "syncing" || sync.status.state === "off"}
          title="기기 간 동기화 (즐겨찾기·그룹·시청 기록·이어보기·나중에 볼 영상)"
        >
          {sync.status.state === "ok" && `● 동기화됨 ${new Date(sync.status.at!).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} ↻`}
          {sync.status.state === "syncing" && "● 동기화 중…"}
          {sync.status.state === "idle" && "● 동기화 대기 ↻"}
          {sync.status.state === "error" && "● 동기화 실패 · 다시 시도 ↻"}
          {sync.status.state === "off" && "● 동기화 꺼짐"}
        </button>
        <form method="post" action="/api/logout" className="logout manage-logout">
          <button title="로그아웃">로그아웃</button>
        </form>
      </div>

      {addOpen && (
        <section className="panel">
          <form className="row wrap add-form" onSubmit={add}>
            <input
              className="grow"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="채널 URL 또는 @핸들 (예: @SBSNEWS)"
            />
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              {store.groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <button className="primary" disabled={busy || !input.trim()}>
              {busy ? "확인 중…" : "추가"}
            </button>
          </form>
          {error && <div className="error">{error}</div>}
          <p className="muted small">검색 탭에서 ★ 버튼으로도 바로 추가할 수 있습니다.</p>
        </section>
      )}

      <section className="panel">
        <h3>그룹</h3>
        <p className="muted small group-hint">그룹을 누르면 아래 채널 목록이 그 그룹만 보입니다.</p>
        <div className="row wrap">
          <button className={groupFilter == null ? "chip on" : "chip"} onClick={() => setGroupFilter(null)}>
            전체 ({store.favorites.length})
          </button>
          {store.groups.map((g) => (
            <span
              key={g}
              role="button"
              tabIndex={0}
              className={groupFilter === g ? "chip static pick on" : "chip static pick"}
              onClick={() => setGroupFilter(groupFilter === g ? null : g)}
              onKeyDown={(e) => e.key === "Enter" && setGroupFilter(groupFilter === g ? null : g)}
            >
              {g} ({store.favorites.filter((f) => f.group === g).length})
              {g !== DEFAULT_GROUP && (
                <button
                  className="x"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteGroup(g);
                  }}
                  title="그룹 삭제"
                  aria-label={`${g} 그룹 삭제`}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
        <form
          className="row group-form"
          onSubmit={(e) => {
            e.preventDefault();
            addGroup();
          }}
        >
          <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="새 그룹 이름" maxLength={20} />
          <button className="primary" disabled={!newGroup.trim()}>
            그룹 추가
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="row-between wrap list-head">
          <h3>
            즐겨찾는 채널{" "}
            {groupFilter ? (
              <>
                · {groupFilter} ({list.length}/{store.favorites.length})
              </>
            ) : (
              `(${store.favorites.length})`
            )}
          </h3>
          <div className="row list-tools">
            <select className="sort-select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="채널 정렬 기준">
              <option value="manual">기본 순서</option>
              <option value="name">이름순</option>
              <option value="name-desc">이름 역순</option>
              <option value="recent">최근 추가순</option>
              <option value="oldest">오래된 추가순</option>
              <option value="group">그룹순</option>
            </select>
            <input type="search" inputMode="search" enterKeyHint="search" lang="ko" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="채널 이름 필터" aria-label="채널 이름 필터" />
          </div>
        </div>
        {list.length === 0 ? (
          <p className="muted">{groupFilter || filter ? "조건에 맞는 채널이 없습니다." : "등록된 채널이 없습니다."}</p>
        ) : (
          <div className="channel-list">
            {list.map((f) => (
              <ChannelRow
                key={f.id}
                fav={f}
                groups={store.groups}
                onGroup={(g) => update(f.id, { group: g })}
                onRename={() => rename(f)}
                onMove={sort === "manual" ? (d) => move(f.id, d) : undefined}
                onRemove={() => {
                  if (confirm(`'${f.title}' 채널을 즐겨찾기에서 삭제할까요?`))
                    setStore((s) => ({ ...s, favorites: s.favorites.filter((x) => x.id !== f.id) }));
                }}
                onPlay={onPlay}
              />
            ))}
          </div>
        )}
      </section>

      <details className="panel fold">
        <summary>구독 가져오기 · 백업</summary>
        <div className="row wrap">
          <button onClick={() => csvRef.current?.click()}>구독 목록 CSV 가져오기 (Google Takeout)</button>
          <button onClick={exportJson} disabled={!store.favorites.length}>
            JSON 내보내기
          </button>
          <button onClick={() => jsonRef.current?.click()}>JSON 가져오기</button>
          <input ref={csvRef} type="file" accept=".csv" hidden onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
          <input ref={jsonRef} type="file" accept=".json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
        </div>
        <details className="muted small">
          <summary>구독 목록 CSV 받는 방법</summary>
          <ol>
            <li>takeout.google.com 접속 → "모두 선택 해제"</li>
            <li>"YouTube 및 YouTube Music"만 체크 → "모든 YouTube 데이터 포함" 클릭 → "구독정보"만 선택</li>
            <li>내보내기 생성 후 받은 zip의 <code>구독정보/subscriptions.csv</code> 파일을 위 버튼으로 선택</li>
          </ol>
        </details>
      </details>
    </div>
  );
}

function ChannelRow({
  fav,
  groups,
  onGroup,
  onRename,
  onMove,
  onRemove,
  onPlay,
}: {
  fav: Favorite;
  groups: string[];
  onGroup: (g: string) => void;
  onRename: () => void;
  onMove?: (d: -1 | 1) => void;
  onRemove: () => void;
  onPlay: (list: Video[], i: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [videos, setVideos] = useState<Video[] | null>(null);
  const more = useChannelMore(open ? fav.id : null);
  const list = useMemo(() => (videos && more.extra.length ? mergeVideos(videos, more.extra) : videos), [videos, more.extra]);

  async function toggle() {
    setOpen((o) => !o);
    if (!videos) {
      try {
        setVideos((await getJson<{ videos: Video[] }>(`/api/feed?ids=${fav.id}`)).videos);
      } catch {
        setVideos([]);
      }
    }
  }

  return (
    <div className="channel-block">
      <div className="channel-row manage-row">
        <div className="ch-id">
          {fav.thumbnail ? <img src={fav.thumbnail} alt="" /> : <span className="ph">{fav.title.slice(0, 1)}</span>}
          <div className="ch-name">
            <b>{fav.title}</b>
            {fav.handle && <span className="muted small">{fav.handle}</span>}
          </div>
        </div>
        <div className="ch-actions">
        <select value={fav.group} onChange={(e) => onGroup(e.target.value)}>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        {onMove && (
          <>
            <button onClick={() => onMove(-1)} title="위로" aria-label="위로">
              ↑
            </button>
            <button onClick={() => onMove(1)} title="아래로" aria-label="아래로">
              ↓
            </button>
          </>
        )}
        <button onClick={onRename}>이름 변경</button>
        <button onClick={toggle}>{open ? "접기" : "영상 보기"}</button>
        <a className="btn" href={`https://www.youtube.com/channel/${fav.id}`} target="_blank" rel="noreferrer">
          YouTube ↗
        </a>
        <button className="danger" onClick={onRemove}>
          삭제
        </button>
        </div>
      </div>
      {open && (
        <div className="channel-videos">
          {list == null ? (
            <p className="muted">불러오는 중…</p>
          ) : (
            <>
              <VideoGrid videos={list} onPlay={(i) => onPlay(list, i)} />
              <MoreButton more={more} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── 플레이어 ─────────────────────────
// YouTube IFrame Player API 사용: 끝나면 자동 다음, 백그라운드로 가면 재생 재시도

declare global {
  interface Window {
    YT?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApi: Promise<any> | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
function loadYT() {
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve) => {
    if (window.YT?.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => (ytApi = null);
    document.head.appendChild(s);
  });
  return ytApi;
}

const YT_PLAYING = 1;
const YT_PAUSED = 2;
const YT_ENDED = 0;

// ───────────────────────── 댓글 (읽기 전용, Data API) ─────────────────────────

type Cmt = {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  likes: number;
  publishedAt: string;
  edited?: boolean;
  replyCount?: number;
  replies?: Cmt[];
};
type CmtPage = { items: Cmt[]; nextPageToken: string | null };

const TS_RE = /(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:])/g;

/** 댓글 본문의 "3:15", "1:02:30"을 누르면 그 위치로 이동하는 버튼으로 바꿈 */
function CommentText({ text, onSeek }: { text: string; onSeek: (sec: number) => void }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TS_RE)) {
    const h = m[1] ? Number(m[1]) : 0, mi = Number(m[2]), se = Number(m[3]);
    if (m[1] && mi > 59) continue;
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const sec = h * 3600 + mi * 60 + se;
    out.push(
      <button key={at} className="cm-ts" onClick={(e) => (e.stopPropagation(), onSeek(sec))}>
        {m[0]}
      </button>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function CommentItem({ c, onSeek, reply }: { c: Cmt; onSeek: (sec: number) => void; reply?: boolean }) {
  const [open, setOpen] = useState(false);
  const [replies, setReplies] = useState<Cmt[]>(c.replies ?? []);
  const [showReplies, setShowReplies] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const long = c.text.length > 220 || c.text.split("\n").length > 5;
  const count = c.replyCount ?? 0;

  async function loadReplies(token?: string) {
    setBusy(true);
    setErr("");
    try {
      const d = await getJson<CmtPage>(`/api/comments?parent=${encodeURIComponent(c.id)}${token ? `&pageToken=${token}` : ""}`);
      setReplies((r) => (token ? [...r, ...d.items] : d.items));
      setNext(d.nextPageToken);
      setFullLoaded(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function toggleReplies() {
    const willShow = !showReplies;
    setShowReplies(willShow);
    if (willShow && !fullLoaded && replies.length < count) void loadReplies();
  }

  return (
    <div className={reply ? "cm reply" : "cm"}>
      {c.avatar ? <img className="cm-av" src={c.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="cm-av" />}
      <div className="cm-body">
        <div className="cm-head">
          <b>{c.author}</b>
          <span className="muted">
            {timeAgo(c.publishedAt)}
            {c.edited && " (수정됨)"}
          </span>
        </div>
        <div className={long && !open ? "cm-text clamp" : "cm-text"} onClick={() => long && setOpen((x) => !x)}>
          <CommentText text={c.text} onSeek={onSeek} />
        </div>
        {long && (
          <button className="cm-link" onClick={() => setOpen((x) => !x)}>
            {open ? "간략히" : "자세히 보기"}
          </button>
        )}
        <div className="cm-foot muted">
          {c.likes > 0 && <span>👍 {c.likes.toLocaleString()}</span>}
          {!reply && count > 0 && (
            <button className="cm-link" onClick={toggleReplies}>
              {showReplies ? "▴ 답글 숨기기" : `▾ 답글 ${count.toLocaleString()}개`}
            </button>
          )}
        </div>
        {showReplies && (
          <div className="cm-replies">
            {replies.map((r) => (
              <CommentItem key={r.id} c={r} onSeek={onSeek} reply />
            ))}
            {busy && <p className="muted small">불러오는 중…</p>}
            {err && <p className="muted small">{err}</p>}
            {!busy && next && (
              <button className="cm-link" onClick={() => void loadReplies(next)}>
                답글 더 보기
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** 플레이어 아래 댓글 영역 — 펼칠 때만 불러옴(1 unit/20개) */
function Comments({ videoId, onSeek }: { videoId: string; onSeek: (sec: number) => void }) {
  const [open, setOpen] = useState(false);
  const [order, setOrder] = useState<"relevance" | "time">("relevance");
  const [items, setItems] = useState<Cmt[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [err, setErr] = useState("");
  const reqId = useRef(0);

  async function load(o: typeof order, token?: string) {
    const my = ++reqId.current;
    setState("loading");
    setErr("");
    try {
      const d = await getJson<CmtPage>(`/api/comments?v=${videoId}&order=${o}${token ? `&pageToken=${token}` : ""}`);
      if (my !== reqId.current) return;
      setItems((x) => (token ? [...x, ...d.items] : d.items));
      setNext(d.nextPageToken);
      setState("done");
    } catch (e) {
      if (my !== reqId.current) return;
      setErr((e as Error).message);
      setState("error");
    }
  }
  function toggle() {
    const willOpen = !open;
    setOpen(willOpen);
    if (willOpen && state === "idle") void load(order);
  }
  function changeOrder(o: typeof order) {
    if (o === order) return;
    setOrder(o);
    setItems([]);
    setNext(null);
    void load(o);
  }

  return (
    <section className="cm-wrap">
      <button className="cm-toggle" onClick={toggle} aria-expanded={open}>
        <span>💬 댓글</span>
        <span className="muted small">{open ? "접기 ▴" : "펼치기 ▾"}</span>
      </button>
      {open && (
        <div className="cm-list">
          <div className="cm-sort">
            <button className={order === "relevance" ? "pill on" : "pill"} onClick={() => changeOrder("relevance")}>
              인기순
            </button>
            <button className={order === "time" ? "pill on" : "pill"} onClick={() => changeOrder("time")}>
              최신순
            </button>
          </div>
          {items.map((c) => (
            <CommentItem key={c.id} c={c} onSeek={onSeek} />
          ))}
          {state === "loading" && <p className="muted small center">불러오는 중…</p>}
          {state === "error" && (
            <p className="muted small center">
              {err}{" "}
              {!/꺼져|설정이 필요|할당량/.test(err) && (
                <button className="cm-link" onClick={() => void load(order, items.length ? next ?? undefined : undefined)}>
                  다시 시도
                </button>
              )}
            </p>
          )}
          {state === "done" && items.length === 0 && <p className="muted small center">아직 댓글이 없습니다.</p>}
          {state === "done" && next && (
            <button className="sub-btn" onClick={() => void load(order, next)}>
              댓글 더 보기
            </button>
          )}
          <a className="cm-link cm-yt" href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">
            YouTube에서 댓글 쓰기 ↗
          </a>
        </div>
      )}
    </section>
  );
}

type SummaryData = {
  source: "captions" | "description";
  lang: string;
  auto: boolean;
  keywords: string[];
  points: { t: number; text: string }[];
  sections: { t: number; text: string }[];
  chapters: { t: number; label: string }[];
  descPoints?: { t: number; text: string }[];
};

/** 영상 요약 — 자막(없으면 설명)에서 핵심 문장을 뽑아 보여줌. 열 때만 불러옴 */
// 같은 영상을 여러 번 열거나 다시 시도해도 요청은 하나로 합침 (중복 패널·과다 요청 방지)
const summaryCache = new Map<string, Promise<SummaryData>>();
function fetchSummary(videoId: string, force = false): Promise<SummaryData> {
  if (force) summaryCache.delete(videoId);
  let p = summaryCache.get(videoId);
  if (!p) {
    p = getJson<SummaryData>(`/api/summary?v=${videoId}`).catch((e) => {
      summaryCache.delete(videoId); // 실패는 캐시하지 않아 다시 시도 가능
      throw e;
    });
    summaryCache.set(videoId, p);
  }
  return p;
}

// 요약 시트는 화면에 하나만: 어떤 경로로든 Summary가 둘 이상 마운트되면
// 마지막에 마운트된 하나만 렌더링하고 나머지는 null을 반환한다.
// (v1~v3 인라인 패널 중복 재발 방지 — 2026-12-27)
let summarySeq = 0;
let summaryOwner = 0;
const summaryListeners = new Set<() => void>();

function Summary({
  videoId,
  title,
  onSeek,
  onClose,
}: {
  videoId: string;
  title: string;
  onSeek: (sec: number) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<"loading" | "done" | "error">("loading");
  // 데이터에 영상 id를 함께 저장해, 다른 영상으로 넘어간 뒤 이전 요약이 보이는 일을 구조적으로 막음
  const [data, setData] = useState<{ videoId: string; data: SummaryData } | null>(null);
  const [err, setErr] = useState("");
  const [tryNo, setTryNo] = useState(0);
  const myId = useRef(++summarySeq).current;
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    summaryOwner = myId;
    summaryListeners.forEach((f) => f());
    const l = () => force();
    summaryListeners.add(l);
    return () => {
      summaryListeners.delete(l);
      if (summaryOwner === myId) summaryOwner = 0;
    };
  }, [myId]);
  // 시간 표시를 누르면 시트를 닫고 그 위치로 이동 (영상이 시트 뒤에 가려지지 않게)
  const seekAndClose = (sec: number) => {
    onClose();
    onSeek(sec);
  };

  useEffect(() => {
    let alive = true;
    setState("loading");
    setData(null);
    setErr("");
    fetchSummary(videoId, tryNo > 0)
      .then((d) => alive && (setData({ videoId, data: d }), setState("done")))
      .catch((e) => alive && (setErr((e as Error).message), setState("error")));
    return () => {
      alive = false;
    };
  }, [videoId, tryNo]);

  // 소유권을 잃은 중복 마운트는 아무것도 그리지 않음
  if (summaryOwner !== 0 && summaryOwner !== myId) return null;

  // 플레이어 스크롤 흐름 안에 넣지 않고 body 포털의 고정 시트로 분리.
  // 인라인 패널(v1~v3)은 로딩→완료 높이 변화와 sticky 영상 아래 스크롤이 겹쳐
  // iPhone에서 패널이 여러 개로 겹쳐 보였다. 고정 시트는 그 경로 자체가 없다.
  return createPortal(
    <div className="sum-sheet-back" onClick={onClose}>
      <section
        className="sum-sheet sum-wrap"
        role="dialog"
        aria-label="영상 요약"
        data-video-id={videoId}
        data-app-version={APP_VERSION}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sum-sheet-head">
          <h3 className="sum-head">
            📝 영상 요약 <span className="muted small">v{APP_VERSION}</span>
          </h3>
          <button className="icon" onClick={onClose} aria-label="요약 닫기">
            ✕
          </button>
        </div>
        <p className="muted small sum-title">{title}</p>
      {state === "loading" && <p className="muted small">자막을 읽어 요약하는 중…</p>}
      {state === "error" && (
        <p className="muted small">
          {err}{" "}
          <button className="cm-link" onClick={() => setTryNo((n) => n + 1)}>
            다시 시도
          </button>
        </p>
      )}
      {state === "done" && data && data.videoId === videoId && (
        <>
          <p className="muted small sum-note">
            {data.data.source === "captions"
              ? `${data.data.auto ? "자동 생성 " : ""}자막(${data.data.lang})에서 핵심 문장을 뽑았어요. 문장은 자막 원문이라 어색할 수 있어요.`
              : "자막이 없어 영상 설명으로 정리했어요."}
          </p>
          {data.data.keywords.length > 0 && (
            <div className="sum-keys">
              {data.data.keywords.map((k) => (
                <span key={k} className="sum-key">
                  #{k}
                </span>
              ))}
            </div>
          )}
          <ul className="sum-points">
            {data.data.points.map((p, i) => (
              <li key={i}>
                {data.data.source === "captions" && (
                  <button className="cm-ts" onClick={() => seekAndClose(p.t)}>
                    {fmtTime(p.t)}
                  </button>
                )}{" "}
                {p.text}
              </li>
            ))}
          </ul>
          {data.data.descPoints && data.data.descPoints.length > 0 && (
            <>
              <h4 className="sum-sub">설명에서</h4>
              <ul className="sum-points">
                {data.data.descPoints.map((p, i) => (
                  <li key={i}>{p.text}</li>
                ))}
              </ul>
            </>
          )}
          {data.data.sections.length > 0 && (
            <>
              <h4 className="sum-sub">구간별 흐름</h4>
              <ul className="sum-points">
                {data.data.sections.map((p, i) => (
                  <li key={i}>
                    <button className="cm-ts" onClick={() => seekAndClose(p.t)}>
                      {fmtTime(p.t)}
                    </button>{" "}
                    {p.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.data.chapters.length > 0 && (
            <>
              <h4 className="sum-sub">챕터</h4>
              <div className="sum-chapters">
                {data.data.chapters.map((c, i) => (
                  <button key={i} className="pill" onClick={() => seekAndClose(c.t)}>
                    {fmtTime(c.t)} {c.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      </section>
    </div>,
    document.body,
  );
}

function Player({
  list,
  index,
	music = false,
  restored = false,
  favIds,
  onToggleFav,
  onNavigate,
  onClose,
  onFinished,
minimized,
onMinimize,
onExpand,
onQueueNext,
}: {
  list: Video[];
  index: number;
	music?: boolean;
  restored?: boolean;
  favIds: Set<string>;
  onToggleFav: (c: Channel) => void;
  onNavigate: (i: number) => void;
  onClose: () => void;
  onFinished: (id: string) => void;
  minimized: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onQueueNext: (v: Video) => void;
}) {
  const v = list[index];
  const hasPrev = index > 0;
  const hasNext = index < list.length - 1;
  const fav = !!v.channelId && favIds.has(v.channelId);

  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLElement>(null);
  const playerRef = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const loadedId = useRef(v.id);
  const wasPlaying = useRef(false);
  const [fallback, setFallback] = useState(false);
  const mainRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  // 📥 VidBox에 저장: 서버(/api/vidbox)가 VidBox 보관함으로 보냄. 키가 없으면 VidBox를 새 탭으로 열어 직접 저장
  const [vbBusy, setVbBusy] = useState(false);
  const [vbMsg, setVbMsg] = useState<string | null>(null);
  function flashVb(msg: string) {
    setVbMsg(msg);
    setTimeout(() => setVbMsg(null), 2600);
  }
  async function saveToVidbox() {
    let t = 0;
    try {
      t = Math.floor(playerRef.current?.getCurrentTime?.() ?? 0);
    } catch {
      /* ignore */
    }
    if (t < 10) t = 0; // 처음 몇 초는 처음부터 보기로
    setVbBusy(true);
    try {
      const res = await fetch("/api/vidbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: v.id, t, folder: "MyTube" }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) flashVb(`${d.message ?? "✅ VidBox에 저장했습니다"}${t ? ` (${fmtTime(t)}부터)` : ""}`);
      else if (d.code === "NO_KEY") {
        const yt = `https://www.youtube.com/watch?v=${v.id}${t ? `&t=${t}s` : ""}`;
        window.open(`https://vidbox-beta.vercel.app/?url=${encodeURIComponent(yt)}`, "_blank", "noopener");
        flashVb("VidBox를 열었습니다. ☆를 눌러 저장하세요");
      } else flashVb(`⚠️ ${d.error ?? "VidBox에 저장하지 못했습니다."}`);
    } catch {
      flashVb("⚠️ VidBox에 저장하지 못했습니다.");
    } finally {
      setVbBusy(false);
    }
  }
  // 아이폰 등에서 소리 있는 자동 재생이 막히면 음소거로 재생 시작 → '소리 켜기' 버튼 표시
  const [mutedStart, setMutedStart] = useState(false);
  // 자동재생이 막혔거나 복원된 플레이어: 화면 전체가 탭 한 번으로 재생되는 버튼이 됨.
  // iOS는 제스처 없는 소리 있는 재생을 막지만, 이 탭 자체가 제스처라 바로 소리와 함께 재생됨.
  const [needsTap, setNeedsTap] = useState(restored);
  const returnedAt = useRef(0); // 포그라운드 복귀 시각 (복귀 직후 자동 일시정지를 사용자 정지로 오인 방지)
  // 탭 재생 워치독: cue 상태(start 위치 지정)에 playVideo만 보내면 라이브/DVR에서
  // 버퍼링 스피너에 걸린 채 시작되지 않는 경우가 있어(2027-01-01 실기기),
  // 탭 시 loadVideoById로 새로 로드하고, 그래도 안 돌면 한 번 더 로드한 뒤
  // 탭 버튼을 다시 띄운다(✕로 닫으면 iframe을 직접 눌러 재생 가능).
  const tapWatchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapAttempt = useRef(0);
  function loadForTap(withStart: boolean) {
    const p = playerRef.current;
    if (!p?.loadVideoById) return false;
    let start = 0;
    if (withStart && !music) {
      try {
        start = Math.max(resumeAt(loadedId.current) || 0, Math.floor(p.getCurrentTime?.() ?? 0));
      } catch { /* ignore */ }
    }
    try {
      p.unMute?.();
      p.setVolume?.(100);
      if (start > 0) p.loadVideoById({ videoId: loadedId.current, startSeconds: start });
      else p.loadVideoById({ videoId: loadedId.current });
      return true;
    } catch {
      return false;
    }
  }
  function armTapWatchdog() {
    if (tapWatchdog.current) clearTimeout(tapWatchdog.current);
    tapWatchdog.current = setTimeout(() => {
      let st: number | undefined;
      try { st = playerRef.current?.getPlayerState?.(); } catch { /* ignore */ }
      if (st === YT_PLAYING) { tapAttempt.current = 0; return; }
      if (tapAttempt.current === 0) {
        // 첫 로드가 버퍼링에 걸림: 라이브면 시작 위치 없이(라이브 엣지), 아니면 같은 위치로 다시 로드
        tapAttempt.current = 1;
        let isLive = false;
        try { isLive = !!playerRef.current?.getVideoData?.()?.isLive; } catch { /* ignore */ }
        if (loadForTap(!isLive)) { armTapWatchdog(); return; }
      }
      // 그래도 안 돌면 탭 버튼을 다시 띄움 (다시 탭하거나 ✕ 후 iframe 직접 탭)
      tapAttempt.current = 0;
      if (wasPlaying.current) setNeedsTap(true);
    }, 4000);
  }
  function tapToPlay() {
    wasPlaying.current = true;
    tapAttempt.current = 0;
    if (!loadForTap(true)) {
      // 플레이어 준비 전 탭: 오버레이를 유지한 채 잠시 뒤 다시 시도
      setTimeout(() => { if (wasPlaying.current) tapToPlay(); }, 600);
      return;
    }
    setNeedsTap(false);
    setMutedStart(false);
    armTapWatchdog();
  }
  const kickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function ensurePlaying() {
    if (kickTimer.current) clearTimeout(kickTimer.current);
    kickTimer.current = setTimeout(() => {
      const p = playerRef.current;
      try {
        const st = p?.getPlayerState?.();
        // -1: 시작 전, 5: 대기(썸네일) → 자동 재생이 막힌 상태
        // 재생 요청만 다시 보냄. 음소거 전환은 시간으로 추측하지 않고(느린 로딩을 '막힘'으로 오인해 소리가 꺼지던 문제)
        // 브라우저가 실제로 막았을 때 YouTube가 보내는 onAutoplayBlocked 신호에서만 함
        if (st === -1 || st === 5) p.playVideo?.();
      } catch {
        /* ignore */
      }
    }, 900);
    // 그래도 안 돌면(onAutoplayBlocked 신호가 안 오는 경우 포함) 탭 버튼을 띄움.
    // 버퍼링(3)은 로딩 중이라 제외.
    setTimeout(() => {
      try {
        const st = playerRef.current?.getPlayerState?.();
        if (st === -1 || st === 5 || st === YT_PAUSED) setNeedsTap(true);
      } catch { /* ignore */ }
    }, 2000);
  }
  function unmute() {
    try {
      playerRef.current?.unMute?.();
      playerRef.current?.setVolume?.(100);
      if (playerRef.current?.getPlayerState?.() !== YT_PLAYING) playerRef.current?.playVideo?.();
    } catch {
      /* ignore */
    }
    setMutedStart(false);
  }
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<null | "bg" | "tv" | "summary">(null);
  // 영상이 바뀌면 열린 패널(요약 포함)을 닫아 이전 영상 요약이 남지 않게 함
  useEffect(() => {
    setPanel(null);
    setExpanded(false);
  }, [v.id]);
  const [platform, setPlatform] = useState<"ios" | "android" | "desktop">("desktop");
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    setPlatform(ios ? "ios" : /Android/.test(ua) ? "android" : "desktop");
  }, []);
  const [autoNext, setAutoNext] = useState(() => {
    try {
      return localStorage.getItem("mytube:autoNext") !== "0";
    } catch {
      return true;
    }
  });
  const [repeat, setRepeat] = useState<0 | 1 | 2>(() => {
		try {
			const v = Number(localStorage.getItem("mytube:repeat"));
			return v === 1 || v === 2 ? v : 0;
		} catch {
			return 0;
		}
	});
	function cycleRepeat() {
		const next = ((repeat + 1) % 3) as 0 | 1 | 2;
		setRepeat(next);
		try { localStorage.setItem("mytube:repeat", String(next)); } catch { /* ignore */ }
	}
	const [rate, setRate] = useState(() => {
    try { return Number(localStorage.getItem("mytube:rate")) || 1; } catch { return 1; }
  });
  const rateRef = useRef(rate);
  rateRef.current = rate;
  function cycleRate() {
    const rates = [1, 1.25, 1.5, 1.75, 2, 0.75];
    const next = rates[(rates.indexOf(rate) + 1) % rates.length] ?? 1;
    setRate(next);
    try { localStorage.setItem("mytube:rate", String(next)); } catch { /* ignore */ }
    try { playerRef.current?.setPlaybackRate?.(next); } catch { /* ignore */ }
  }
  const [sleepMin, setSleepMin] = useState(0);
  const sleepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cycleSleep() {
    const opts = [0, 15, 30, 60];
    const next = opts[(opts.indexOf(sleepMin) + 1) % opts.length] ?? 0;
    setSleepMin(next);
    if (sleepTimer.current) clearTimeout(sleepTimer.current);
    if (next > 0) {
      sleepTimer.current = setTimeout(() => {
        wasPlaying.current = false;
        try { playerRef.current?.pauseVideo?.(); } catch { /* ignore */ }
        setSleepMin(0);
        flashVb("🌙 수면 타이머로 재생을 멈췄어요");
      }, next * 60 * 1000);
      flashVb(`🌙 ${next}분 뒤 재생이 멈춰요`);
    }
  }
  useEffect(() => () => { if (sleepTimer.current) clearTimeout(sleepTimer.current); }, []);
  // 🎧 백그라운드 모드: 거의 무음인 오디오 세션을 유지해 화면을 꺼도 재생이 이어지게 함 (기본 ON)
  const [bgMode, setBgMode] = useState(() => {
    try {
      return localStorage.getItem("mytube:bgMode") !== "0";
    } catch {
      return true;
    }
  });
  const bgRef = useRef(bgMode);
  bgRef.current = bgMode;
  const keepAlive = useRef<AudioContext | null>(null);
  const silentAudio = useRef<HTMLAudioElement | null>(null);
  // iOS는 페이지 안에 재생 중인 미디어 요소가 있어야 차·이어폰 버튼을 이 페이지로 보냄 (YouTube iframe이 가져가면 다음 곡이 무시됨)
  function startSilentAudio() {
    try {
      if (!silentAudio.current) {
        const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=");
        a.loop = true;
        a.volume = 0.01;
        silentAudio.current = a;
      }
      if (silentAudio.current.paused) void silentAudio.current.play().catch(() => {});
    } catch { /* ignore */ }
  }
  function stopSilentAudio() {
    try { silentAudio.current?.pause(); } catch { /* ignore */ }
  }
  function startKeepAlive() {
    try {
      if (!keepAlive.current) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 20;
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        keepAlive.current = ctx;
      }
      if (keepAlive.current.state === "suspended") void keepAlive.current.resume();
    } catch { /* ignore */ }
  }
  function stopKeepAlive() {
    try {
      if (keepAlive.current?.state === "running") void keepAlive.current.suspend();
    } catch { /* ignore */ }
  }
  function toggleBg() {
    const next = !bgMode;
    setBgMode(next);
    bgRef.current = next;
    try { localStorage.setItem("mytube:bgMode", next ? "1" : "0"); } catch { /* ignore */ }
    if (!next) stopKeepAlive();
    flashVb(next ? "🎧 백그라운드 모드 ON — 화면을 꺼도 재생을 유지해요" : "백그라운드 모드 OFF");
  }
  const errStreak = useRef(0);
  const latest = useRef({ index, list, autoNext: autoNext || music, repeat, onNavigate, onFinished });
  latest.current = { index, list, autoNext: autoNext || music, repeat, onNavigate, onFinished };
  const [resumeFrom, setResumeFrom] = useState<number | null>(() => (music ? null : resumeAt(v.id) || null));

  /** 닫기 전에 위치를 먼저 저장해야 피드의 '이어보기'에 바로 반영됨 */
  function close() {
    savePos();
    onClose();
  }
  const closeRef = useRef(close);
  closeRef.current = close;

  // 아래로 끌어내려 닫기: 상단바 또는 (맨 위까지 스크롤된 상태의) 영상 아래 영역에서 아래로 드래그
  // ※ 영상 위의 터치는 YouTube 플레이어(iframe)가 받기 때문에 여기서 감지할 수 없음
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const d = { startY: 0, startX: 0, dy: 0, t0: 0, active: false, decided: false };
    const scrolledUp = (target: HTMLElement) => {
      if (root.scrollTop > 0) return true;
      const sc = target.closest(".pv-info, .pv-main, .pv-next") as HTMLElement | null;
      return !!sc && sc.scrollTop > 0 && getComputedStyle(sc).overflowY !== "visible";
    };
    // 플레이어 전체에 transform을 걸면 iOS가 스크롤 타일을 다시 그리지 못해
    // 요약 패널 같은 내용이 여러 개로 겹쳐 보인다 (2026-12-27 v2에서도 재발).
    // 끌어내리기 시각 효과(transform/opacity)는 쓰지 않고 거리만 재서 닫는다.
    const reset = () => {
      root.style.transition = "";
      root.style.transform = "";
      root.style.opacity = "";
    };
    const onStart = (e: TouchEvent) => {
      const t = e.target as HTMLElement;
      // 버튼 줄(가로 스크롤)도 허용: 가로 움직임이면 아래에서 드래그를 포기하고 원래 스크롤로 넘김
      d.active = e.touches.length === 1 && !t.closest("select, input") && !scrolledUp(t);
      d.decided = false;
      d.dy = 0;
      d.startY = e.touches[0].clientY;
      d.startX = e.touches[0].clientX;
      d.t0 = Date.now();
    };
    const onMove = (e: TouchEvent) => {
      if (!d.active) return;
      const y = e.touches[0].clientY - d.startY;
      const x = e.touches[0].clientX - d.startX;
      if (!d.decided) {
        if (Math.abs(y) < 8 && Math.abs(x) < 8) return;
        d.decided = true;
        if (y <= 0 || Math.abs(x) > Math.abs(y)) {
          d.active = false; // 위로 스크롤·가로 스와이프는 원래 동작대로
          return;
        }
      }
      e.preventDefault();
      d.dy = Math.max(0, y);
    };
    const onEnd = () => {
      if (!d.active || !d.decided) return;
      d.active = false;
      const speed = d.dy / Math.max(1, Date.now() - d.t0); // px/ms
      if (d.dy > 120 || (d.dy > 60 && speed > 0.35)) closeRef.current();
      else reset();
    };
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onEnd);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  /** 현재 영상의 재생 위치 저장 (notify=false: 서버 동기화 생략) */
  function savePos(notify = true) {
    if (music) return; // 음악 탭 재생은 이어보기 위치를 저장하지 않음
    try {
      const p = playerRef.current;
      const t = p?.getCurrentTime?.();
      const d = p?.getDuration?.();
      if (typeof t === "number" && typeof d === "number") {
        saveProgress(loadedId.current, t, d, notify);
        if (notify && d > 0 && t >= d - 15) latest.current.onFinished(loadedId.current);
      }
    } catch {
      /* ignore */
    }
  }

  // 플레이어는 한 번만 만들고, 영상이 바뀌면 loadVideoById 로 교체 (백그라운드 연속 재생에 유리)
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => !playerRef.current && setFallback(true), 8000);
    loadYT().then((YT) => {
      if (cancelled || !wrapRef.current) return;
      const el = document.createElement("div");
      wrapRef.current.appendChild(el);
      playerRef.current = new YT.Player(el, {
        host: "https://www.youtube-nocookie.com",
        videoId: loadedId.current,
        playerVars: {
          autoplay: restored ? 0 : 1, rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3,
          ...(!music && resumeAt(loadedId.current) ? { start: resumeAt(loadedId.current) } : {}),
        },
        events: {
          // 브라우저(아이폰 등)가 소리 있는 자동 재생을 실제로 막았을 때만: 음소거로 재생 + '소리 켜기' 버튼
          onAutoplayBlocked: () => {
            try {
              playerRef.current?.mute?.();
              playerRef.current?.playVideo?.();
            } catch {
              /* ignore */
            }
            setMutedStart(true);
          },
          onReady: () => {
            try {
              playerRef.current?.setPlaybackRate?.(rateRef.current);
              if (!restored) playerRef.current?.playVideo?.();
            } catch {
              /* ignore */
            }
            if (!restored) ensurePlaying();
          },
          onError: (e: { data: number }) => {
            // 100 삭제·비공개, 101·150 임베드 금지 → 안내 후 다음 곡, 연속 3개면 멈춤
            if (![100, 101, 150].includes(e.data)) return;
            errStreak.current += 1;
            const c = latest.current;
            if (errStreak.current >= 3 || c.index >= c.list.length - 1) {
              flashVb("⚠️ 재생할 수 없는 영상이에요");
              return;
            }
            flashVb("⚠️ 재생 불가 영상이라 다음으로 넘어가요");
            setTimeout(() => c.onNavigate(c.index + 1), 600);
          },
          onStateChange: (e: { data: number }) => {
            if (e.data === YT_PLAYING) { setNeedsTap(false); tapAttempt.current = 0; if (tapWatchdog.current) clearTimeout(tapWatchdog.current); if (!playerRef.current?.isMuted?.()) setMutedStart(false); }
            setIsPlaying(e.data === YT_PLAYING || (e.data === YT_ENDED && latest.current.autoNext));
            if (e.data === YT_PAUSED || e.data === YT_ENDED) savePos();
            // 전체화면 → 일반 화면으로 줄일 때 생기는 자동 일시정지는 다시 재생
            // (아이폰 전체화면은 기본 플레이어라 종료 신호가 없어, 직전의 화면 크기 변화·회전·전체화면 변경으로 판단)
            if (
              e.data === YT_PAUSED &&
              wasPlaying.current &&
              !document.hidden &&
              Date.now() - layoutChangedAt.current < 2000
            ) {
              setTimeout(() => {
                try {
                  playerRef.current?.playVideo?.();
                } catch {
                  /* ignore */
                }
              }, 150);
              return;
            }
            if (e.data === YT_PLAYING) {
              errStreak.current = 0;
              wasPlaying.current = true;
              try { playerRef.current?.setPlaybackRate?.(rateRef.current); } catch { /* ignore */ }
            }
            else if (e.data === YT_PAUSED && !document.hidden && Date.now() - returnedAt.current > 2000) wasPlaying.current = false;
            else if (e.data === YT_ENDED) {
              wasPlaying.current = false;
              latest.current.onFinished(loadedId.current);
              const c = latest.current;
              if (c.repeat === 2) {
					playerRef.current?.seekTo?.(0, true);
					playerRef.current?.playVideo?.();
					wasPlaying.current = true;
				} else if (c.autoNext && c.index < c.list.length - 1) c.onNavigate(c.index + 1);
				else if (c.repeat === 1 && c.list.length && c.index >= c.list.length - 1) c.onNavigate(0);
            }
          },
        },
      });
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      savePos();
      linkStart = null; // 링크 시작 위치는 이번 재생에만
      try {
        playerRef.current?.destroy?.();
      } catch {
        /* ignore */
      }
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    setExpanded(false);
    scrollRef.current?.scrollTo({ top: 0 });
    mainRef.current?.scrollTo({ top: 0 });
    infoRef.current?.scrollTo({ top: 0 });
    nextRef.current?.scrollTo({ top: 0 });
    const start = music ? 0 : resumeAt(v.id);
    setResumeFrom(start || null);
    if (v.id === loadedId.current) return;
    savePos(); // 이전 영상 위치 저장
    loadedId.current = v.id;
    try {
      playerRef.current?.loadVideoById?.({ videoId: v.id, startSeconds: start });
      ensurePlaying();
    } catch {
      /* ignore */
    }
  }, [v.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 화면 크기·회전·전체화면 변화 시각 기록 (전체화면 종료 직후 자동 일시정지 판별용)
  const layoutChangedAt = useRef(0);
  useEffect(() => {
    const mark = () => (layoutChangedAt.current = Date.now());
    const vv = window.visualViewport;
    window.addEventListener("resize", mark);
    window.addEventListener("orientationchange", mark);
    document.addEventListener("fullscreenchange", mark);
    document.addEventListener("webkitfullscreenchange", mark);
    vv?.addEventListener("resize", mark);
    return () => {
      window.removeEventListener("resize", mark);
      window.removeEventListener("orientationchange", mark);
      document.removeEventListener("fullscreenchange", mark);
      document.removeEventListener("webkitfullscreenchange", mark);
      vv?.removeEventListener("resize", mark);
    };
  }, []);

  // 재생 중 5초마다 + 화면을 벗어날 때 위치 저장
  useEffect(() => {
    const iv = setInterval(() => {
      if (playerRef.current?.getPlayerState?.() === YT_PLAYING) savePos(false);
    }, 5000);
    const onHide = () => document.hidden && savePos();
    document.addEventListener("visibilitychange", onHide);
    const onPageHide = () => savePos();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    if (resumeFrom == null) return;
    const t = setTimeout(() => setResumeFrom(null), 7000);
    return () => clearTimeout(t);
  }, [resumeFrom]);

  function restart() {
    try {
      playerRef.current?.seekTo?.(0, true);
    } catch {
      /* ignore */
    }
    saveProgress(loadedId.current, 0, getProgress(loadedId.current)?.d ?? 1);
    setResumeFrom(null);
  }

  // 재생 중에는 화면이 자동으로 꺼지지 않게 유지 (Screen Wake Lock API)
  const [isPlaying, setIsPlaying] = useState(false);
  useEffect(() => {
    if (!isPlaying || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        const l = await navigator.wakeLock.request("screen");
        if (cancelled) void l.release();
        else lock = l;
      } catch {
        /* 저전력 모드 등으로 거부될 수 있음 */
      }
    };
    void acquire();
    // 다른 앱에 다녀오면 잠금이 풀리므로 다시 요청
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release().catch(() => {});
    };
  }, [isPlaying]);

  // 🎧 백그라운드 모드면 재생 중에만 오디오 세션을 유지
  useEffect(() => {
    if (isPlaying) startSilentAudio();
    else stopSilentAudio();
    if (bgMode && isPlaying) startKeepAlive();
    else stopKeepAlive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgMode, isPlaying]);
  // 잠금 화면·제어 센터·이어폰 버튼으로 재생/일시정지/이전·다음 (Media Session) — 이전·다음은 항상 등록하고 목록 끝에서는 반대쪽으로 순환
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: v.title,
        artist: v.channelTitle || "MyTube",
        album: "MyTube",
        artwork: v.thumbnail ? [{ src: v.thumbnail, sizes: "320x180", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
      const ms = navigator.mediaSession;
      ms.setActionHandler("play", () => {
        wasPlaying.current = true;
        try { playerRef.current?.playVideo?.(); } catch { /* ignore */ }
      });
      ms.setActionHandler("pause", () => {
        wasPlaying.current = false;
        try { playerRef.current?.pauseVideo?.(); } catch { /* ignore */ }
      });
      ms.setActionHandler("previoustrack", () => onNavigate(index > 0 ? index - 1 : list.length - 1));
      ms.setActionHandler("nexttrack", () => onNavigate(index < list.length - 1 ? index + 1 : 0));
      ms.setActionHandler("seekbackward", (d) => seekTo(Math.max(0, (playerRef.current?.getCurrentTime?.() ?? 0) - (d.seekOffset || 10))));
      ms.setActionHandler("seekforward", (d) => seekTo((playerRef.current?.getCurrentTime?.() ?? 0) + (d.seekOffset || 10)));
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.id, v.title, v.channelTitle, v.thumbnail, isPlaying, index, list.length]);
  // 화면이 꺼지거나 다른 앱으로 전환되면 YouTube가 일시정지하므로 재생을 다시 시도.
  // 돌아왔을 때(visible/pageshow)도 다시 시도한다 — 기존 코드는 숨겨질 때만 시도해서
  // 닫았다 열면 멈춘 채로 남아 있었다.
  useEffect(() => {
    const resumeOnReturn = () => {
      if (!wasPlaying.current) return;
      returnedAt.current = Date.now();
      [0, 300, 900].forEach((ms) =>
        setTimeout(() => {
          try {
            const p = playerRef.current;
            if (p?.getPlayerState?.() !== YT_PLAYING) p?.playVideo?.();
          } catch { /* ignore */ }
        }, ms),
      );
      // iOS가 제스처 없이 막으면 탭 한 번 버튼으로 전환
      setTimeout(() => {
        try {
          const st = playerRef.current?.getPlayerState?.();
          if (wasPlaying.current && (st === -1 || st === 5 || st === YT_PAUSED)) setNeedsTap(true);
        } catch { /* ignore */ }
      }, 1600);
    };
    const onVis = () => {
      if (!document.hidden) { resumeOnReturn(); return; }
      if (!wasPlaying.current) return;
      if (bgRef.current) startKeepAlive();
      (bgRef.current ? [150, 700, 1600, 3000, 5000, 9000, 14000, 20000, 30000] : [150, 700, 1600]).forEach((ms) =>
        setTimeout(() => {
          try {
            const p = playerRef.current;
            if (p?.getPlayerState?.() !== YT_PLAYING) p?.playVideo?.();
          } catch {
            /* ignore */
          }
        }, ms),
      );
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", resumeOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pageshow", resumeOnReturn);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight" && e.shiftKey && hasNext) onNavigate(index + 1);
      else if (e.key === "ArrowLeft" && e.shiftKey && hasPrev) onNavigate(index - 1);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [index, hasNext, hasPrev, onClose, onNavigate]);

  function toggleAuto() {
    setAutoNext((a) => {
      try {
        localStorage.setItem("mytube:autoNext", a ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !a;
    });
  }

  // 현재 재생 위치부터 YouTube 앱(설치돼 있으면 앱, 아니면 웹)에서 이어보기 → 앱의 전송 버튼으로 TV 연결
  function openInYouTubeAt(e: React.MouseEvent<HTMLAnchorElement>) {
    let t = 0;
    try {
      t = Math.floor(playerRef.current?.getCurrentTime?.() ?? 0);
      playerRef.current?.pauseVideo?.();
    } catch {
      /* ignore */
    }
    wasPlaying.current = false;
    e.currentTarget.href = `https://www.youtube.com/watch?v=${v.id}${t > 5 ? `&t=${t}s` : ""}`;
  }

  // 같은 영상을 지금 위치부터 Brave 브라우저에서 열기 (Brave는 잠금 화면 백그라운드 재생 지원)
  function openInBrave(e: React.MouseEvent<HTMLAnchorElement>) {
    let t = 0;
    try {
      t = Math.floor(playerRef.current?.getCurrentTime?.() ?? 0);
      playerRef.current?.pauseVideo?.();
    } catch {
      /* ignore */
    }
    wasPlaying.current = false;
    savePos();
    const url = `${location.origin}/?v=${v.id}&t=${t}&title=${encodeURIComponent(v.title.slice(0, 80))}`;
    e.currentTarget.href = `brave://open-url?url=${encodeURIComponent(url)}`;
  }

  /** 댓글의 시간 표시를 누르면 해당 위치로 이동 후 재생 */
  function seekTo(sec: number) {
    const p = playerRef.current;
    try {
      p?.seekTo?.(sec, true);
      p?.playVideo?.();
    } catch {
      /* ignore */
    }
    wrapRef.current?.parentElement?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  const upNext = list.slice(index + 1, index + 31);
  const nextList = (
    <>
      <h3>다음 영상 {upNext.length > 0 && <span className="muted small">({list.length - index - 1})</span>}</h3>
      {upNext.length === 0 ? (
        <p className="muted small">마지막 영상입니다.</p>
      ) : (
        upNext.map((n, i) => (
          <div key={n.id + i} className="next-wrap">
            <button className="next-row" onClick={() => onNavigate(index + 1 + i)}>
              <span className="nthumb">
                <Thumb src={n.thumbnail} small />
                <ProgressBar id={n.id} />
              </span>
              <span className="ntext">
                <span className="ntitle">{n.title}</span>
                <span className="meta">
                  {n.channelTitle}
                  {n.publishedAt && ` · ${timeAgo(n.publishedAt)}`}
                </span>
              </span>
            </button>
            {i > 0 && (
              <button className="queue-btn" onClick={() => onQueueNext(n)} title="바로 다음에 재생">
                ⏭ 다음
              </button>
            )}
          </div>
        ))
      )}
    </>
  );

  return (
    <div className={minimized ? "pv mini" : "pv"} ref={scrollRef} role="dialog" aria-label={v.title}>
      <div className="pv-bar">
        <button className="icon" onClick={onMinimize} aria-label="작게 보기">
          ⌄
        </button>
        <span className="muted small">
          {index + 1} / {list.length} · v{APP_VERSION}
        </span>
        <button className="icon" onClick={close} aria-label="닫기">
          ✕
        </button>
      </div>

      <div className="pv-body">
        <div className="pv-main" ref={mainRef}>
          <div className="pv-frame">
            {fallback ? (
              <iframe
                key={v.id}
                src={embedUrl(v.id)}
                title={v.title}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            ) : (
              <div ref={wrapRef} className="pv-host" />
            )}
            {mutedStart && !minimized && (
              <button className="unmute-btn" onClick={unmute}>
                🔇 눌러서 소리 켜기
              </button>
            )}
            {minimized && (
              <button className="mini-tap" aria-label="크게 보기" onClick={onExpand} />
            )}
            {needsTap && (
              <>
                <button className="tap-play" onClick={tapToPlay} aria-label="눌러서 이어서 재생">
                  ▶ 눌러서 이어서 재생
                </button>
                <button className="tap-play-x" onClick={() => { setNeedsTap(false); wasPlaying.current = false; }} aria-label="재생 버튼 닫기">
                  ✕
                </button>
              </>
            )}
          </div>

          {resumeFrom != null && (
            <div className="resume-bar">
              <span>⏯ {fmtTime(resumeFrom)}부터 이어서 재생</span>
              <button className="pill" onClick={restart}>
                처음부터
              </button>
            </div>
          )}
          <div className="pv-info" ref={infoRef} key={v.id} data-video-id={v.id}>
            <h2 className={expanded ? "pv-title open" : "pv-title"} onClick={() => setExpanded((x) => !x)}>
              {v.title}
            </h2>
            <div className="meta">
              {v.channelTitle}
              {v.publishedAt && ` · ${timeAgo(v.publishedAt)}`}
            </div>

            <div className="pv-actions">
              {v.channelId && (
                <button
                  className={fav ? "pill on" : "pill"}
                  onClick={() => onToggleFav({ id: v.channelId, title: v.channelTitle })}
                >
                  {fav ? "★ 즐겨찾기됨" : "☆ 즐겨찾기"}
                </button>
              )}
              <LaterPill v={v} />
              <button className="pill" disabled={vbBusy} onClick={() => void saveToVidbox()}>
                {vbBusy ? "저장 중…" : "📥 VidBox"}
              </button>
              <button
                className={panel === "summary" ? "pill on" : "pill"}
                onClick={() => setPanel((x) => (x === "summary" ? null : "summary"))}
              >
                📝 요약
              </button>
              <button className="pill" disabled={!hasPrev} onClick={() => onNavigate(index - 1)}>
                ⏮ 이전
              </button>
              <button className="pill" disabled={!hasNext} onClick={() => onNavigate(index + 1)}>
                다음 ⏭
              </button>
              <button className={autoNext ? "pill on" : "pill"} onClick={toggleAuto}>
                자동 다음 {autoNext ? "ON" : "OFF"}
              </button>
              <button className={repeat ? "pill on" : "pill"} onClick={cycleRepeat}>
				🔁 반복 {repeat === 0 ? "OFF" : repeat === 1 ? "전체" : "한 곡"}
			</button>
			<button className={rate !== 1 ? "pill on" : "pill"} onClick={cycleRate}>
                배속 {rate}x
              </button>
              <button className={sleepMin ? "pill on" : "pill"} onClick={cycleSleep}>
                🌙 {sleepMin ? `${sleepMin}분` : "수면 타이머"}
              </button>
              <button className={panel === "tv" ? "pill on" : "pill"} onClick={() => setPanel((x) => (x === "tv" ? null : "tv"))}>
                📺 TV로 보기
              </button>
              <button className={bgMode ? "pill on" : "pill"} onClick={toggleBg}>
              🎧 백그라운드 {bgMode ? "ON" : "OFF"}
            </button>
            {platform === "ios" && (<a className="pill" href="brave://open-url" onClick={openInBrave}>🦁 Brave로 이어 듣기</a>)}
            <button className={panel === "bg" ? "pill on" : "pill"} onClick={() => setPanel((x) => (x === "bg" ? null : "bg"))}>
                백그라운드 방법
              </button>
              <a className="pill" href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer">
                YouTube ↗
              </a>
            </div>

            {panel === "tv" && (
              <div className="pv-help">
                <b>TV로 보기</b>
                <div className="tv-opt good">
                  <div className="tv-head">
                    <span className="tag good">추천 · 광고 적음</span> 화면 미러링
                  </div>
                  <span className="muted small">MyTube 화면을 그대로 TV에 비추는 방식이라 광고 수준이 지금 앱과 같습니다.</span>
                  <ul>
                    {platform === "ios" && (
                      <>
                        <li>
                          <b>AirPlay TV</b>(애플TV, AirPlay 지원 삼성·LG TV): 영상 전체화면 → <b>AirPlay</b> 아이콘 → TV 선택
                        </li>
                        <li>
                          <b>크롬캐스트:</b> 아이폰은 웹에서 크롬캐스트로 바로 보낼 수 없습니다(애플 정책). 크롬캐스트에 미러링 수신 앱(예:
                          Replica)을 설치하면 아이폰 <b>화면 미러링</b>으로 비출 수 있습니다.
                        </li>
                      </>
                    )}
                    {platform === "android" && (
                      <li>
                        빠른 설정 → <b>화면 전송/스마트뷰</b> → 크롬캐스트 선택 → MyTube에서 재생(전체화면 권장)
                      </li>
                    )}
                    {platform === "desktop" && (
                      <li>
                        크롬 메뉴 ⋮ → <b>전송…</b> → 소스에서 <b>탭 전송</b> → 크롬캐스트 선택 → 영상 전체화면
                      </li>
                    )}
                    <li>TV와 기기가 같은 와이파이에 있어야 하며, 기기 화면이 켜져 있어야 계속 재생됩니다.</li>
                  </ul>
                </div>
                <div className="tv-opt">
                  <div className="tv-head">
                    <span className="tag warn">광고 나올 수 있음</span> YouTube 앱으로 전송
                  </div>
                  <span className="muted small">
                    화질이 가장 좋고 휴대폰을 꺼도 되지만, YouTube 앱·TV가 직접 재생하므로 Premium이 아니면 광고가 나옵니다.
                  </span>
                  <a className="sub-btn" href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer" onClick={openInYouTubeAt}>
                    YouTube 앱에서 이어보기 (지금 위치부터) ↗
                  </a>
                  <span className="muted small">앱이 열리면 위쪽의 전송 아이콘 → 크롬캐스트/TV 선택</span>
                </div>
              </div>
            )}

            {panel === "bg" && (
              <div className="pv-help">
                <b>백그라운드 재생 방법</b>
                {platform === "ios" && (
                  <div className="tv-opt good">
                    <div className="tv-head">
                      <span className="tag good">추천 · 잠금 화면에서도 재생</span> Brave 브라우저
                    </div>
                    <a className="sub-btn brave-btn" href="brave://open-url" onClick={openInBrave}>
                      🦁 Brave에서 지금 위치부터 이어 듣기
                    </a>
                    <ol className="small">
                      <li>App Store에서 Brave 설치(처음 한 번)</li>
                      <li>
                        Brave 설정 → 미디어 → <b>백그라운드 오디오 사용</b> 켜기
                      </li>
                      <li>위 버튼 → (처음엔 비밀번호 입력) → 같은 영상이 이어서 재생 → 화면을 잠가도 계속 재생</li>
                    </ol>
                    <span className="muted small">
                      즐겨찾기·이어보기는 동기화되어 Brave에서도 그대로 보입니다. YouTube 정책 변경으로 언제든 막힐 수 있습니다.
                    </span>
                  </div>
                )}
                <ul>
                  {platform === "ios" ? (
                    <>
                      <li>
                        <b>Safari에서는 작은 창(PiP)으로 계속 보기:</b> 영상 재생 → 오른쪽 아래 <b>전체화면</b> 버튼 → 전체화면 <b>왼쪽 위 PiP 버튼</b>(⧉,
                        닫기 ✕ 옆) → 홈으로 나가거나 다른 앱을 써도 작은 창으로 계속 재생됩니다.
                      </li>
                      <li>
                        <b>더 간단히(자동 PiP):</b> 전체화면으로 재생 중에 <b>홈으로 쓸어 올리기만</b> 해도 자동으로 작은 창이 됩니다.
                        (설정 → 일반 → PIP 모드 → <b>자동으로 PIP 시작</b> 켜짐 필요, 기본값 켜짐)
                      </li>
                      <li>작은 창은 손가락으로 화면 가장자리로 밀면 숨겨지고 소리만 계속 나옵니다.</li>
                      <li>PiP 없이 화면을 바로 잠그면 재생이 멈춥니다.</li>
                    </>
                  ) : (
                    <li>화면이 꺼지거나 다른 앱으로 전환되면 앱이 자동으로 다시 재생을 시도합니다. 멈추면 알림창의 ▶를 누르세요.</li>
                  )}
                  <li>
                    TV로 보시려면 <b>📺 TV로 보기</b>의 화면 미러링을 이용하세요.
                  </li>
                </ul>
              </div>
            )}

            <Comments key={v.id} videoId={v.id} onSeek={seekTo} />
            <div className="pv-next-mobile">{nextList}</div>
          </div>
        </div>

        {vbMsg && <div className="toast">{vbMsg}</div>}
        {/* 휴대폰: 플레이어(.pv) 하나만 스크롤 / 태블릿·PC: 왼쪽·오른쪽 열이 각각 스크롤.
            실제로 스크롤되는 영역의 버튼만 나타난다 */}
        <ToTop target={scrollRef} className="in-player" />
        <ToTop target={mainRef} className="in-player" />
        <ToTop target={nextRef} className="in-player" />
        <aside className="pv-next" ref={nextRef}>{nextList}</aside>
      </div>
      {/* 요약은 인라인 패널이 아니라 body 포털 고정 시트 (Summary 내부에서 포털 렌더링) */}
      {panel === "summary" && !minimized && (
        <Summary key={v.id} videoId={v.id} title={v.title} onSeek={seekTo} onClose={() => setPanel(null)} />
      )}
      {minimized && (
        <div className="mini-bar" onClick={onExpand}>
          <button className="mini-title" onClick={onExpand}>
            <b>{v.title}</b>
            <small>{v.channelTitle}</small>
          </button>
          <button
            className="icon"
            aria-label={isPlaying ? "일시정지" : "재생"}
            onClick={(e) => {
              e.stopPropagation();
              try {
                if (isPlaying) { wasPlaying.current = false; playerRef.current?.pauseVideo?.(); }
                else { wasPlaying.current = true; playerRef.current?.playVideo?.(); }
              } catch { /* ignore */ }
            }}
          >
            {isPlaying ? "⏸" : "▶"}
          </button>
          <button className="icon" aria-label="크게 보기" onClick={onExpand}>⌃</button>
          <button className="icon" aria-label="닫기" onClick={(e) => { e.stopPropagation(); close(); }}>✕</button>
        </div>
      )}
    </div>
  );
}
