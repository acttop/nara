"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  PLAYERS,
  PLAYER_KEYS,
  playerSearchUrl,
  playerUrl,
  type Player,
  formatDuration,
  type Country,
  type Entity,
  type MusicItem,
} from "@/lib/music";
import { mergeDocs, normalizeCode, type Playlist, type SyncDoc } from "@/lib/playlists";
import { SEED_PLAYLISTS } from "@/lib/seed-playlists";
import s from "./music.module.css";

type Sort = "relevance" | "newest" | "oldest" | "title";
type View = "search" | "library";
type Tab = Entity | "lyrics";
interface LyricsCandidate {
  title: string;
  artist: string;
  geniusUrl: string;
}
interface Page {
  heading: string;
  items: MusicItem[];
  missing?: LyricsCandidate[]; // 가사 검색에서 Apple Music과 연결하지 못한 후보
  lyrics?: boolean;
  retriedWith?: string | null; // 가사 검색이 0건이라 줄여서 다시 찾은 검색어
}

const ENTITY_TABS: { value: Tab; label: string }[] = [
  { value: "song", label: "곡" },
  { value: "album", label: "앨범" },
  { value: "musicArtist", label: "아티스트" },
  { value: "lyrics", label: "가사" },
];
const COUNTRY_LABEL: Record<Country, string> = { kr: "한국", us: "미국", jp: "일본", gb: "영국" };
// Apple Music 계정 국가(링크의 국가 경로). 검색 카탈로그 국가와 별개라 더 많은 국가를 둔다
const STOREFRONT_LABEL: Record<string, string> = { ...COUNTRY_LABEL, in: "인도" };
const SORT_LABEL: Record<Sort, string> = { relevance: "관련도순", newest: "최신순", oldest: "오래된 순", title: "제목순" };
const PRESETS = ["아이유", "NewJeans", "비 오는 날", "드라이브", "재즈 피아노", "90년대 발라드"];

const LS_PLAYLISTS = "music.playlists.v1";
const LS_RECENT = "music.recent.v1";
const LS_SYNC = "music.sync.v1";
const LS_PLAYER = "music.player.v1"; // ▶ 버튼으로 열 음악 앱 (기기별 설정)
const LS_STOREFRONT = "music.storefront.v1"; // Apple Music 계정 국가 (링크의 /kr/ 부분)
const LS_DELETED = "music.deleted.v1";
const LS_APPLE_SAVE = "music.appleSave.v1"; // 애플뮤직 저장 요청 상태 (플레이리스트별)
const LS_SEEDED = "music.seeded.v1"; // 기본 제공 플레이리스트를 이미 합쳤는지 (삭제 후 되살아남 방지)

// 애플뮤직 저장 요청: 버튼을 누르면 현재 플레이리스트 곡 목록 스냅샷이 서버 큐(/api/apple-save)에
// 등록되고, Muse가 주기 확인으로 Apple Music에 같은 이름의 플레이리스트를 만든 뒤 완료 표시한다.
interface AppleSaveReq {
  id: string;
  playlistId: string;
  name: string;
  trackCount: number;
  status: "pending" | "processing" | "done" | "failed" | "cancelled";
  appleUrl?: string;
  excluded?: string[];
  note?: string;
  createdAt: number;
}
// 기본 플레이리스트는 고정 ID로 만들어 여러 기기에서 동기화해도 중복되지 않게 한다
const defaultPlaylist = (): Playlist => ({ id: "default", name: "즐겨 듣는 곡", note: "", tracks: [], updatedAt: 0 });

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 저장 불가 환경(시크릿 모드 등)은 무시 */
  }
}
const uid = () => Math.random().toString(36).slice(2, 10);
const year = (d?: string) => (d ? d.slice(0, 4) : "");
const isTrack = (it: MusicItem) => it.type === "song" || it.type === "video";

/* ── 아이콘 (인라인 SVG) ───────────────────────── */
const Icon = ({ d, size = 20, fill = false }: { d: string; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"}
    strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const I = {
  search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM21 21l-4.3-4.3",
  play: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  plus: "M12 5v14M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
  back: "M15 18l-6-6 6-6",
  filter: "M4 6h16M7 12h10M10 18h4",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  note: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chevron: "M9 6l6 6-6 6",
};

export default function MusicScreen() {
  const [view, setView] = useState<View>("search");
  // 검색
  const [term, setTerm] = useState("");
  const [entity, setEntity] = useState<Tab>("song");
  const country: string = "kr"; // 검색 카탈로그는 한국으로 고정 (한글 제목). 재생 링크 국가는 storefront 설정
  const [page, setPage] = useState<Page | null>(null);
  const [history, setHistory] = useState<Page[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // 필터
  const [showFilters, setShowFilters] = useState(false);
  const [genre, setGenre] = useState("");
  const [fromYear, setFromYear] = useState("");
  const [toYear, setToYear] = useState("");
  const [hideExplicit, setHideExplicit] = useState(false);
  const [sort, setSort] = useState<Sort>("relevance");
  // 플레이리스트
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [player, setPlayer] = useState<Player>("apple");
  const [storefront, setStorefront] = useState<string>("kr");
  const [toast, setToast] = useState("");
  const [appleSaves, setAppleSaves] = useState<AppleSaveReq[]>([]);
  const [appleSaving, setAppleSaving] = useState(false);
  const [removedTrack, setRemovedTrack] = useState<{ playlistId: string; track: MusicItem; index: number } | null>(null);
  // 미리듣기
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<MusicItem | null>(null);
  const [paused, setPaused] = useState(true);
  const [progress, setProgress] = useState(0);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2000);
  }, []);

  useEffect(() => {
    const pls = load<Playlist[]>(LS_PLAYLISTS, []);
    let initial = pls.length ? pls : [defaultPlaylist()];
    // 기본 제공 플레이리스트 3개는 처음 한 번만 합친다 (이미 있거나 지운 경우 제외)
    if (!load<boolean>(LS_SEEDED, false)) {
      const deletedMap = load<Record<string, number>>(LS_DELETED, {});
      const add = SEED_PLAYLISTS.filter((s) => !initial.some((p) => p.id === s.id) && !deletedMap[s.id]);
      if (add.length) initial = [...initial, ...add.map((s) => ({ ...s, updatedAt: Date.now() }))];
      save(LS_SEEDED, true);
    }
    setPlaylists(initial);
    setActiveId(initial[0].id);
    setRecent(load<string[]>(LS_RECENT, []));
    const savedPlayer = load<string>(LS_PLAYER, "apple");
    if (savedPlayer in PLAYERS) setPlayer(savedPlayer as Player);
    const savedStorefront = load<string>(LS_STOREFRONT, "kr");
    if (savedStorefront in STOREFRONT_LABEL) setStorefront(savedStorefront);
    setDeleted(load<Record<string, number>>(LS_DELETED, {}));
    setSyncCode(load<string>(LS_SYNC, ""));
    const saves = load<AppleSaveReq[]>(LS_APPLE_SAVE, []);
    setAppleSaves(saves);
    // 대기 중이던 요청이 완료됐는지 서버에서 확인
    saves.filter((r) => r.status === "pending" || r.status === "processing").forEach((r) => refreshAppleSave(r.id));
    loadedRef.current = true;
  }, []);
  useEffect(() => {
    if (playlists.length) save(LS_PLAYLISTS, playlists);
  }, [playlists]);
  useEffect(() => {
    if (!removedTrack) return;
    const timer = window.setTimeout(() => setRemovedTrack(null), 6000);
    return () => window.clearTimeout(timer);
  }, [removedTrack]);
  // 애플뮤직 저장 대기/처리 중이면 10초마다 완료 여부 확인 (새로고침 없이 상태 반영)
  const applePendingKey = appleSaves
    .filter((r) => r.status === "pending" || r.status === "processing")
    .map((r) => r.id)
    .join(",");
  useEffect(() => {
    if (!applePendingKey) return;
    const ids = applePendingKey.split(",");
    const timer = window.setInterval(() => ids.forEach((id) => refreshAppleSave(id)), 10000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applePendingKey]);

  /* ── 기기 간 동기화 ─────────────────────────── */
  const [syncCode, setSyncCode] = useState("");
  const [deleted, setDeleted] = useState<Record<string, number>>({});
  const [codeInput, setCodeInput] = useState("");
  const [syncState, setSyncState] = useState<"idle" | "syncing" | "ok" | "error">("idle");
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const [syncMsg, setSyncMsg] = useState("");
  const loadedRef = useRef(false);
  const remoteApplyRef = useRef(false); // 서버 결과를 반영하는 중에는 다시 업로드하지 않음
  const docRef = useRef<SyncDoc>({ playlists: [], deleted: {} });
  docRef.current = { playlists, deleted };
  useEffect(() => {
    if (loadedRef.current) save(LS_DELETED, deleted);
  }, [deleted]);

  const applyDoc = useCallback((doc: SyncDoc) => {
    remoteApplyRef.current = true;
    const pls = doc.playlists.length ? doc.playlists : [defaultPlaylist()];
    setPlaylists(pls);
    setDeleted(doc.deleted ?? {});
    setActiveId((cur) => (pls.some((p) => p.id === cur) ? cur : pls[0].id));
  }, []);

  const pushSync = useCallback(
    async (code: string) => {
      setSyncState("syncing");
      try {
        const res = await fetch("/api/sync", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, doc: docRef.current }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.message ?? "동기화에 실패했습니다.");
        applyDoc(body.doc);
        setSyncState("ok");
        setSyncedAt(Date.now());
        setSyncMsg("");
      } catch (e) {
        setSyncState("error");
        setSyncMsg(e instanceof Error ? e.message : "동기화에 실패했습니다.");
      }
    },
    [applyDoc],
  );

  // 연결된 상태에서 플레이리스트가 바뀌면 1.5초 뒤 업로드 (첫 로드 시에도 한 번 실행되어 최신본을 받아옴)
  useEffect(() => {
    if (!loadedRef.current || !syncCode) return;
    if (remoteApplyRef.current) {
      remoteApplyRef.current = false;
      return;
    }
    const t = window.setTimeout(() => pushSync(syncCode), 1500);
    return () => window.clearTimeout(t);
  }, [playlists, deleted, syncCode, pushSync]);

  // 앱으로 돌아오면 서버 최신본과 병합
  useEffect(() => {
    if (!syncCode) return;
    const onVisible = () => document.visibilityState === "visible" && pushSync(syncCode);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [syncCode, pushSync]);

  async function createSync() {
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message);
      setSyncCode(body.code);
      save(LS_SYNC, body.code);
      flash("동기화 코드를 만들었습니다");
    } catch {
      flash("동기화 코드를 만들 수 없습니다");
    }
  }
  async function connectSync() {
    const code = normalizeCode(codeInput);
    setSyncState("syncing");
    try {
      const res = await fetch(`/api/sync?code=${encodeURIComponent(code)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message ?? "연결할 수 없습니다.");
      if (!body.doc) throw new Error("이 코드로 저장된 플레이리스트가 없습니다. 코드를 확인해주세요.");
      // 이 기기의 기본 플레이리스트가 비어 있으면 서버 쪽을 그대로 따른다
      const local = { ...docRef.current, playlists: docRef.current.playlists.filter((p) => p.tracks.length || p.id !== "default") };
      applyDoc(mergeDocs(body.doc, local));
      setSyncCode(code);
      save(LS_SYNC, code);
      setCodeInput("");
      setSyncState("ok");
      setSyncedAt(Date.now());
      flash("다른 기기와 연결했습니다");
    } catch (e) {
      setSyncState("error");
      setSyncMsg(e instanceof Error ? e.message : "연결할 수 없습니다.");
    }
  }
  function disconnectSync() {
    setSyncCode("");
    save(LS_SYNC, "");
    setSyncState("idle");
    setSyncedAt(null);
  }

  /* ── 검색 ───────────────────────────────────── */
  async function call(params: Record<string, string>, heading: string, drill: boolean, api = "/api/music") {
    setLoading(true);
    setError("");
    try {
      const sf: Record<string, string> = (player === "apple" || player === "appleSearch") && storefront !== country ? { storefront } : {};
      const res = await fetch(`${api}?${new URLSearchParams({ country, ...sf, ...params })}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message ?? "검색에 실패했습니다.");
      setHistory((h) => (drill && page ? [...h, page] : []));
      setPage({ heading, items: body.items ?? [], missing: body.missing, retriedWith: body.retriedWith, lyrics: api === "/api/lyrics" });
      setGenre("");
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "검색에 실패했습니다.");
    } finally {
      setLoading(false);
    }
  }

  function search(nextTerm = term, nextEntity = entity) {
    const t = nextTerm.trim();
    if (!t) return;
    setTerm(t);
    setView("search");
    const nextRecent = [t, ...recent.filter((r) => r !== t)].slice(0, 6);
    setRecent(nextRecent);
    save(LS_RECENT, nextRecent);
    (document.activeElement as HTMLElement | null)?.blur(); // 휴대폰 키보드 닫기
    if (nextEntity === "lyrics") call({ q: t }, `가사 “${t}”`, false, "/api/lyrics");
    else call({ mode: "search", term: t, entity: nextEntity, limit: "100" }, `“${t}”`, false);
  }
  const openArtist = (it: MusicItem) =>
    it.artistId && call({ mode: "lookup", id: String(it.artistId), entity: "song" }, `${it.artist} 인기곡`, true);
  const openAlbum = (it: MusicItem) =>
    it.albumId && call({ mode: "lookup", id: String(it.albumId), entity: "song" }, it.album ?? "앨범", true);
  function goBack() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setPage(prev);
  }

  const items = useMemo(() => page?.items ?? [], [page]);
  const genres = useMemo(() => {
    const m = new Map<string, number>();
    items.forEach((i) => i.genre && m.set(i.genre, (m.get(i.genre) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [items]);
  const activeFilters =
    (sort !== "relevance" ? 1 : 0) + (fromYear || toYear ? 1 : 0) + (genre ? 1 : 0) + (hideExplicit ? 1 : 0);

  const visible = useMemo(() => {
    const list = items.filter((i) => {
      if (genre && i.genre !== genre) return false;
      const y = Number(year(i.releaseDate));
      if (fromYear && y && y < Number(fromYear)) return false;
      if (toYear && y && y > Number(toYear)) return false;
      if (hideExplicit && i.explicit) return false;
      return true;
    });
    const by: Record<Sort, ((a: MusicItem, b: MusicItem) => number) | null> = {
      relevance: null,
      newest: (a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""),
      oldest: (a, b) => (a.releaseDate ?? "9").localeCompare(b.releaseDate ?? "9"),
      title: (a, b) => a.title.localeCompare(b.title, "ko"),
    };
    return by[sort] ? [...list].sort(by[sort]!) : list;
  }, [items, genre, fromYear, toYear, hideExplicit, sort]);

  function resetFilters() {
    setGenre("");
    setFromYear("");
    setToYear("");
    setHideExplicit(false);
    setSort("relevance");
  }

  /* ── 미리듣기 ───────────────────────────────── */
  function togglePlay(it: MusicItem) {
    const a = audioRef.current;
    if (!a || !it.previewUrl) return;
    if (playing?.id === it.id) {
      if (a.paused) a.play().catch(() => flash("미리듣기를 재생할 수 없습니다"));
      else a.pause();
      return;
    }
    a.src = it.previewUrl;
    setPlaying(it);
    setProgress(0);
    a.play().catch(() => flash("미리듣기를 재생할 수 없습니다"));
  }
  function stopPreview() {
    audioRef.current?.pause();
    setPlaying(null);
  }
  const isPlaying = (it: MusicItem) => playing?.id === it.id && !paused;

  /* ── 플레이리스트 ───────────────────────────── */
  const active = playlists.find((p) => p.id === activeId);
  const inActive = useMemo(() => new Set(active?.tracks.map((t) => t.id)), [active]);
  const updateActive = (fn: (p: Playlist) => Playlist) =>
    setPlaylists((ps) => ps.map((p) => (p.id === activeId ? { ...fn(p), updatedAt: Date.now() } : p)));

  function toggleInPlaylist(it: MusicItem) {
    if (!active) return;
    if (inActive.has(it.id)) {
      updateActive((p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== it.id) }));
      flash(`“${active.name}”에서 뺐습니다`);
    } else {
      updateActive((p) => ({ ...p, tracks: [...p.tracks, it] }));
      flash(`“${active.name}”에 담았습니다`);
    }
  }
  function newPlaylist() {
    const p: Playlist = { id: uid(), name: `플레이리스트 ${playlists.length + 1}`, note: "", tracks: [], updatedAt: Date.now() };
    setPlaylists((ps) => [...ps, p]);
    setActiveId(p.id);
    setEditing(true);
  }
  function deletePlaylist() {
    const rest = playlists.filter((p) => p.id !== activeId);
    setDeleted((d) => ({ ...d, [activeId]: Date.now() }));
    const next = rest.length ? rest : [{ ...defaultPlaylist(), id: uid(), updatedAt: Date.now() }];
    setPlaylists(next);
    setActiveId(next[0].id);
    setConfirmDelete(false);
    setEditing(false);
  }
  function move(idx: number, dir: -1 | 1) {
    updateActive((p) => {
      const t = [...p.tracks];
      const j = idx + dir;
      if (j < 0 || j >= t.length) return p;
      [t[idx], t[j]] = [t[j], t[idx]];
      return { ...p, tracks: t };
    });
  }
  function removeTrack(idx: number) {
    if (!active) return;
    const track = active.tracks[idx];
    if (!track) return;
    setRemovedTrack({ playlistId: active.id, track, index: idx });
    updateActive((p) => ({ ...p, tracks: p.tracks.filter((_, j) => j !== idx) }));
  }
  function undoRemoveTrack() {
    if (!removedTrack) return;
    const { playlistId, track, index } = removedTrack;
    setPlaylists((cur) =>
      cur.map((p) => {
        if (p.id !== playlistId) return p;
        const tracks = [...p.tracks];
        tracks.splice(Math.min(index, tracks.length), 0, track);
        return { ...p, tracks, updatedAt: Date.now() };
      }),
    );
    setRemovedTrack(null);
  }
  const appleReq = active ? appleSaves.find((r) => r.playlistId === active.id && r.status !== "cancelled") : undefined;
  function storeAppleSaves(next: AppleSaveReq[]) {
    setAppleSaves(next);
    save(LS_APPLE_SAVE, next);
  }
  async function refreshAppleSave(id: string) {
    try {
      const res = await fetch(`/api/apple-save?id=${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const body = await res.json();
      if (!body?.request) return;
      setAppleSaves((cur) => {
        const next = cur.map((r) => (r.id === id ? { ...r, ...body.request } : r));
        save(LS_APPLE_SAVE, next);
        return next;
      });
    } catch {
      /* 오프라인이면 다음에 다시 확인 */
    }
  }
  async function saveToApple() {
    if (!active || !active.tracks.length || appleSaving) return;
    if (appleReq?.status === "pending" || appleReq?.status === "processing") return;
    setAppleSaving(true);
    try {
      const res = await fetch("/api/apple-save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playlistId: active.id,
          name: active.name,
          tracks: active.tracks.slice(0, 100).map((x) => ({ title: x.title, artist: x.artist, album: x.album ?? "", appleId: x.id })),
          // 이미 저장한 적 있으면 그 플레이리스트를 업데이트 (중복 생성 방지)
          ...(appleReq?.appleUrl ? { existingAppleUrl: appleReq.appleUrl } : {}),
        }),
      });
      const body = await res.json();
      if (!res.ok || !body?.request) throw new Error(body?.message ?? "저장 요청에 실패했습니다.");
      storeAppleSaves([...appleSaves.filter((r) => r.playlistId !== active.id), body.request]);
      flash(appleReq?.appleUrl ? "애플뮤직 업데이트 요청했어요. 새 곡만 추가해요" : "애플뮤직 저장 요청했어요. 보통 1분 안에 시작해요");
    } catch (e) {
      flash(e instanceof Error ? e.message : "저장 요청에 실패했습니다.");
    } finally {
      setAppleSaving(false);
    }
  }
  async function cancelAppleSave() {
    if (!appleReq) return;
    try {
      await fetch("/api/apple-save", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: appleReq.id, status: "cancelled" }),
      });
    } catch {
      /* 서버 취소 실패해도 화면에서는 지운다 */
    }
    storeAppleSaves(appleSaves.filter((r) => r.id !== appleReq.id));
    flash("애플뮤직 저장 요청을 취소했어요");
  }
  async function copyList() {
    if (!active) return;
    const text = active.tracks.map((t, i) => `${i + 1}. ${t.title} - ${t.artist}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${active.name}\n${text}`);
      flash("곡 목록을 복사했습니다");
    } catch {
      flash("복사할 수 없는 환경입니다");
    }
  }
  function exportJson() {
    const blob = new Blob([JSON.stringify(playlists, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "my-playlists.json";
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function importJson(file: File) {
    file.text().then((txt) => {
      try {
        const data = JSON.parse(txt) as Playlist[];
        if (!Array.isArray(data)) throw new Error();
        const fixed = data.filter((p) => p && Array.isArray(p.tracks)).map((p) => ({ ...p, id: uid(), updatedAt: Date.now() }));
        setPlaylists((ps) => [...ps, ...fixed]);
        flash(`${fixed.length}개 플레이리스트를 가져왔습니다`);
      } catch {
        flash("올바른 플레이리스트 파일이 아닙니다");
      }
    });
  }
  const totalMin = Math.round((active?.tracks ?? []).reduce((a, t) => a + (t.durationMs ?? 0), 0) / 60000);

  /* ── 공통 UI 조각 ───────────────────────────── */
  const art = (it: MusicItem, small?: boolean) => (
    <button
      className={small ? `${s.art} ${s.artSm}` : s.art}
      onClick={() => togglePlay(it)}
      disabled={!it.previewUrl}
      aria-label={`${it.title} 30초 미리듣기`}
      title="30초 미리듣기"
    >
      {it.artwork ? <img src={it.artwork} alt="" loading="lazy" /> : <Icon d={I.note} size={small ? 16 : 22} />}
      {it.previewUrl && (
        <span className={isPlaying(it) ? `${s.artBadge} ${s.artBadgeOn}` : s.artBadge}>
          <Icon d={isPlaying(it) ? I.pause : I.play} size={small ? 10 : 12} fill />
        </span>
      )}
    </button>
  );
  const playerLabel = PLAYERS[player].label;
  const isApple = player === "apple" || player === "appleSearch";
  const linkCountry = isApple ? storefront : country;
  const appleOnlyMissing = (it: MusicItem) => player === "apple" && !!it.unavailable;
  const playInApp = (it: MusicItem) => {
    const href = playerUrl(player, it, country, storefront);
    return href ? (
      <a className={s.amBtn} href={href} target="_blank" rel="noreferrer" aria-label={`${it.title} ${playerLabel}에서 재생`}>
        <Icon d={I.play} size={16} fill />
      </a>
    ) : null;
  };
  function choosePlayer(p: Player) {
    setPlayer(p);
    save(LS_PLAYER, p);
    flash(`재생 앱: ${PLAYERS[p].label}`);
  }
  function chooseStorefront(c: string) {
    setStorefront(c);
    save(LS_STOREFRONT, c);
    flash(`Apple Music 계정 국가: ${STOREFRONT_LABEL[c]}`);
  }
  const chip = (key: string, on: boolean, onClick: () => void, children: ReactNode) => (
    <button key={key} className={on ? `${s.chip} ${s.chipOn}` : s.chip} onClick={onClick}>{children}</button>
  );

  const metaLine = (it: MusicItem) =>
    [it.type === "album" || it.type === "artist" ? null : it.artist, year(it.releaseDate), formatDuration(it.durationMs), it.trackCount ? `${it.trackCount}곡` : null]
      .filter(Boolean)
      .join(" · ");

  return (
    <div className={s.page}>
      <audio
        ref={audioRef}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onEnded={() => setPaused(true)}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 30))}
      />

      <header className={s.top}>
        <div className={s.topInner}>
          <h1 className={s.logo}>음악 찾기</h1>
          <form
            className={s.searchBox}
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <Icon d={I.search} size={18} />
            <input
              id="music-term"
              type="search"
              enterKeyHint="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={entity === "lyrics" ? "기억나는 가사 한 구절" : "곡, 아티스트, 분위기 검색"}
              aria-label="검색어"
            />
            {term && (
              <button type="button" className={s.clear} onClick={() => setTerm("")} aria-label="검색어 지우기">
                <Icon d={I.x} size={14} />
              </button>
            )}
          </form>
          <div className={s.segment} role="tablist">
            {ENTITY_TABS.map((t) => (
              <button
                key={t.value}
                role="tab"
                aria-selected={entity === t.value}
                className={entity === t.value ? s.segOn : undefined}
                onClick={() => {
                  setEntity(t.value);
                  if (term.trim()) search(term, t.value);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className={s.main}>
        {/* ── 검색 결과 ── */}
        <section className={s.results} data-hidden-mobile={view !== "search"}>
          {!page && !loading && !error && (
            <div className={s.welcome}>
              <h2>무엇을 듣고 싶으세요?</h2>
              <p className={s.muted}>{recent.length ? "최근 검색" : "이렇게 찾아보세요"}</p>
              <div className={s.chips}>
                {(recent.length ? recent : PRESETS).map((r) => (
                  chip(r, false, () => search(r), r)
                ))}
              </div>
              <ul className={s.tips}>
                <li><span className={s.tipIcon}><Icon d={I.play} size={12} fill /></span>빨간 버튼은 {playerLabel}에서 재생 <span className={s.tipLink}>(내 플레이리스트 › 재생 앱에서 변경)</span></li>
                <li><span className={s.tipIconGhost}><Icon d={I.play} size={10} fill /></span>앨범 커버를 누르면 30초 미리듣기</li>
                <li><span className={s.tipIconGhost}><Icon d={I.plus} size={12} /></span>+ 를 누르면 내 플레이리스트에 담기</li>
              </ul>
            </div>
          )}

          {page && (
            <div className={s.resultsHead}>
              {history.length > 0 && (
                <button className={s.back} onClick={goBack} aria-label="이전 결과로">
                  <Icon d={I.back} size={20} />
                </button>
              )}
              <h2>{page.heading}</h2>
              <span className={s.count}>{visible.length}</span>
              <button
                className={activeFilters ? `${s.filterBtn} ${s.filterOn}` : s.filterBtn}
                onClick={() => setShowFilters((v) => !v)}
                aria-expanded={showFilters}
              >
                <Icon d={I.filter} size={16} />
                필터{activeFilters ? ` ${activeFilters}` : ""}
              </button>
            </div>
          )}

          {page?.retriedWith && !loading && (
            <p className={s.retryNote}>전체 구절로는 찾지 못해 “{page.retriedWith}”(으)로 다시 찾았습니다.</p>
          )}

          {page && showFilters && (
            <div className={s.filters}>
              <div className={s.fRow}>
                <span className={s.fLabel}>정렬</span>
                <div className={s.chips}>
                  {(Object.keys(SORT_LABEL) as Sort[]).map((k) => (
                    chip(k, sort === k, () => setSort(k), SORT_LABEL[k])
                  ))}
                </div>
              </div>
              {genres.length > 1 && (
                <div className={s.fRow}>
                  <span className={s.fLabel}>장르</span>
                  <div className={s.chips}>
                    {genres.map(([g]) => (
                      chip(g, genre === g, () => setGenre(genre === g ? "" : g), g)
                    ))}
                  </div>
                </div>
              )}
              <div className={s.fRow}>
                <span className={s.fLabel}>발매연도</span>
                <div className={s.years}>
                  <input id="f-from" inputMode="numeric" value={fromYear} onChange={(e) => setFromYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="부터" aria-label="시작 연도" />
                  <span>–</span>
                  <input id="f-to" inputMode="numeric" value={toYear} onChange={(e) => setToYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="까지" aria-label="끝 연도" />
                </div>
              </div>
              <div className={s.fFoot}>
                <label className={s.check}>
                  <input id="f-explicit" type="checkbox" checked={hideExplicit} onChange={(e) => setHideExplicit(e.target.checked)} />
                  19금 곡 숨기기
                </label>
                {activeFilters > 0 && <button className={s.textLink} onClick={resetFilters}>초기화</button>}
              </div>
            </div>
          )}

          {loading && <div className={s.loading}>검색 중…</div>}
          {error && <div className={s.error}>{error}</div>}

          {page && !loading && (
            <ul className={s.list}>
              {visible.map((it) => {
                const drill = it.type === "album" ? () => openAlbum(it) : it.type === "artist" ? () => openArtist(it) : null;
                return (
                  <li key={`${it.type}-${it.id}`} className={appleOnlyMissing(it) ? `${s.row} ${s.dim}` : s.row}>
                    {it.type === "artist" ? (
                      <span className={`${s.art} ${s.artRound}`}>{it.title.slice(0, 1)}</span>
                    ) : (
                      art(it)
                    )}
                    <div className={s.info} onClick={drill ?? undefined} role={drill ? "button" : undefined}>
                      <div className={s.title}>
                        {it.title}
                        {it.explicit && <span className={s.badge}>19</span>}
                      </div>
                      <div className={s.sub}>
                        {appleOnlyMissing(it) ? `${STOREFRONT_LABEL[storefront] ?? ""} Apple Music 미제공` : metaLine(it) || it.genre}
                      </div>
                    </div>
                    <div className={s.actions}>
                      {appleOnlyMissing(it) ? null : drill ? (
                        <span className={s.chev}><Icon d={I.chevron} size={18} /></span>
                      ) : (
                        <>
                          <button
                            className={inActive.has(it.id) ? `${s.addBtn} ${s.added}` : s.addBtn}
                            onClick={() => toggleInPlaylist(it)}
                            aria-label={inActive.has(it.id) ? "플레이리스트에서 빼기" : "플레이리스트에 담기"}
                          >
                            <Icon d={inActive.has(it.id) ? I.check : I.plus} size={18} />
                          </button>
                          {playInApp(it)}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {page?.lyrics && !loading && !!page.missing?.length && (
            <div className={s.missing}>
              <p className={s.muted}>
                {player === "apple" ? "Apple Music에서 찾지 못한 후보 (Genius 가사 보기)" : `그 밖의 후보 (${playerLabel}에서 검색)`}
              </p>
              {page.missing.map((m) => (
                <a
                  key={m.geniusUrl}
                  href={player === "apple" ? m.geniusUrl : playerSearchUrl(player, `${m.title.replace(/\s*[(\[].*?[)\]]\s*/g, " ").trim()} ${m.artist.replace(/\s*[(\[].*?[)\]]\s*/g, " ").trim()}`, linkCountry)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {m.title} <span>· {m.artist}</span> ↗
                </a>
              ))}
            </div>
          )}
          {page && !loading && !error && visible.length === 0 && !page.missing?.length && (
            <div className={s.emptyBox}>
              {page.lyrics ? "이 가사로 찾은 곡이 없습니다. 다른 구절로 검색해보세요." : "결과가 없습니다."}
              {activeFilters > 0 && <button className={s.textLink} onClick={resetFilters}>필터 초기화</button>}
            </div>
          )}
          {page && !loading && term && !page.lyrics && (
            <a className={s.more} href={playerSearchUrl(player, term, linkCountry)} target="_blank" rel="noreferrer">
              찾는 곡이 없나요? {playerLabel}에서 “{term}” 검색 ↗
            </a>
          )}
          {page?.lyrics && !loading && <p className={s.more}>가사 검색 제공: Genius</p>}
        </section>

        {/* ── 내 플레이리스트 ── */}
        <aside className={s.library} data-hidden-mobile={view !== "library"}>
          <div className={s.plChips}>
            {playlists.map((p) => (
              chip(p.id, p.id === activeId, () => { setActiveId(p.id); setEditing(false); setConfirmDelete(false); }, p.name)
            ))}
            <button className={s.chipAdd} onClick={newPlaylist} aria-label="새 플레이리스트">
              <Icon d={I.plus} size={16} />
            </button>
          </div>

          {active && (
            <>
              <div className={s.plHead}>
                {editing ? (
                  <input id="pl-name" className={s.plNameInput} value={active.name} onChange={(e) => updateActive((p) => ({ ...p, name: e.target.value }))} aria-label="플레이리스트 이름" />
                ) : (
                  <h2>{active.name}</h2>
                )}
                <button className={s.editBtn} onClick={() => { setEditing((v) => !v); setConfirmDelete(false); }}>
                  {editing ? "완료" : "편집"}
                </button>
              </div>
              <p className={s.muted}>
                {active.tracks.length}곡{totalMin ? ` · ${totalMin}분` : ""}
                {active.note && !editing ? ` · ${active.note}` : ""}
              </p>
              {active.tracks.length > 0 && (
                <div className={s.appleSave}>
                  {appleReq?.status === "pending" || appleReq?.status === "processing" ? (
                    <>
                      <div className={s.appleStatus}>
                        <strong>{appleReq.status === "processing" ? "애플뮤직 저장 중" : "애플뮤직 저장 대기 중"}</strong>
                        <span>{appleReq.status === "processing" ? "곡을 담고 있어요 · 잠시만 기다려주세요" : "보통 1분 안에 시작해요 · iPhone 온라인 필요"}</span>
                      </div>
                      <div className={s.appleBtns}>
                        <button className={s.appleBtnGhost} onClick={cancelAppleSave}>요청 취소</button>
                      </div>
                    </>
                  ) : appleReq?.status === "done" ? (
                    <>
                      <div className={s.appleStatus}>
                        <strong>애플뮤직에 저장됨</strong>
                        <span>
                          {appleReq.excluded?.length
                            ? `못 찾은 곡 ${appleReq.excluded.length}곡은 제외했어요`
                            : "모든 곡을 담았어요"}
                        </span>
                      </div>
                      {!!appleReq.excluded?.length && (
                        <details className={s.excludedList}>
                          <summary>제외된 곡 보기</summary>
                          <ul>
                            {appleReq.excluded.map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      <div className={s.appleBtns}>
                        {appleReq.appleUrl && (
                          <a className={s.appleBtnPrimary} href={appleReq.appleUrl} target="_blank" rel="noreferrer">
                            애플뮤직에서 열기
                          </a>
                        )}
                        <button className={s.appleBtnGhost} onClick={saveToApple} disabled={appleSaving}>
                          {appleSaving ? "요청 중…" : "업데이트"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className={s.appleBtns}>
                        <button className={s.appleBtnPrimary} onClick={saveToApple} disabled={appleSaving}>
                          {appleSaving ? "요청 중…" : "애플뮤직에 저장"}
                        </button>
                      </div>
                      {appleReq?.status === "failed" && (
                        <span className={s.errText}>저장 실패{appleReq.note ? `: ${appleReq.note}` : ""}</span>
                      )}
                    </>
                  )}
                </div>
              )}
              {editing && (
                <input id="pl-note" className={s.noteInput} value={active.note} onChange={(e) => updateActive((p) => ({ ...p, note: e.target.value }))} placeholder="메모 (예: 출근길)" />
              )}

              {active.tracks.length === 0 ? (
                <div className={s.emptyBox}>
                  아직 담은 곡이 없습니다.
                  <br />검색 결과에서 <b>+</b> 를 눌러 담아보세요.
                </div>
              ) : (
                <ol className={s.list}>
                  {active.tracks.map((t, i) => (
                    <li key={t.id} className={s.row}>
                      {art(t, true)}
                      <div className={s.info}>
                        <div className={s.title}>{t.title}</div>
                        <div className={s.sub}>{t.artist}</div>
                      </div>
                      <div className={s.actions}>
                        {editing ? (
                          <>
                            <button className={s.iconBtn} onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로"><Icon d={I.up} size={16} /></button>
                            <button className={s.iconBtn} onClick={() => move(i, 1)} disabled={i === active.tracks.length - 1} aria-label="아래로"><Icon d={I.down} size={16} /></button>
                            <button className={s.removeBtn} onClick={() => removeTrack(i)} aria-label={`${t.title} 삭제`}>삭제</button>
                          </>
                        ) : (
                          playInApp(t)
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              {editing && (
                <div className={s.editTools}>
                  <button onClick={copyList} disabled={!active.tracks.length}>목록 복사</button>
                  <button onClick={exportJson}>파일로 내보내기</button>
                  <label>
                    파일 가져오기
                    <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
                  </label>
                  {confirmDelete ? (
                    <span className={s.confirm}>
                      정말 삭제할까요?
                      <button className={s.dangerBtn} onClick={deletePlaylist}>삭제</button>
                      <button onClick={() => setConfirmDelete(false)}>취소</button>
                    </span>
                  ) : (
                    <button className={s.dangerText} onClick={() => setConfirmDelete(true)}>플레이리스트 삭제</button>
                  )}
                </div>
              )}
            </>
          )}

          <details className={s.sync}>
            <summary>
              <span>재생 앱</span>
              <span className={s.muted}>{playerLabel}</span>
            </summary>
            <div className={s.syncBody}>
              <p className={s.muted}>▶ 버튼을 누르면 선택한 앱에서 곡을 엽니다. 이 기기에만 적용됩니다.</p>
              <div className={s.playerList} role="radiogroup" aria-label="재생 앱">
                {PLAYER_KEYS.map((k) => (
                  <button key={k} role="radio" aria-checked={player === k} className={player === k ? s.playerOn : undefined} onClick={() => choosePlayer(k)}>
                    <span>{PLAYERS[k].label}</span>
                    <small>{k === "apple" ? "곡으로 바로 열기" : k === "appleSearch" ? "“사용할 수 없음”이 뜰 때: 검색 결과로 열기" : PLAYERS[k].app ? "앱에서 검색 결과 열기" : "웹에서 검색 결과 열기"}</small>
                    {player === k && <Icon d={I.check} size={18} />}
                  </button>
                ))}
              </div>
              {isApple && (
                <>
                  <p className={s.muted}>
                    Apple Music 계정 국가 — ▶에서 “항목을 사용할 수 없음 · 국가 또는 지역”이 뜨면 계정 국가와 다른 것입니다. 아이폰 설정 › 내 이름 › 미디어 및 구입 항목 › 계정 보기 › 국가/지역에서 확인하세요.
                  </p>
                  <div className={s.chips}>
                    {Object.keys(STOREFRONT_LABEL).map((c) => chip(`sf-${c}`, storefront === c, () => chooseStorefront(c), STOREFRONT_LABEL[c]))}
                  </div>
                </>
              )}
              {player !== "apple" && (
                <p className={s.muted}>
                  {playerLabel}에서는 곡 번호 연동이 없어 “제목 + 아티스트”로 검색한 화면이 열립니다. 첫 번째 결과를 눌러 재생하세요.
                </p>
              )}
            </div>
          </details>

          <details className={s.sync}>
            <summary>
              <span>다른 기기와 동기화</span>
              <span className={syncCode ? s.syncOn : s.muted}>
                {syncCode ? (syncState === "error" ? "오류" : syncState === "syncing" ? "동기화 중…" : "연결됨") : "꺼짐"}
              </span>
            </summary>
            {syncCode ? (
              <div className={s.syncBody}>
                <p className={s.muted}>다른 기기에서 아래 코드를 입력하면 같은 플레이리스트를 봅니다.</p>
                <code className={s.code}>{syncCode}</code>
                {syncState === "error" && <p className={s.errText}>{syncMsg}</p>}
                {syncState === "ok" && syncedAt && (
                  <p className={s.muted}>마지막 동기화 {new Date(syncedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}</p>
                )}
                <div className={s.syncBtns}>
                  <button
                    onClick={() =>
                      navigator.clipboard?.writeText(syncCode).then(
                        () => flash("코드를 복사했습니다"),
                        () => flash("복사할 수 없는 환경입니다"),
                      )
                    }
                  >
                    코드 복사
                  </button>
                  <button onClick={() => pushSync(syncCode)} disabled={syncState === "syncing"}>지금 동기화</button>
                  <button className={s.dangerText} onClick={disconnectSync}>연결 해제</button>
                </div>
              </div>
            ) : (
              <div className={s.syncBody}>
                <p className={s.muted}>한 기기에서 코드를 만들고, 다른 기기에 그 코드를 입력하세요.</p>
                <button className={s.primary} onClick={createSync}>새 코드 만들기</button>
                <form
                  className={s.codeForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    connectSync();
                  }}
                >
                  <input id="sync-code" value={codeInput} onChange={(e) => setCodeInput(e.target.value)} placeholder="받은 코드 입력" autoCapitalize="characters" autoComplete="off" />
                  <button type="submit" disabled={!codeInput.trim() || syncState === "syncing"}>연결</button>
                </form>
                {syncState === "error" && <p className={s.errText}>{syncMsg}</p>}
              </div>
            )}
          </details>
        </aside>
      </main>

      {/* ── 하단: 미리듣기 바 + 탭 (휴대폰) ── */}
      <div className={s.bottom}>
        {playing && (
          <div className={s.player}>
            {playing.artwork && <img src={playing.artwork} alt="" />}
            <div className={s.info}>
              <div className={s.title}>{playing.title}</div>
              <div className={s.sub}>미리듣기 · {playing.artist}</div>
              <div className={s.bar}><i style={{ width: `${Math.min(progress, 1) * 100}%` }} /></div>
            </div>
            <button className={s.iconBtn} onClick={() => togglePlay(playing)} aria-label={paused ? "재생" : "일시정지"}>
              <Icon d={paused ? I.play : I.pause} size={18} fill />
            </button>
            {playInApp(playing)}
            <button className={s.iconBtn} onClick={stopPreview} aria-label="닫기"><Icon d={I.x} size={16} /></button>
          </div>
        )}
        <nav className={s.tabbar}>
          <button className={view === "search" ? s.tabOn : undefined} onClick={() => setView("search")}>
            <Icon d={I.search} size={22} />
            검색
          </button>
          <button className={view === "library" ? s.tabOn : undefined} onClick={() => setView("library")}>
            <Icon d={I.list} size={22} />
            내 플레이리스트
            {active && active.tracks.length > 0 && <span className={s.tabCount}>{active.tracks.length}</span>}
          </button>
        </nav>
      </div>
      {toast && <div className={s.toast} role="status">{toast}</div>}
      {removedTrack && (
        <div className={s.undoBar} role="status">
          <span>‘{removedTrack.track.title}’ 삭제했어요</span>
          <button onClick={undoRemoveTrack}>실행 취소</button>
          <button onClick={() => setRemovedTrack(null)} aria-label="닫기"><Icon d={I.x} size={14} /></button>
        </div>
      )}
    </div>
  );
}
