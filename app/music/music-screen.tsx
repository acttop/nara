"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  appleMusicAppUrl,
  appleMusicSearchUrl,
  formatDuration,
  type Country,
  type Entity,
  type MusicItem,
} from "@/lib/music";
import { mergeDocs, normalizeCode, type Playlist, type SyncDoc } from "@/lib/playlists";
import s from "./music.module.css";

type Attribute = "" | "songTerm" | "artistTerm" | "albumTerm";
type Sort = "relevance" | "newest" | "oldest" | "shortest" | "longest" | "title";

const ENTITY_TABS: { value: Entity; label: string }[] = [
  { value: "song", label: "곡" },
  { value: "album", label: "앨범" },
  { value: "musicArtist", label: "아티스트" },
  { value: "musicVideo", label: "뮤직비디오" },
];
const ATTRIBUTES: { value: Attribute; label: string }[] = [
  { value: "", label: "전체" },
  { value: "songTerm", label: "곡명" },
  { value: "artistTerm", label: "아티스트명" },
  { value: "albumTerm", label: "앨범명" },
];
const COUNTRY_LABEL: Record<Country, string> = { kr: "한국", us: "미국", jp: "일본", gb: "영국" };
const PRESETS = ["아이유", "NewJeans", "비 오는 날", "드라이브", "재즈 피아노", "Lo-fi", "90년대 발라드", "운동"];

const LS_PLAYLISTS = "music.playlists.v1";
const LS_RECENT = "music.recent.v1";
const LS_SYNC = "music.sync.v1";
const LS_DELETED = "music.deleted.v1";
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

export default function MusicScreen() {
  // 검색 조건
  const [term, setTerm] = useState("");
  const [entity, setEntity] = useState<Entity>("song");
  const [attribute, setAttribute] = useState<Attribute>("");
  const [country, setCountry] = useState<Country>("kr");
  // 결과 & 상태
  const [items, setItems] = useState<MusicItem[]>([]);
  const [heading, setHeading] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // 결과 내 필터
  const [genre, setGenre] = useState("");
  const [fromYear, setFromYear] = useState("");
  const [toYear, setToYear] = useState("");
  const [keyword, setKeyword] = useState("");
  const [hideExplicit, setHideExplicit] = useState(false);
  const [sort, setSort] = useState<Sort>("relevance");
  // 플레이리스트 & 기록
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState("");
  const [plFilter, setPlFilter] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [toast, setToast] = useState("");
  // 미리듣기
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<MusicItem | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const pls = load<Playlist[]>(LS_PLAYLISTS, []);
    const initial = pls.length ? pls : [defaultPlaylist()];
    setPlaylists(initial);
    setActiveId(initial[0].id);
    setRecent(load<string[]>(LS_RECENT, []));
    setDeleted(load<Record<string, number>>(LS_DELETED, {}));
    setSyncCode(load<string>(LS_SYNC, ""));
    loadedRef.current = true;
  }, []);
  useEffect(() => {
    if (playlists.length) save(LS_PLAYLISTS, playlists);
  }, [playlists]);

  // ── 기기 간 동기화 ──────────────────────────────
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

  // 연결된 상태에서 플레이리스트가 바뀌면 1.5초 뒤 업로드
  useEffect(() => {
    if (!loadedRef.current || !syncCode) return;
    if (remoteApplyRef.current) {
      remoteApplyRef.current = false;
      return;
    }
    const t = window.setTimeout(() => pushSync(syncCode), 1500);
    return () => window.clearTimeout(t);
  }, [playlists, deleted, syncCode, pushSync]);

  // 앱을 다시 열거나 탭으로 돌아오면 서버 최신본과 병합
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
      flash("동기화 코드를 만들었습니다. 다른 기기에서 이 코드를 입력하세요.");
    } catch {
      flash("동기화 코드를 만들 수 없습니다.");
    }
  }
  async function connectSync() {
    const code = normalizeCode(codeInput);
    setSyncState("syncing");
    try {
      const res = await fetch(`/api/sync?code=${encodeURIComponent(code)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message ?? "연결할 수 없습니다.");
      if (!body.doc) throw new Error("이 코드로 저장된 플레이리스트가 없습니다. 코드를 다시 확인해주세요.");
      // 이 기기의 기본 플레이리스트가 비어 있으면 서버 쪽을 그대로 따른다
      const local = { ...docRef.current, playlists: docRef.current.playlists.filter((p) => p.tracks.length || p.id !== "default") };
      applyDoc(mergeDocs(body.doc, local));
      setSyncCode(code);
      save(LS_SYNC, code);
      setCodeInput("");
      flash("다른 기기의 플레이리스트와 연결했습니다.");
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

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2200);
  };

  async function call(params: Record<string, string>, title: string) {
    setLoading(true);
    setError("");
    setGenre("");
    setKeyword("");
    const all = { country, ...params };
    try {
      const res = await fetch(`/api/music?${new URLSearchParams(all)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message ?? "검색에 실패했습니다.");
      setItems(body.items ?? []);
      setHeading(title);
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : "검색에 실패했습니다.");
    } finally {
      setLoading(false);
    }
  }

  function search(nextTerm = term, nextEntity = entity) {
    const t = nextTerm.trim();
    if (!t) return;
    setTerm(t);
    const nextRecent = [t, ...recent.filter((r) => r !== t)].slice(0, 8);
    setRecent(nextRecent);
    save(LS_RECENT, nextRecent);
    const params: Record<string, string> = { mode: "search", term: t, entity: nextEntity, limit: "100" };
    if (attribute && nextEntity !== "musicArtist") params.attribute = attribute;
    const label = ENTITY_TABS.find((x) => x.value === nextEntity)?.label;
    call(params, `“${t}” ${label} 검색 결과`);
  }

  const openArtist = (it: MusicItem) =>
    it.artistId && call({ mode: "lookup", id: String(it.artistId), entity: "song" }, `${it.artist} 인기곡`);
  const openAlbum = (it: MusicItem) =>
    it.albumId && call({ mode: "lookup", id: String(it.albumId), entity: "song" }, `${it.album} 수록곡`);

  // 결과 필터링/정렬 (lookup 결과의 대상 자신은 목록 상단 카드로 남겨둠)
  const genres = useMemo(() => {
    const m = new Map<string, number>();
    items.forEach((i) => i.genre && m.set(i.genre, (m.get(i.genre) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }, [items]);

  const visible = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    const list = items.filter((i) => {
      if (genre && i.genre !== genre) return false;
      const y = Number(year(i.releaseDate));
      if (fromYear && y && y < Number(fromYear)) return false;
      if (toYear && y && y > Number(toYear)) return false;
      if (hideExplicit && i.explicit) return false;
      if (k && ![i.title, i.artist, i.album].some((v) => v?.toLowerCase().includes(k))) return false;
      return true;
    });
    const by: Record<Sort, ((a: MusicItem, b: MusicItem) => number) | null> = {
      relevance: null,
      newest: (a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""),
      oldest: (a, b) => (a.releaseDate ?? "9").localeCompare(b.releaseDate ?? "9"),
      shortest: (a, b) => (a.durationMs ?? 1e9) - (b.durationMs ?? 1e9),
      longest: (a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0),
      title: (a, b) => a.title.localeCompare(b.title, "ko"),
    };
    return by[sort] ? [...list].sort(by[sort]!) : list;
  }, [items, genre, fromYear, toYear, hideExplicit, keyword, sort]);

  // 미리듣기
  function togglePlay(it: MusicItem) {
    const a = audioRef.current;
    if (!a || !it.previewUrl) return;
    if (playing?.id === it.id && !a.paused) {
      a.pause();
      return;
    }
    if (playing?.id !== it.id) a.src = it.previewUrl;
    setPlaying(it);
    a.play().catch(() => flash("미리듣기를 재생할 수 없습니다."));
  }
  const [paused, setPaused] = useState(true);

  // 플레이리스트 조작
  const active = playlists.find((p) => p.id === activeId);
  const updateActive = (fn: (p: Playlist) => Playlist) =>
    setPlaylists((ps) => ps.map((p) => (p.id === activeId ? { ...fn(p), updatedAt: Date.now() } : p)));

  function addToPlaylist(it: MusicItem) {
    if (!active) return;
    if (active.tracks.some((t) => t.id === it.id)) return flash(`이미 “${active.name}”에 있습니다.`);
    updateActive((p) => ({ ...p, tracks: [...p.tracks, it] }));
    flash(`“${active.name}”에 추가했습니다.`);
  }
  function addAllVisible() {
    if (!active) return;
    const ids = new Set(active.tracks.map((t) => t.id));
    const add = visible.filter((v) => (v.type === "song" || v.type === "video") && !ids.has(v.id));
    updateActive((p) => ({ ...p, tracks: [...p.tracks, ...add] }));
    flash(`${add.length}곡을 추가했습니다.`);
  }
  function newPlaylist() {
    const p: Playlist = { id: uid(), name: `새 플레이리스트 ${playlists.length + 1}`, note: "", tracks: [], updatedAt: Date.now() };
    setPlaylists((ps) => [...ps, p]);
    setActiveId(p.id);
  }
  const [confirmDelete, setConfirmDelete] = useState(false);
  function deletePlaylist() {
    const rest = playlists.filter((p) => p.id !== activeId);
    setDeleted((d) => ({ ...d, [activeId]: Date.now() }));
    const next = rest.length ? rest : [{ ...defaultPlaylist(), id: uid(), updatedAt: Date.now() }];
    setPlaylists(next);
    setActiveId(next[0].id);
    setConfirmDelete(false);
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
  async function copyList() {
    if (!active) return;
    const text = active.tracks.map((t, i) => `${i + 1}. ${t.title} - ${t.artist}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${active.name}\n${text}`);
      flash("곡 목록을 복사했습니다.");
    } catch {
      flash("복사할 수 없는 환경입니다.");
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
        const fixed = data.filter((p) => p && Array.isArray(p.tracks)).map((p) => ({ ...p, id: uid() }));
        setPlaylists((ps) => [...ps, ...fixed]);
        flash(`${fixed.length}개 플레이리스트를 가져왔습니다.`);
      } catch {
        flash("올바른 플레이리스트 파일이 아닙니다.");
      }
    });
  }
  const plTracks = (active?.tracks ?? [])
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => {
      const k = plFilter.trim().toLowerCase();
      return !k || [t.title, t.artist, t.album].some((v) => v?.toLowerCase().includes(k));
    });
  const totalMin = Math.round((active?.tracks ?? []).reduce((a, t) => a + (t.durationMs ?? 0), 0) / 60000);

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
        <div className={s.brand}>
          <h1>음악 찾기</h1>
          <p>Apple Music 카탈로그 검색 · 30초 미리듣기 · 나만의 플레이리스트</p>
        </div>
        <form
          className={s.searchBox}
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <input
            id="music-term"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="곡명, 아티스트, 앨범, 분위기(예: 비 오는 날)"
            aria-label="검색어"
          />
          <select id="music-country" value={country} onChange={(e) => setCountry(e.target.value as Country)} aria-label="스토어 국가">
            {(Object.keys(COUNTRY_LABEL) as Country[]).map((c) => (
              <option key={c} value={c}>{COUNTRY_LABEL[c]}</option>
            ))}
          </select>
          <button type="submit" disabled={loading}>{loading ? "검색 중…" : "검색"}</button>
        </form>
        <div className={s.row}>
          <div className={s.tabs} role="tablist">
            {ENTITY_TABS.map((t) => (
              <button
                key={t.value}
                role="tab"
                aria-selected={entity === t.value}
                className={entity === t.value ? s.tabOn : s.tab}
                onClick={() => {
                  setEntity(t.value);
                  if (term.trim()) search(term, t.value);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          {entity !== "musicArtist" && (
            <label className={s.inline}>
              검색 범위
              <select id="music-attr" value={attribute} onChange={(e) => setAttribute(e.target.value as Attribute)}>
                {ATTRIBUTES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className={s.chips}>
          {(recent.length ? recent : PRESETS).map((r) => (
            <button key={r} className={s.chip} onClick={() => search(r)}>{r}</button>
          ))}
          {recent.length > 0 && (
            <button className={s.linkBtn} onClick={() => { setRecent([]); save(LS_RECENT, []); }}>기록 지우기</button>
          )}
        </div>
      </header>

      <main className={s.main}>
        <section className={s.results}>
          {heading && (
            <div className={s.resultsHead}>
              <h2>{heading}</h2>
              <span className={s.muted}>{visible.length} / {items.length}건</span>
            </div>
          )}

          {items.length > 0 && (
            <div className={s.filters}>
              <input id="f-keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="결과 내 검색" />
              <label className={s.inline}>
                발매연도
                <input id="f-from" className={s.year} inputMode="numeric" value={fromYear} onChange={(e) => setFromYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1990" />
                ~
                <input id="f-to" className={s.year} inputMode="numeric" value={toYear} onChange={(e) => setToYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="2026" />
              </label>
              <select id="f-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="정렬">
                <option value="relevance">관련도순</option>
                <option value="newest">최신 발매순</option>
                <option value="oldest">오래된 순</option>
                <option value="shortest">짧은 곡 순</option>
                <option value="longest">긴 곡 순</option>
                <option value="title">제목 가나다순</option>
              </select>
              <label className={s.inline}>
                <input id="f-explicit" type="checkbox" checked={hideExplicit} onChange={(e) => setHideExplicit(e.target.checked)} />
                19금 제외
              </label>
              {genres.length > 1 && (
                <div className={s.genreRow}>
                  <button className={genre === "" ? s.chipOn : s.chip} onClick={() => setGenre("")}>전체 장르</button>
                  {genres.map(([g, n]) => (
                    <button key={g} className={genre === g ? s.chipOn : s.chip} onClick={() => setGenre(genre === g ? "" : g)}>
                      {g} <small>{n}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && <div className={s.error}>{error}</div>}

          {!heading && !error && (
            <div className={s.empty}>
              <h2>무엇을 듣고 싶으세요?</h2>
              <ul>
                <li><b>곡명이 기억 안 날 때</b> — 가사 일부나 분위기 단어로 검색 후 <b>장르·연도</b>로 좁혀보세요.</li>
                <li><b>아티스트명 클릭</b> → 인기곡, <b>앨범명 클릭</b> → 수록곡 전체를 볼 수 있습니다.</li>
                <li><b>▶</b>를 누르면 Apple Music 앱에서 바로 재생되고, 앨범 커버의 <b>30초</b>는 미리듣기입니다. <b>+</b>로 내 플레이리스트에 담아두세요.</li>
                <li>PC와 휴대폰에서 같은 플레이리스트를 쓰려면 <b>다른 기기와 동기화</b>에서 코드를 연결하세요.</li>
                <li>Apple 공식 플레이리스트는 결과 상단의 <b>Apple Music에서 플레이리스트 찾기</b> 링크를 이용하세요.</li>
              </ul>
            </div>
          )}

          {heading && term && (
            <a className={s.amLink} href={appleMusicSearchUrl(term, country)} target="_blank" rel="noreferrer">
              Apple Music에서 “{term}” 플레이리스트 찾기 ↗
            </a>
          )}

          {visible.some((v) => v.type === "song" || v.type === "video") && (
            <button className={s.linkBtn} onClick={addAllVisible}>
              보이는 곡 전체를 “{active?.name}”에 담기
            </button>
          )}

          <ul className={s.list}>
            {visible.map((it) => (
              <li key={`${it.type}-${it.id}`} className={it.unavailable ? `${s.item} ${s.dim}` : s.item}>
                <div className={s.art}>
                  {it.artwork ? <img src={it.artwork} alt="" loading="lazy" /> : <span>{it.title.slice(0, 1)}</span>}
                  {it.previewUrl && (
                    <button className={s.play} onClick={() => togglePlay(it)} aria-label={`${it.title} 30초 미리듣기`}>
                      {playing?.id === it.id && !paused ? "❚❚" : "30초"}
                    </button>
                  )}
                </div>
                <div className={s.meta}>
                  <div className={s.title}>
                    {it.type === "album" ? (
                      <button className={s.textBtn} onClick={() => openAlbum(it)}>{it.title}</button>
                    ) : it.type === "artist" ? (
                      <button className={s.textBtn} onClick={() => openArtist(it)}>{it.title}</button>
                    ) : (
                      it.title
                    )}
                    {it.explicit && <span className={s.badge}>19</span>}
                    {it.unavailable && <span className={s.na}>한국 미제공</span>}
                  </div>
                  <div className={s.sub}>
                    {it.type !== "artist" && (
                      <button className={s.textBtn} onClick={() => openArtist(it)}>{it.artist}</button>
                    )}
                    {it.album && it.type !== "album" && (
                      <> · <button className={s.textBtn} onClick={() => openAlbum(it)}>{it.album}</button></>
                    )}
                  </div>
                  <div className={s.muted}>
                    {[it.genre, year(it.releaseDate), formatDuration(it.durationMs), it.trackCount ? `${it.trackCount}곡` : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <div className={s.actions}>
                  {(it.type === "song" || it.type === "video") && (
                    <button className={s.add} onClick={() => addToPlaylist(it)} aria-label="플레이리스트에 추가">+</button>
                  )}
                  {it.url && !it.unavailable && (
                    <a className={s.amPlay} href={appleMusicAppUrl(it.url)} target="_blank" rel="noreferrer" aria-label={`${it.title} Apple Music에서 재생`}>
                      ▶
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {heading && !loading && !error && visible.length === 0 && (
            <div className={s.empty}>조건에 맞는 결과가 없습니다. 필터를 줄이거나 검색 범위를 “전체”로 바꿔보세요.</div>
          )}
        </section>

        <aside className={s.side}>
          <div className={s.sideHead}>
            <h2>내 플레이리스트</h2>
            <button className={s.linkBtn} onClick={newPlaylist}>＋ 새로 만들기</button>
          </div>
          <div className={s.plTabs}>
            {playlists.map((p) => (
              <button key={p.id} className={p.id === activeId ? s.chipOn : s.chip} onClick={() => { setActiveId(p.id); setConfirmDelete(false); }}>
                {p.name} <small>{p.tracks.length}</small>
              </button>
            ))}
          </div>
          {active && (
            <>
              <input
                id="pl-name"
                className={s.plName}
                value={active.name}
                onChange={(e) => updateActive((p) => ({ ...p, name: e.target.value }))}
                aria-label="플레이리스트 이름"
              />
              <textarea
                id="pl-note"
                className={s.plNote}
                value={active.note}
                onChange={(e) => updateActive((p) => ({ ...p, note: e.target.value }))}
                placeholder="메모 (예: 출근길, 집중할 때)"
                rows={2}
              />
              <div className={s.muted}>{active.tracks.length}곡 · 약 {totalMin}분</div>
              {active.tracks.length > 5 && (
                <input id="pl-filter" value={plFilter} onChange={(e) => setPlFilter(e.target.value)} placeholder="플레이리스트 내 검색" />
              )}
              <ol className={s.plList}>
                {plTracks.map(({ t, i }) => (
                  <li key={t.id}>
                    <a className={s.miniPlay} href={appleMusicAppUrl(t.url)} target="_blank" rel="noreferrer" aria-label={`${t.title} Apple Music에서 재생`}>
                      ▶
                    </a>
                    <div className={s.plMeta}>
                      <button className={s.textBtn} onClick={() => togglePlay(t)} disabled={!t.previewUrl} title="30초 미리듣기">
                        {playing?.id === t.id && !paused ? "❚❚ " : ""}{t.title}
                      </button>
                      <span className={s.muted}>{t.artist}</span>
                    </div>
                    <div className={s.plBtns}>
                      <button onClick={() => move(i, -1)} aria-label="위로">↑</button>
                      <button onClick={() => move(i, 1)} aria-label="아래로">↓</button>
                      <button onClick={() => updateActive((p) => ({ ...p, tracks: p.tracks.filter((x) => x.id !== t.id) }))} aria-label="삭제">✕</button>
                    </div>
                  </li>
                ))}
              </ol>
              {active.tracks.length === 0 && <p className={s.muted}>검색 결과에서 ＋를 눌러 곡을 담아보세요.</p>}
              <div className={s.plFoot}>
                <button onClick={copyList} disabled={!active.tracks.length}>목록 복사</button>
                <button onClick={exportJson}>내보내기</button>
                <label className={s.fileBtn}>
                  가져오기
                  <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
                </label>
                {confirmDelete ? (
                  <span className={s.confirm}>
                    삭제할까요? <button onClick={deletePlaylist}>예</button>
                    <button onClick={() => setConfirmDelete(false)}>아니오</button>
                  </span>
                ) : (
                  <button className={s.danger} onClick={() => setConfirmDelete(true)}>삭제</button>
                )}
              </div>
              <p className={s.hint}>
                ▶는 Apple Music 앱에서 재생, 곡 제목은 30초 미리듣기입니다. Apple Music 보관함에 담으려면 앱에서
                “플레이리스트에 추가”를 누르세요.
              </p>

              <div className={s.sync}>
                <h3>다른 기기와 동기화</h3>
                {syncCode ? (
                  <>
                    <div className={s.codeRow}>
                      <code>{syncCode}</code>
                      <button
                        onClick={() =>
                          navigator.clipboard?.writeText(syncCode).then(
                            () => flash("동기화 코드를 복사했습니다."),
                            () => flash("복사할 수 없는 환경입니다. 코드를 직접 적어주세요."),
                          )
                        }
                      >
                        복사
                      </button>
                      <button onClick={() => pushSync(syncCode)} disabled={syncState === "syncing"}>지금 동기화</button>
                      <button className={s.danger} onClick={disconnectSync}>연결 해제</button>
                    </div>
                    <p className={s.muted}>
                      {syncState === "syncing" && "동기화 중…"}
                      {syncState === "ok" && syncedAt && `동기화됨 · ${new Date(syncedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}`}
                      {syncState === "error" && <span className={s.errText}>{syncMsg}</span>}
                      {syncState === "idle" && "다른 기기에서 이 코드를 입력하면 같은 플레이리스트를 봅니다."}
                    </p>
                  </>
                ) : (
                  <>
                    <p className={s.muted}>PC에서 코드를 만들고 휴대폰에 같은 코드를 입력하면 플레이리스트가 자동으로 맞춰집니다.</p>
                    <button className={s.primaryBtn} onClick={createSync}>동기화 코드 만들기</button>
                    <form
                      className={s.codeRow}
                      onSubmit={(e) => {
                        e.preventDefault();
                        connectSync();
                      }}
                    >
                      <input
                        id="sync-code"
                        value={codeInput}
                        onChange={(e) => setCodeInput(e.target.value)}
                        placeholder="받은 코드 입력 (ABCD-EFGH-JKMN)"
                        autoCapitalize="characters"
                        autoComplete="off"
                      />
                      <button type="submit" disabled={!codeInput.trim() || syncState === "syncing"}>연결</button>
                    </form>
                    {syncState === "error" && <p className={s.errText}>{syncMsg}</p>}
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      </main>

      {playing && (
        <div className={s.player}>
          {playing.artwork && <img src={playing.artwork} alt="" />}
          <div className={s.plMeta}>
            <b>{playing.title}</b>
            <span className={s.muted}>{playing.artist} · 30초 미리듣기</span>
            <div className={s.bar}><i style={{ width: `${Math.min(progress, 1) * 100}%` }} /></div>
          </div>
          <button className={s.add} onClick={() => togglePlay(playing)}>{paused ? "▶" : "❚❚"}</button>
          <button className={s.add} onClick={() => addToPlaylist(playing)} aria-label="플레이리스트에 추가">+</button>
        </div>
      )}
      {toast && <div className={s.toast}>{toast}</div>}
    </div>
  );
}
