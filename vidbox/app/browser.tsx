"use client";

import { CastSheet } from "./cast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  defaultTitle,
  embedUrl,
  formatTime,
  isShortLink,
  mergeResolved,
  pageHint,
  shareUrl,
  parseTime,
  parseVideoUrl,
  PLAYER_ALLOW,
  PLAYER_SANDBOX,
  PROVIDER_LABEL,
  type Video,
} from "@/lib/video";
import type { InboxItem } from "@/lib/inbox";
import { classifyFolder } from "@/lib/classify";
import { canCheckAvailability, type Availability } from "@/lib/availability";
import { clearFaceId, faceIdReadyNow, faceIdSupported, faceIdTicket, prefetchChallenge, registerFaceId, unlockWithFaceId } from "@/lib/faceid-client";
import {
  addFavorite,
  applyCleanup,
  proposeCleanup,
  isWeakTitle,
  type CleanupProposal,
  addFolder,
  clearHistory,
  emptyLibrary,
  type Favorite,
  fillTitle,
  isPlaceholderTitle,
  filterFavorites,
  type Library,
  markAvailability,
  mergeLibrary,
  NO_FOLDER,
  normalizeLibrary,
  recordPlay,
  removeFavorite,
  removeFavorites,
  setFavoritesFolder,
  removeFolder,
  setFolderLock,
  visibleLibrary,
  shareListText,
  type SortKey,
  STORAGE_KEY,
  updateFavorite,
} from "@/lib/library";

type Current = { video: Video; title: string; thumb?: string; desc?: string; start: number; nonce: number };
/** 재생 전에 미리보기(썸네일·제목)를 먼저 보여 주는 곳: 외부 재생이 자주 막히는 SNS */
const PREVIEW_FIRST = new Set(["facebook", "instagram", "threads"]);
const UNLOCK_IDLE = 5 * 60_000; // 열어 둔 채 앱을 5분 넘게 떠나 있으면 다시 잠금
type Toast = { msg: string; undo?: Library; action?: { label: string; run: () => void } };

const OEMBED = new Set(["youtube", "vimeo", "dailymotion", "facebook", "instagram", "threads", "web"]);

const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

export default function Browser() {
  const [lib, setLib] = useState<Library>(emptyLibrary);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [showUrl, setShowUrl] = useState(false);
  const [cur, setCur] = useState<Current | null>(null);
  const curRef = useRef<Current | null>(null);
  curRef.current = cur;
  const [webConfirmed, setWebConfirmed] = useState(false);
  // 공유 주소(facebook.com/share/r/…)를 서버가 원래 주소로 푼 결과. 플레이어에는 이 주소를 넣음
  const [embedV, setEmbedV] = useState<{ key: string; video: Video | null; pending: boolean } | null>(null);
  const [locked, setLocked] = useState(false);
  const [tab, setTab] = useState<"fav" | "history">("fav");
  const [folder, setFolder] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("added");
  const [editing, setEditing] = useState<Favorite | null>(null);
  const [cleanup, setCleanup] = useState<{
    phase: "scanning" | "preview";
    done: number;
    total: number;
    remaining: number;
    failed: number;
    proposals: (CleanupProposal & { oldTitle: string })[];
    selectedOnly?: boolean;
  } | null>(null);
  // 이용 불가 확인: 죽은 링크 점검 결과 미리보기
  const [availCheck, setAvailCheck] = useState<{
    phase: "scanning" | "preview";
    done: number;
    total: number;
    remaining: number;
    results: { fav: Favorite; avail: Availability }[];
  } | null>(null);
  // 일괄 선택 모드: 고른 영상들을 한 번에 폴더 지정/삭제
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 폴더 잠금: 잠긴 폴더는 로그인 비밀번호를 넣어 그 폴더를 보는 동안만 열림.
  // 전체·다른 폴더·최근 본 영상으로 옮기거나, 앱을 5분 넘게 떠나거나, [🔒 잠그기]를 누르면 다시 잠김
  const [openLocked, setOpenLocked] = useState<string | null>(null);
  const [lockEnabled, setLockEnabled] = useState(false);
  const [unlockFor, setUnlockFor] = useState<UnlockReq | null>(null);
  // Face ID: 이 기기에서 쓸 수 있는지 / 등록했는지
  const [faceOk, setFaceOk] = useState(false);
  const [faceOn, setFaceOn] = useState(false);
  const [faceSetup, setFaceSetup] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [showShield, setShowShield] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [castingTo, setCastingTo] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hostname, setHostname] = useState("localhost");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const libRef = useRef(lib);
  libRef.current = lib;

  // ── 불러오기 / 저장 ──
  useEffect(() => {
    setHostname(window.location.hostname);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setLib(normalizeLibrary(JSON.parse(raw)));
    } catch {
      /* 손상된 저장값은 무시 */
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lib));
    } catch {
      /* 저장 공간 부족 등 */
    }
  }, [lib, loaded]);

  const showToast = useCallback((t: Toast) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = setTimeout(() => setToast(null), t.undo || t.action ? 6000 : 2500);
  }, []);

  // 폴더 잠금을 쓸 수 있는지(비밀번호 설정 여부) + 열림 상태 복원 + 오래 떠나 있으면 다시 잠금
  useEffect(() => {
    fetch("/api/unlock", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { enabled?: boolean } | null) => setLockEnabled(!!j?.enabled))
      .catch(() => {});
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > UNLOCK_IDLE) setOpenLocked(null);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // 열어 둔 잠긴 폴더를 떠나면(전체·다른 폴더·최근 본 영상) 바로 다시 잠금. 그 폴더 영상을 재생 중이면 닫음
  useEffect(() => {
    if (!openLocked || (folder === openLocked && tab === "fav")) return;
    setOpenLocked(null);
    setCur((c) => (c && lib.favorites.some((f) => f.key === c.video.key && f.folder === openLocked) ? null : c));
  }, [folder, tab, openLocked, lib.favorites]);
  useEffect(() => {
    faceIdSupported().then((ok) => {
      setFaceOk(ok);
      setFaceOn(ok && !!faceIdTicket());
    });
  }, []);
  useEffect(() => {
    if (lockEnabled && faceOn) void prefetchChallenge();
  }, [lockEnabled, faceOn]);
  const finishUnlock = (opts: UnlockReq) => {
    if (opts.folder) {
      setOpenLocked(opts.folder);
      setFolder(opts.folder);
      setTab("fav");
      showToast({ msg: `🔓 '${opts.folder}' 폴더를 열었습니다 — 다른 곳으로 가면 다시 잠깁니다` });
    }
    opts.then?.();
    setUnlockFor(null);
  };
  const faceFailed = (r: { reason: string; status?: number }): string => {
    if (r.reason === "rejected" && r.status === 401) {
      // 비밀번호가 바뀌었거나 등록이 깨짐 → 이 기기 등록을 지우고 다시 등록하도록
      clearFaceId();
      setFaceOn(false);
      return "Face ID 등록이 더 이상 맞지 않습니다. 비밀번호로 연 뒤 설정에서 다시 등록해 주세요.";
    }
    if (r.reason === "cancel") return "";
    return "Face ID로 열지 못했습니다. 비밀번호로 열어 주세요.";
  };
  // 잠긴 폴더는 열 때마다 확인: Face ID를 등록했으면 바로 Face ID, 아니면(또는 실패하면) 비밀번호 (잠금 풀기·삭제도 마찬가지)
  const askUnlock = (opts: UnlockReq) => {
    if (faceOn && faceIdReadyNow()) {
      unlockWithFaceId().then((r) => (r.ok ? finishUnlock(opts) : setUnlockFor({ ...opts, note: faceFailed(r) })));
      return;
    }
    setUnlockFor(opts);
  };

  // ── 재생 ──
  const play = useCallback((video: Video, opts?: { title?: string; thumb?: string; start?: number }) => {
    const title = opts?.title || defaultTitle(video);
    const thumb = opts?.thumb ?? video.thumb;
    const start = opts?.start ?? video.start ?? 0;
    setCur({ video, title, thumb, start, nonce: Date.now() });
    setWebConfirmed(false);
    setEmbedV(null);
    if (isShortLink(video.url)) {
      setEmbedV({ key: video.key, video: null, pending: true });
      fetch(`/api/resolve?url=${encodeURIComponent(video.url)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((j: { url?: string | null } | null) => {
          const real = j?.url ? parseVideoUrl(j.url) : null;
          const ok = real && real.provider === video.provider && !isShortLink(real.url) ? mergeResolved(video, real) : null;
          setEmbedV((e) => (e && e.key === video.key ? { key: video.key, video: ok, pending: false } : e));
        });
    }
    setLocked(false);
    setCastingTo("");
    // 열 수 없는 페이지(YouTube 홈 등)는 최근 본 영상에 남기지 않음
    if (!(video.provider === "web" && pageHint(video.url))) {
      setLib((l) => recordPlay(l, { key: video.key, provider: video.provider, url: video.url, title, thumb }));
    }
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (OEMBED.has(video.provider)) {
      fetch(`/api/oembed?url=${encodeURIComponent(video.url)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { title?: string | null; thumb?: string | null; desc?: string | null; avail?: Availability } | null) => {
          if (j?.avail?.state === "unavailable") {
            setLib((l) =>
              l.favorites.some((f) => f.key === video.key)
                ? markAvailability(l, new Map([[video.key, { reason: j.avail!.reason, checkedAt: Date.now() }]]))
                : l,
            );
            showToast({ msg: `🚫 이용할 수 없는 콘텐츠예요. ${j.avail.reason}` });
          }
          if (!j?.title && !j?.thumb && !j?.desc) return;
          const t = j.title ?? "";
          const th = j.thumb ?? undefined;
          setCur((c) =>
            c && c.video.key === video.key
              ? {
                  ...c,
                  title: t && isWeakTitle(c.title, c.video.url) ? t : c.title,
                  thumb: c.thumb ?? th,
                  desc: c.desc ?? j.desc ?? undefined,
                }
              : c,
          );
          setLib((l) => fillTitle(l, video.key, t, th, j.desc ?? undefined));
        })
        .catch(() => {});
    }
  }, [showToast]);

  const openInput = useCallback(
    (text: string) => {
      const v = parseVideoUrl(text);
      if (!v) {
        setInputError("동영상 주소를 찾지 못했습니다. https:// 로 시작하는 주소를 붙여 넣어 주세요.");
        return false;
      }
      setInputError("");
      setInput("");
      const go = (video: Video) => {
        const fav = libRef.current.favorites.find((f) => f.key === video.key);
        play(video, fav ? { title: fav.title, thumb: fav.thumb, start: video.start || fav.start } : undefined);
      };
      // naver.me·vt.tiktok.com 같은 단축 주소는 서버에서 원래 주소를 알아낸 뒤 연다
      if (isShortLink(v.url)) {
        setInputError("단축 주소를 여는 중…");
        fetch(`/api/resolve?url=${encodeURIComponent(v.url)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j: { url?: string | null } | null) => {
            setInputError("");
            const real = j?.url ? parseVideoUrl(j.url) : null;
            go(real ? mergeResolved(v, real) : v);
          })
          .catch(() => {
            setInputError("");
            go(v);
          });
        return true;
      }
      go(v);
      return true;
    },
    [play],
  );

  // 단축어로 저장한 영상(서버 보관함) → 즐겨찾기로 옮기기. 앱을 열 때·화면으로 돌아올 때.
  useEffect(() => {
    if (!loaded) return;
    let busy = false;
    const pull = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        // 새 버전이 배포됐는데 예전 코드로 떠 있으면(홈 화면 앱) 새로 불러온 뒤 보관함을 받음
        if (!curRef.current) {
          const ver = await fetch("/api/version", { cache: "no-store" })
            .then((x) => (x.ok ? x.json() : null))
            .catch(() => null);
          if (ver?.build && ver.build !== BUILD_ID && sessionStorage.getItem("vidbox:reloaded") !== ver.build) {
            sessionStorage.setItem("vidbox:reloaded", ver.build);
            window.location.reload();
            return;
          }
        }
        const r = await fetch("/api/inbox", { cache: "no-store" });
        if (!r.ok) return;
        const { items } = (await r.json()) as { items?: (InboxItem & { id: string })[] };
        if (!items?.length) return;
        setLib((l) => {
          let next = l;
          for (const it of items) {
            next = addFavorite(
              next,
              { key: it.key, provider: it.provider, url: it.url, title: it.title, thumb: it.thumb, start: it.start, folder: it.folder, note: it.note },
              it.savedAt,
            );
          }
          return next;
        });
        await fetch("/api/inbox", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ done: items.map((i) => i.id) }),
        });
        // 저장할 때 제목을 못 받은 영상은 지금 다시 조회
        for (const it of items) {
          if (!OEMBED.has(it.provider) || (!isWeakTitle(it.title, it.url) && it.thumb && it.note)) continue;
          fetch(`/api/oembed?url=${encodeURIComponent(it.url)}`)
            .then((x) => (x.ok ? x.json() : null))
            .then((j: { title?: string | null; thumb?: string | null; desc?: string | null } | null) => {
              if (j?.title || j?.thumb || j?.desc)
                setLib((l) => fillTitle(l, it.key, j.title ?? "", j.thumb ?? undefined, j.desc ?? undefined));
            })
            .catch(() => {});
        }
        setTab("fav");
        showToast({ msg: `📲 단축어로 저장한 영상 ${items.length}개를 즐겨찾기에 넣었습니다` });
      } catch {
        /* 다음에 다시 시도 */
      } finally {
        busy = false;
      }
    };
    pull();
    document.addEventListener("visibilitychange", pull);
    return () => document.removeEventListener("visibilitychange", pull);
  }, [loaded, showToast]);

  // 미리보기 없는 기존 영상 + 제목이 도메인뿐인 웹 글은 앱 열 때 다시 조회해 채움(잠긴 폴더 제외)
  const thumbTried = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!loaded) return;
    const lockedSet0 = new Set(lib.locked ?? []);
    const missing = [...lib.favorites, ...lib.history].filter(
      (it) =>
        OEMBED.has(it.provider) &&
        !thumbTried.current.has(it.key) &&
        !("folder" in it && lockedSet0.has(it.folder)) &&
        ((!it.thumb && !parseVideoUrl(it.url)?.thumb) || (it.provider === "web" && isWeakTitle(it.title, it.url))),
    );
    if (!missing.length) return;
    let stop = false;
    (async () => {
      for (const it of missing.slice(0, 30)) {
        if (stop) return;
        thumbTried.current.add(it.key);
        try {
          const r = await fetch(`/api/oembed?url=${encodeURIComponent(it.url)}`);
          const j = r.ok ? ((await r.json()) as { title?: string | null; thumb?: string | null; desc?: string | null }) : null;
          if (j?.thumb || j?.title || j?.desc)
            setLib((l) => fillTitle(l, it.key, j.title ?? "", j.thumb ?? undefined, j.desc ?? undefined));
        } catch {
          /* 다음 실행 때 다시 */
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [loaded, lib.favorites, lib.history, lib.locked]);

  // 주소창 ?url= 로 열기 (아이폰 단축어·북마클릿용)
  useEffect(() => {
    if (!loaded) return;
    const p = new URLSearchParams(window.location.search);
    const u = p.get("url") ?? p.get("v");
    if (u) {
      openInput(u);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [loaded, openInput]);

  const pasteAndPlay = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setInput(text);
        openInput(text);
      }
    } catch {
      setInputError("붙여넣기 권한이 없습니다. 입력칸을 길게 눌러 붙여 넣어 주세요.");
    }
  };

  // ── 즐겨찾기 ──
  const curFav = cur ? lib.favorites.find((f) => f.key === cur.video.key) : undefined;

  // 세로(9:16)/가로 화면 바꾸기. 저장된 영상이면 다음에도 그대로
  const toggleVertical = useCallback(() => {
    setCur((c) => {
      if (!c) return c;
      const vertical = !c.video.vertical;
      setLib((l) => (l.favorites.some((f) => f.key === c.video.key) ? updateFavorite(l, c.video.key, { vertical }) : l));
      setEmbedV((e) => (e && e.key === c.video.key && e.video ? { ...e, video: { ...e.video, vertical } } : e));
      return { ...c, video: { ...c.video, vertical } };
    });
  }, []);

  const toggleFavorite = () => {
    if (!cur) return;
    if (curFav) {
      const before = lib;
      setLib(removeFavorite(lib, curFav.key));
      showToast({ msg: "즐겨찾기에서 뺐습니다", undo: before });
      return;
    }
    const next = addFavorite(lib, {
      key: cur.video.key,
      provider: cur.video.provider,
      url: cur.video.url,
      title: cur.title,
      thumb: cur.thumb,
      note: cur.desc ?? "",
      start: cur.video.start,
      folder: folder && folder !== NO_FOLDER ? folder : "",
    });
    setLib(next);
    const added = next.favorites.find((f) => f.key === cur.video.key)!;
    showToast({ msg: `★ 다시 볼 영상에 저장했습니다${added.folder ? ` · 📁 ${added.folder}` : ""}`, action: { label: "폴더·메모", run: () => setEditing(added) } });
  };

  // ── 콘텐츠 정리: 빈약한 제목·빈 메모·폴더 없는 항목을 메타데이터로 채우는 제안 만들기 ──
  const cleanupCandidates = lib.favorites.filter(
    (f) =>
      !(lib.locked ?? []).includes(f.folder) &&
      !f.unavail &&
      (isWeakTitle(f.title, f.url) || !f.folder || (f.provider === "web" && !f.note)),
  );
  const startCleanup = async (targets: Favorite[] = cleanupCandidates, selectedOnly = false) => {
    const batch = targets.slice(0, 30);
    setCleanup({ phase: "scanning", done: 0, total: batch.length, remaining: targets.length - batch.length, failed: 0, proposals: [], selectedOnly });
    const proposals: (CleanupProposal & { oldTitle: string })[] = [];
    let failed = 0;
    for (let i = 0; i < batch.length; i++) {
      const fav = batch[i];
      let meta: { title?: string | null; desc?: string | null; thumb?: string | null } = {};
      if (OEMBED.has(fav.provider)) {
        try {
          const r = await fetch(`/api/oembed?url=${encodeURIComponent(fav.url)}`);
          if (r.ok) meta = await r.json();
          else failed++;
        } catch {
          failed++;
        }
      }
      if (isWeakTitle(fav.title, fav.url) && !meta.title) failed++;
      const proposal = proposeCleanup(lib, fav, meta);
      if (proposal) proposals.push({ ...proposal, oldTitle: fav.title });
      setCleanup((c) => (c ? { ...c, done: i + 1, failed, proposals: [...proposals] } : c));
      if (i + 1 < batch.length) await new Promise((res) => setTimeout(res, 150));
    }
    setCleanup((c) => (c ? { ...c, phase: "preview", failed, proposals } : c));
  };

  const startSelectedCleanup = () => {
    const pickedFavs = lib.favorites.filter((f) => picked.has(f.key) && !(lib.locked ?? []).includes(f.folder));
    const targets = pickedFavs.filter((f) => !f.unavail);
    if (!targets.length) {
      showToast({
        msg: pickedFavs.length
          ? "선택한 항목이 모두 이용 불가로 표시돼 있어 정리에서 제외했어요"
          : "잠긴 폴더 항목은 정리할 수 없어요",
      });
      return;
    }
    if (targets.length < pickedFavs.length)
      showToast({ msg: `이용 불가 ${pickedFavs.length - targets.length}개는 정리에서 제외했어요` });
    void startCleanup(targets, true);
  };

  // ── 이용 불가 확인: 확실한 경우만 표시, 애매하면 확인 불가로 두고 건드리지 않음 ──
  const startAvailCheck = async () => {
    const all = lib.favorites.filter((f) => !(lib.locked ?? []).includes(f.folder));
    // 아직 표시 없는 항목 먼저, 이미 표시된 항목은 다시 살아났는지 뒤에 확인
    const ordered = [...all.filter((f) => !f.unavail), ...all.filter((f) => f.unavail)];
    const batch = ordered.slice(0, 30);
    setAvailCheck({ phase: "scanning", done: 0, total: batch.length, remaining: ordered.length - batch.length, results: [] });
    const results: { fav: Favorite; avail: Availability }[] = [];
    for (let i = 0; i < batch.length; i++) {
      const fav = batch[i];
      let avail: Availability = { state: "unknown", reason: "확인하지 못했어요" };
      if (canCheckAvailability(fav.provider)) {
        try {
          const r = await fetch("/api/check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: fav.url }),
          });
          if (r.ok) avail = (await r.json()) as Availability;
        } catch {
          /* 확인 불가로 둠 */
        }
      } else {
        avail = { state: "unknown", reason: "이 플랫폼은 서버에서 확인할 수 없어요" };
      }
      results.push({ fav, avail });
      setAvailCheck((c) => (c ? { ...c, done: i + 1, results: [...results] } : c));
      if (i + 1 < batch.length) await new Promise((res) => setTimeout(res, 150));
    }
    setAvailCheck((c) => (c ? { ...c, phase: "preview", results } : c));
  };

  const applyAvailMarks = (alsoDelete: boolean) => {
    if (!availCheck) return;
    const now = Date.now();
    const marks = new Map<string, { reason: string; checkedAt: number } | null>();
    const dead: string[] = [];
    for (const { fav, avail } of availCheck.results) {
      if (avail.state === "unavailable") {
        marks.set(fav.key, { reason: avail.reason, checkedAt: now });
        dead.push(fav.key);
      } else if (avail.state === "ok" && fav.unavail) {
        marks.set(fav.key, null); // 다시 이용 가능해짐
      }
    }
    if (alsoDelete && dead.length && !window.confirm(`이용 불가 ${dead.length}개를 삭제할까요? 되돌리기로 복원할 수 있어요.`)) return;
    const before = lib;
    let next = markAvailability(lib, marks);
    if (alsoDelete) next = removeFavorites(next, dead);
    setLib(next);
    setAvailCheck(null);
    showToast({
      msg: alsoDelete
        ? `🚫 이용 불가 ${dead.length}개를 삭제했습니다`
        : `🚫 이용 불가 ${dead.length}개에 표시했습니다`,
      undo: before,
    });
  };

  // ── 공유: 아이폰 공유 창(카카오톡·메시지 등). 지원하지 않는 브라우저는 복사 ──
  const share = async (data: { title?: string; text?: string; url?: string }) => {
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch {
        /* 사용자가 공유 창을 닫음 */
      }
      return;
    }
    const plain = [data.text, data.url].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(plain);
      showToast({ msg: "📋 복사했습니다. 메시지에 붙여 넣어 보내세요" });
    } catch {
      window.prompt("아래 내용을 복사해 보내세요", plain);
    }
  };
  const shareOne = (f: { title: string; url: string; start: number; note?: string }) =>
    share({
      title: f.title,
      text: `🎬 ${f.title}${f.start > 0 ? ` (${formatTime(f.start)}부터)` : ""}${f.note ? `\n💬 ${f.note}` : ""}`,
      url: shareUrl(f.url, f.start),
    });
  const shareList = (list: Favorite[]) => {
    if (!list.length) return;
    const fname = folder === NO_FOLDER ? "폴더 없음" : folder;
    share({
      title: `다시 볼 영상${fname ? ` · ${fname}` : ""}`,
      text: shareListText(list, { folder: fname, toUrl: (f) => shareUrl(f.url, f.start), fmtTime: formatTime }),
    });
  };

  const deleteFav = (f: Favorite) => {
    const before = lib;
    setLib(removeFavorite(lib, f.key));
    setEditing(null);
    showToast({ msg: `'${short(f.title)}' 삭제`, undo: before });
  };

  const togglePick = (key: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const exitSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  const doBulkFolder = (name: string) => {
    const before = lib;
    setLib(setFavoritesFolder(lib, picked, name));
    const icon = (lib.locked ?? []).includes(name) ? "🔒" : "📁";
    showToast({ msg: `${picked.size}개를 ${name ? `${icon} '${name}' 폴더로` : "폴더 없음으로"} 옮겼습니다`, undo: before });
    exitSelecting();
  };
  const bulkFolder = (name: string) => {
    if (!picked.size) return;
    // 잠긴 폴더에 저장할 때도 확인(비밀번호/Face ID). 저장이 끝나도 폴더는 열지 않음
    if ((lib.locked ?? []).includes(name) && openLocked !== name) {
      askUnlock({ saveTo: name, then: () => doBulkFolder(name) });
      return;
    }
    doBulkFolder(name);
  };
  const bulkNewFolder = () => {
    const name = window.prompt("새 폴더 이름 (예: 요리, 운동, 강의)")?.trim();
    if (name) bulkFolder(name.slice(0, 40));
  };
  const bulkDelete = () => {
    if (!picked.size) return;
    if (!window.confirm(`선택한 영상 ${picked.size}개를 삭제할까요?`)) return;
    const before = lib;
    setLib(removeFavorites(lib, picked));
    showToast({ msg: `${picked.size}개 삭제`, undo: before });
    exitSelecting();
  };

  const vis = useMemo(() => visibleLibrary(lib, openLocked), [lib, openLocked]);
  const lockedSet = useMemo(() => new Set(lib.locked ?? []), [lib.locked]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    let none = 0;
    for (const f of lib.favorites) {
      if (f.folder) m.set(f.folder, (m.get(f.folder) ?? 0) + 1);
      else none++;
    }
    return { m, none };
  }, [lib.favorites]);

  const shown = useMemo(
    () => filterFavorites(vis.favorites, { folder, query, sort }),
    [vis.favorites, folder, query, sort],
  );

  const newFolder = () => {
    const name = window.prompt("새 폴더 이름 (예: 요리, 운동, 강의)")?.trim();
    if (!name) return;
    setLib((l) => addFolder(l, name.slice(0, 40)));
    setFolder(name.slice(0, 40));
  };

  // ── 백업 ──
  const exportBackup = () => {
    const blob = new Blob([JSON.stringify(lib, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `vidbox-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importBackup = async (file: File) => {
    try {
      const incoming = normalizeLibrary(JSON.parse(await file.text()));
      const before = lib;
      const merged = mergeLibrary(lib, incoming);
      setLib(merged);
      showToast({ msg: `가져오기: 즐겨찾기 ${merged.favorites.length - before.favorites.length}개 추가`, undo: before });
    } catch {
      showToast({ msg: "백업 파일을 읽지 못했습니다" });
    }
  };

  // ── 화면 ──
  const v = cur?.video;
  const ratioClass = v?.vertical ? "player vertical" : "player";
  // 플레이어에 넣을 주소: 공유 주소면 서버가 푼 원래 주소 (못 풀면 공유 주소 그대로)
  const ev = (v && embedV?.key === v.key && embedV.video) || v;
  // 공유 주소를 원래 주소로 푸는 동안만 썸네일 미리보기. 다 풀리면 바로 플레이어(▶ 한 번만 누르면 재생)
  const showPreview = !!v && PREVIEW_FIRST.has(v.provider) && !!embedV && embedV.key === v.key && embedV.pending;
  const resolving = !!v && embedV?.key === v.key && embedV.pending;

  return (
    <div className={cur && !(cur.video.provider === "web" && !webConfirmed) ? "app playing" : "app"}>
      <header className="top">
        <button className="logo" onClick={() => setCur(null)} aria-label="처음 화면">
          <span aria-hidden>🎬</span> VidBox
        </button>
        <button
          type="button"
          className="addlink"
          aria-expanded={showUrl}
          onClick={() => {
            setShowUrl((s) => !s);
            setInputError("");
          }}
        >
          {showUrl ? "닫기" : "＋ 링크 추가"}
        </button>
        {showUrl && (
        <form
          className="urlbar"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            openInput(input);
          }}
        >
          <input
            autoFocus
            type="text"
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="동영상 주소 붙여넣기 (YouTube, Vimeo, Twitch …)"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setInputError("");
            }}
            aria-label="동영상 주소"
          />
          {input ? (
            <button type="submit" className="go">재생</button>
          ) : (
            <button type="button" className="go" onClick={pasteAndPlay}>붙여넣기</button>
          )}
        </form>
        )}
      </header>
      {inputError && <p className="error" role="alert">{inputError}</p>}

      {cur && v && (
        <section className="now">
          {v.provider === "web" && !webConfirmed ? (
            <WebWarn url={v.url} onTry={() => setWebConfirmed(true)} onClose={() => setCur(null)} />
          ) : showPreview ? (
            <Preview
              title={cur.title}
              thumb={cur.thumb}
              label={PROVIDER_LABEL[v.provider]}
              url={v.url}
              vertical={!!v.vertical}
              busy={resolving}
              onPlay={() => {}}
            />
          ) : (
            <div className={ratioClass}>
              {v.provider === "file" ? (
                <video
                  ref={videoRef}
                  key={cur.nonce}
                  src={embedUrl(v, { hostname, start: cur.start })}
                  controls
                  playsInline
                  autoPlay
                  preload="metadata"
                />
              ) : (
                <iframe
                  key={cur.nonce}
                  src={embedUrl(ev!, { hostname, start: cur.start })}
                  title={cur.title}
                  sandbox={PLAYER_SANDBOX}
                  allow={PLAYER_ALLOW}
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              )}
              {locked && (
                <div className="lock" onClick={() => showToast({ msg: "화면 잠금 중 — 🔓 버튼으로 풀어 주세요" })}>
                  <span>🔒 잠금</span>
                </div>
              )}
            </div>
          )}

          {!(v.provider === "web" && !webConfirmed) && (
          <div className="nowinfo">
            <h1 className="title">{cur.title === v.url && OEMBED.has(v.provider) ? "제목 불러오는 중…" : cur.title}</h1>
            <div className="meta">
              <span className="badge">{PROVIDER_LABEL[v.provider]}</span>
              {cur.start > 0 && <span>{formatTime(cur.start)}부터</span>}
              <button className="shield" onClick={() => setShowShield((s) => !s)} aria-expanded={showShield}>
                🛡 광고 링크 차단 중
              </button>
            </div>
            {showShield && (
              <p className="shieldinfo">
                플레이어 안의 광고·로고·“원본 사이트에서 보기” 링크를 눌러도 <b>새 창이 열리거나 이 화면이 다른 곳으로 넘어가지 않습니다</b>
                (플레이어를 새 창·페이지 이동 권한이 없는 격리 영역에 넣음). 영상 속에 그려진 광고 자체는 사이트에 따라 남을 수 있습니다.
              </p>
            )}
            <div className="actions">
              <button className={curFav ? "fav on" : "fav"} onClick={toggleFavorite}>
                {curFav ? "★ 저장됨" : "☆ 다시 볼 영상"}
              </button>
              {curFav && <button onClick={() => setEditing(curFav)}>✎ 폴더·메모</button>}
              {v.provider !== "file" && (
                <button onClick={() => setLocked((l) => !l)} aria-pressed={locked}>
                  {locked ? "🔓 잠금 풀기" : "🔒 화면 잠금"}
                </button>
              )}
              {v.provider !== "web" && (
                <button onClick={toggleVertical} aria-pressed={!!v.vertical}>
                  {v.vertical ? "🖥 가로 화면" : "📱 세로 화면"}
                </button>
              )}
              {v.provider !== "web" && <button onClick={() => setCastOpen(true)}>📺 TV로 보기</button>}
              <button
                onClick={() =>
                  shareOne(curFav ?? { title: cur.title === v.url ? defaultTitle(v) : cur.title, url: v.url, start: cur.start })
                }
              >
                📤 공유
              </button>
              <button onClick={() => setCur(null)}>✕ 닫기</button>
            </div>
            {PREVIEW_FIRST.has(v.provider) && (
              <p className="hint">
                {PROVIDER_LABEL[v.provider]} 플레이어의 ▶를 눌러야 재생됩니다. 그래도 안 되면 영상 주인이 외부 재생을 막은 경우입니다 →{" "}
                <a className="btnlink" href={v.url} target="_blank" rel="noopener noreferrer">
                  ↗ {PROVIDER_LABEL[v.provider]} 앱에서 보기
                </a>
              </p>
            )}
            {castingTo && <p className="casting">📺 {castingTo}에서 재생 중 — TV 리모컨이나 크롬 전송 메뉴로 조절할 수 있습니다.</p>}
            {!PREVIEW_FIRST.has(v.provider) && (
            <p className="hint">
              재생이 안 되면 영상 주인이 외부 재생을 막은 경우입니다 →{" "}
              <a href={v.url} target="_blank" rel="noopener noreferrer">원본 사이트에서 열기</a>
            </p>
            )}
          </div>
          )}
        </section>
      )}

      <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "fav"} onClick={() => setTab("fav")}>
          ★ 다시 볼 영상 <span className="count">{vis.favorites.length}</span>
        </button>
        <button role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}>
          🕘 최근 본 영상 <span className="count">{vis.history.length}</span>
        </button>
      </nav>

      {tab === "fav" ? (
        <section className="list">
          <div className="chips">
            <button className={folder === "" ? "chip on" : "chip"} onClick={() => setFolder("")}>
              전체 {vis.favorites.length}
            </button>
            {lib.folders.map((f) =>
              lockedSet.has(f) && openLocked !== f ? (
                <button key={f} className="chip locked" onClick={() => askUnlock({ folder: f })} aria-label={`잠긴 폴더 ${f} 열기`}>
                  🔒 {f}
                </button>
              ) : (
                <button key={f} className={folder === f ? "chip on" : "chip"} onClick={() => setFolder(f)}>
                  {lockedSet.has(f) ? "🔓" : "📁"} {f} {counts.m.get(f) ?? 0}
                </button>
              ),
            )}
            {counts.none > 0 && lib.folders.length > 0 && (
              <button className={folder === NO_FOLDER ? "chip on" : "chip"} onClick={() => setFolder(NO_FOLDER)}>
                폴더 없음 {counts.none}
              </button>
            )}
            <button className="chip add" onClick={newFolder}>＋ 폴더</button>
            {vis.favorites.length > 0 && (
              <button
                className="chip add"
                onClick={() => void startAvailCheck()}
                title="삭제·비공개·죽은 링크가 확실한 항목만 찾아 표시하기"
              >
                🔎 이용 불가 확인
              </button>
            )}
            {cleanupCandidates.length > 0 && (
              <button
                className="chip add"
                onClick={() => void startCleanup()}
                title="제목·요약을 가져와 채우고 폴더까지 분류하기"
              >
                🪄 콘텐츠 정리
              </button>
            )}
            {openLocked && (
              <button className="chip" onClick={() => setFolder("")}>
                🔒 잠그기
              </button>
            )}
          </div>
          {vis.favorites.length > 0 && (
            <div className="filters">
              <input
                type="search"
                placeholder="제목·메모 검색"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="즐겨찾기 검색"
              />
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="정렬">
                <option value="added">최근 저장순</option>
                <option value="played">최근 재생순</option>
                <option value="title">제목순</option>
              </select>
              <button
                className="sharelist"
                onClick={() => shareList(shown)}
                disabled={!shown.length}
                aria-label={`보이는 영상 ${shown.length}개 목록 공유`}
                title="보이는 목록 공유"
              >
                📤
              </button>
              <button
                className={selecting ? "sharelist on" : "sharelist"}
                onClick={() => (selecting ? exitSelecting() : setSelecting(true))}
                aria-pressed={selecting}
                title="여러 개 골라 폴더 지정·삭제"
              >
                {selecting ? "✕" : "☑"}
              </button>
            </div>
          )}
          {selecting && (
            <div className="bulkbar">
              <span className="bulkcount">{picked.size}개 선택</span>
              <button onClick={() => setPicked(new Set(shown.map((f) => f.key)))} disabled={!shown.length}>
                보이는 것 모두
              </button>
              <select
                value=""
                disabled={!picked.size}
                aria-label="선택한 영상 폴더 지정"
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "__new") bulkNewFolder();
                  else if (v) bulkFolder(v === NO_FOLDER ? "" : v);
                }}
              >
                <option value="">📁 폴더 지정…</option>
                <option value={NO_FOLDER}>폴더 없음</option>
                {lib.folders.map((f) => (
                  <option key={f} value={f}>
                    {lockedSet.has(f) ? "🔒" : "📁"} {f}
                  </option>
                ))}
                <option value="__new">＋ 새 폴더…</option>
              </select>
              {shown.some((f) => f.unavail) && (
                <button
                  onClick={() => setPicked(new Set(shown.filter((f) => f.unavail).map((f) => f.key)))}
                  title="이용 불가로 표시된 항목만 선택"
                >
                  🚫 이용 불가만
                </button>
              )}
              <button onClick={startSelectedCleanup} disabled={!picked.size} title="선택한 항목만 제목·요약·폴더 정리">
                🪄 선택 정리
              </button>
              <button className="bulkdel" onClick={bulkDelete} disabled={!picked.size}>
                🗑 삭제
              </button>
            </div>
          )}
          {vis.favorites.length === 0 ? (
            <div className="empty">
              <p>아직 저장한 영상이 없습니다.</p>
              <p>영상을 재생한 뒤 <b>☆ 다시 볼 영상</b>을 누르면 여기에 모입니다.</p>
            </div>
          ) : shown.length === 0 ? (
            <p className="empty">조건에 맞는 영상이 없습니다.</p>
          ) : (
            <ul className="cards">
              {shown.map((f) => (
                <li
                  key={f.key}
                  className={`card${cur?.video.key === f.key ? " playing" : ""}${selecting && picked.has(f.key) ? " picked" : ""}${f.unavail ? " unavailable" : ""}`}
                >
                  <button
                    className="cardmain"
                    aria-pressed={selecting ? picked.has(f.key) : undefined}
                    onClick={() => {
                      if (selecting) return togglePick(f.key);
                      const pv = parseVideoUrl(f.url);
                      if (!pv) return;
                      const go = () =>
                        play(f.vertical === undefined ? pv : { ...pv, vertical: f.vertical }, { title: f.title, thumb: f.thumb, start: f.start });
                      if (f.unavail) {
                        showToast({
                          msg: `🚫 이용 불가로 표시된 콘텐츠예요. ${f.unavail.reason}`,
                          action: { label: "그래도 재생", run: go },
                        });
                        return;
                      }
                      go();
                    }}
                  >
                    {selecting && <span className={picked.has(f.key) ? "check on" : "check"} aria-hidden>{picked.has(f.key) ? "✓" : ""}</span>}
                    <Thumb src={f.thumb} url={f.url} label={PROVIDER_LABEL[f.provider]} />
                    <span className="ctext">
                      <span className="ctitle">{f.title}</span>
                      <span className="cmeta">
                        {f.unavail && <span className="unavailbadge">🚫 이용 불가</span>}
                        {PROVIDER_LABEL[f.provider]}
                        {f.folder && ` · 📁 ${f.folder}`}
                        {f.start > 0 && ` · ${formatTime(f.start)}부터`}
                        {f.playCount > 0 && ` · ${f.playCount}회`}
                      </span>
                      {f.unavail && <span className="cnote">{f.unavail.reason}</span>}
                      {f.note && <span className="cnote">{f.note}</span>}
                    </span>
                  </button>
                  {!selecting && <button className="edit" onClick={() => setEditing(f)} aria-label={`${f.title} 편집`}>✎</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="list">
          {vis.history.length === 0 ? (
            <p className="empty">최근 본 영상이 없습니다.</p>
          ) : (
            <>
              <ul className="cards">
                {vis.history.map((h) => {
                  const isFav = lib.favorites.some((f) => f.key === h.key);
                  return (
                    <li key={h.key} className="card">
                      <button
                        className="cardmain"
                        onClick={() => {
                          const pv = parseVideoUrl(h.url);
                          if (pv) play(pv, { title: h.title, thumb: h.thumb, start: 0 });
                        }}
                      >
                        <Thumb src={h.thumb} url={h.url} label={PROVIDER_LABEL[h.provider]} />
                        <span className="ctext">
                          <span className="ctitle">{h.title}</span>
                          <span className="cmeta">
                            {PROVIDER_LABEL[h.provider]} · {timeAgo(h.at)}
                          </span>
                        </span>
                      </button>
                      <button
                        className={isFav ? "edit on" : "edit"}
                        aria-label={isFav ? "즐겨찾기됨" : "다시 볼 영상에 저장"}
                        onClick={() => {
                          if (isFav) return;
                          setLib((l) => addFavorite(l, { ...h, start: 0 }));
                          showToast({ msg: "★ 다시 볼 영상에 저장했습니다" });
                        }}
                      >
                        {isFav ? "★" : "☆"}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                className="link"
                onClick={() => {
                  const before = lib;
                  setLib(clearHistory(lib));
                  showToast({ msg: "최근 본 영상을 지웠습니다", undo: before });
                }}
              >
                최근 본 영상 모두 지우기
              </button>
            </>
          )}
        </section>
      )}

      <details className="more">
        <summary>설정 · 백업 · 사용법</summary>
        <div className="morebody">
          <h3>지원 사이트</h3>
          <p>YouTube(일반·Shorts·재생목록), Vimeo, Dailymotion, Twitch(다시보기·클립·생방송), 네이버TV, SOOP 다시보기, TikTok, Instagram 릴스, Facebook, Bilibili, 영상 파일 주소(.mp4 등). naver.me 같은 단축 주소도 열립니다. 그 밖의 주소는 차단 모드로 열어 볼 수 있습니다.</p>
          <h3>광고 링크 차단</h3>
          <p>플레이어는 새 창 열기·페이지 이동 권한이 없는 격리 영역에서 돌아갑니다. 광고를 실수로 눌러도 다른 사이트로 넘어가지 않습니다. 아이들에게 보여 줄 때는 <b>🔒 화면 잠금</b>으로 플레이어 터치 자체를 막을 수 있습니다.</p>
          <h3>📲 단축어로 저장하기</h3>
          <p>YouTube 등에서 <b>[공유] → VidBox에 저장</b>을 누르면 앱을 열지 않아도 다시 볼 영상에 등록됩니다. 아이폰 <b>단축어</b> 앱에서 한 번만 만들어 두세요.</p>
          <ol className="caststeps">
            <li>단축어 앱 → <b>＋</b> → 이름 <b>VidBox에 저장</b></li>
            <li>아래 <b>ⓘ(정보)</b> → <b>공유 시트에서 보기</b> 켜기 (받는 유형: URL, 텍스트)</li>
            <li>동작 추가 <b>URL 내용 가져오기</b>
              <br />· URL: <code>{`https://${hostname}/api/save`}</code>
              <br />· 방법: <b>POST</b>
              <br />· 헤더: <code>x-vidbox-key</code> = 앱 비밀번호
              <br />· 요청 본문: <b>JSON</b> → 키 <code>url</code>(텍스트) = <b>단축어 입력</b>
              <br />· (선택) 키 <code>folder</code> = 폴더 이름 (예: 요리)
            </li>
            <li>동작 추가 <b>알림 보기</b> → 내용: <b>URL의 내용</b> (저장 결과가 알림으로 나옵니다)</li>
          </ol>
          <p>공유 시트 없이 실행하면: 단축어 ⓘ → <b>입력이 없는 경우: 클립보드 사용</b>으로 복사한 주소를 저장할 수 있습니다.</p>
          <h3>바로 열기 주소</h3>
          <p>
            <code>{`https://${hostname}/?url=영상주소`}</code> 형식으로 열면 바로 재생됩니다(아이폰 단축어·북마크에 활용).
          </p>
          {lockEnabled && (
            <>
              <h3>😀 Face ID로 잠긴 폴더 열기</h3>
              {!faceOk ? (
                <p>이 기기·브라우저에서는 Face ID를 쓸 수 없습니다. 잠긴 폴더는 로그인 비밀번호로 열 수 있습니다.</p>
              ) : faceOn ? (
                <p>
                  이 기기에 등록됨 — 잠긴 폴더를 누르면 Face ID로 바로 열립니다. 실패하거나 취소하면 비밀번호를 물어봅니다.{" "}
                  <button
                    onClick={() => {
                      clearFaceId();
                      setFaceOn(false);
                      showToast({ msg: "이 기기의 Face ID 사용을 껐습니다 — 이제 비밀번호로 엽니다" });
                    }}
                  >
                    Face ID 끄기
                  </button>
                </p>
              ) : (
                <p>
                  비밀번호 대신 Face ID로 잠긴 폴더를 열 수 있습니다. 등록은 기기마다 한 번, 로그인 비밀번호 확인 후 진행합니다.{" "}
                  <button className="primary" onClick={() => setFaceSetup(true)}>
                    Face ID 등록
                  </button>
                </p>
              )}
            </>
          )}
          {lib.folders.length > 0 && (
            <>
              <h3>폴더 관리</h3>
              <ul className="folders">
                {lib.folders.map((f) => (
                  <li key={f}>
                    {lockedSet.has(f) ? "🔒" : "📁"} {f} ({lockedSet.has(f) ? "잠김" : counts.m.get(f) ?? 0})
                    {lockEnabled && (
                      <button
                        onClick={() => {
                          if (lockedSet.has(f)) {
                            askUnlock({
                              then: () => {
                                setLib((l) => setFolderLock(l, f, false));
                                showToast({ msg: `🔓 폴더 '${f}' 잠금을 풀었습니다` });
                              },
                            });
                          } else {
                            setLib((l) => setFolderLock(l, f, true));
                            if (folder === f) setFolder("");
                            showToast({ msg: `🔒 폴더 '${f}'를 잠갔습니다 — ${faceOn ? "Face ID나 " : ""}로그인 비밀번호로 열 수 있습니다` });
                          }
                        }}
                      >
                        {lockedSet.has(f) ? "잠금 풀기" : "🔒 잠그기"}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        const del = () => {
                          setLib((l) => removeFolder(l, f));
                          if (folder === f) setFolder("");
                          showToast({ msg: `폴더 '${f}' 삭제 (영상은 남음)`, undo: lib });
                        };
                        if (lockedSet.has(f)) askUnlock({ then: del });
                        else del();
                      }}
                    >
                      삭제
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="srcurl">버전 {BUILD_ID.slice(0, 7)}</p>
          <h3>가로 화면</h3>
          <p>휴대폰을 가로로 돌리면 재생 중인 영상이 화면 전체로 보이고, 세로로 돌리면 원래 화면으로 돌아옵니다.</p>
          <h3>잠그기</h3>
          <form method="post" action="/api/logout">
            <button>로그아웃 (다음에 열 때 비밀번호 다시 입력)</button>
          </form>
          <h3>자동 폴더 정리</h3>
          <p>웹 글 링크는 실제 제목과 요약을 가져와 채우고, 폴더를 고르지 않으면 제목·메모의 단어로 폴더를 자동으로 정합니다(음악·뉴스·시사·스포츠·요리·여행·게임·코미디·IT·개발·교육·강의·영화·드라마). 폴더 칩 옆 <b>🪄 콘텐츠 정리</b>로 기존 항목도 제목·요약·폴더를 미리보기 후 한 번에 정리할 수 있습니다.</p>
          <h3>이용 불가 확인</h3>
          <p>
            폴더 칩 옆 <b>🔎 이용 불가 확인</b>으로 삭제·비공개·죽은 링크를 점검할 수 있습니다. 확실한 경우만
            🚫 이용 불가로 표시하고 흐리게 보여 주며, 콘텐츠 정리 대상에서 제외합니다. Facebook·Instagram·Threads 등은
            정상이어도 서버에서 확인할 수 없어 판정하지 않습니다. 자동 삭제는 하지 않고, 삭제는 미리보기에서 확인한 뒤에만
            하며 되돌릴 수 있습니다.
          </p>
          <h3>백업</h3>
          <p>즐겨찾기는 이 기기 브라우저에 저장됩니다. 기기를 옮길 때는 백업 파일로 옮겨 주세요.</p>
          <div className="row">
            <button onClick={exportBackup}>백업 파일 저장</button>
            <label className="filebtn">
              백업 가져오기
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importBackup(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      </details>

      {castOpen && cur && (
        <CastSheet
          video={cur.video}
          title={cur.title}
          getTime={() => videoRef.current?.currentTime ?? cur.start}
          onCasting={(name) => {
            videoRef.current?.pause();
            setCastingTo(name);
            setCastOpen(false);
          }}
          onClose={() => setCastOpen(false)}
        />
      )}

      {unlockFor && (
        <UnlockSheet
          folder={unlockFor.folder}
          saveTo={unlockFor.saveTo}
          note={unlockFor.note}
          face={faceOn}
          onFace={() => unlockWithFaceId().then((r) => (r.ok ? finishUnlock(unlockFor) : faceFailed(r)))}
          onClose={() => setUnlockFor(null)}
          onOpen={() => finishUnlock(unlockFor)}
        />
      )}

      {faceSetup && (
        <FaceIdSheet
          onClose={() => setFaceSetup(false)}
          onDone={() => {
            setFaceSetup(false);
            setFaceOn(true);
            showToast({ msg: "😀 Face ID를 등록했습니다 — 잠긴 폴더를 누르면 Face ID로 열립니다" });
          }}
        />
      )}

      {editing && (
        <EditSheet
          fav={editing}
          folders={lib.folders}
          locked={lockedSet}
          onClose={() => setEditing(null)}
          onSave={(patch) => {
            const apply = () => {
              setLib((l) => updateFavorite(l, editing.key, patch));
              setEditing(null);
              showToast({ msg: "저장했습니다" });
            };
            // 잠긴 폴더로 새로 옮길 때는 확인 후 저장(폴더는 열지 않음)
            if (patch.folder && patch.folder !== editing.folder && lockedSet.has(patch.folder) && openLocked !== patch.folder) {
              askUnlock({ saveTo: patch.folder, then: apply });
              return;
            }
            apply();
          }}
          onDelete={() => deleteFav(editing)}
          onShare={(f) => shareOne(f)}
        />
      )}

      {cleanup && (
        <div className="sheetbg" onClick={() => cleanup.phase === "preview" && setCleanup(null)}>
          <div className="sheet" role="dialog" aria-label="콘텐츠 정리 미리보기" onClick={(e) => e.stopPropagation()}>
            <h2>🪄 콘텐츠 정리</h2>
            {cleanup.phase === "scanning" ? (
              <p className="srcurl">링크 내용을 가져오는 중… {cleanup.done}/{cleanup.total}개 확인했어요.</p>
            ) : cleanup.proposals.length ? (
              <>
                <p className="srcurl">
                  제목 교체 {cleanup.proposals.filter((x) => x.title).length}개 · 요약 채움{" "}
                  {cleanup.proposals.filter((x) => x.note).length}개 · 폴더 분류{" "}
                  {cleanup.proposals.filter((x) => x.folder).length}개
                  {cleanup.failed > 0 && <> · 가져오기 실패 {cleanup.failed}개(그대로 둠)</>}
                  {cleanup.remaining > 0 && <> · 남은 {cleanup.remaining}개는 다음 정리에서</>}
                </p>
                <ul className="caststeps">
                  {[...cleanup.proposals.reduce((m, x) => (x.folder ? m.set(x.folder, (m.get(x.folder) ?? 0) + 1) : m), new Map<string, number>())].map(
                    ([f, n]) => (
                      <li key={f}>📁 {f} — {n}개{lib.folders.includes(f) ? "" : " (새 폴더)"}</li>
                    ),
                  )}
                </ul>
                <ul className="caststeps">
                  {cleanup.proposals.slice(0, 8).map((x) => (
                    <li key={x.key}>
                      {x.title ? `${x.oldTitle} → ${x.title}` : x.oldTitle}
                      {x.folder ? ` · 📁 ${x.folder}` : ""}
                    </li>
                  ))}
                  {cleanup.proposals.length > 8 && <li>… 외 {cleanup.proposals.length - 8}개</li>}
                </ul>
                <p className="srcurl">직접 고친 제목·메모·폴더와 잠긴 폴더 항목은 건드리지 않아요.</p>
                <div className="row">
                  <button
                    className="primary"
                    onClick={() => {
                      const before = lib;
                      setLib(applyCleanup(lib, cleanup.proposals));
                      if (cleanup.selectedOnly) exitSelecting();
                      setCleanup(null);
                      showToast({ msg: `🪄 ${cleanup.proposals.length}개를 정리했습니다`, undo: before });
                    }}
                  >
                    이대로 정리
                  </button>
                  <button onClick={() => setCleanup(null)}>취소</button>
                </div>
              </>
            ) : (
              <>
                <p className="srcurl">
                  정리할 게 없었어요.{cleanup.failed > 0 && ` 가져오기 실패 ${cleanup.failed}개는 그대로 뒀어요.`}
                </p>
                <div className="row">
                  <button onClick={() => setCleanup(null)}>닫기</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {availCheck && (
        <div className="sheetbg" onClick={() => availCheck.phase === "preview" && setAvailCheck(null)}>
          <div className="sheet" role="dialog" aria-label="이용 불가 확인 결과" onClick={(e) => e.stopPropagation()}>
            <h2>🔎 이용 불가 확인</h2>
            {availCheck.phase === "scanning" ? (
              <p className="srcurl">링크를 확인하는 중… {availCheck.done}/{availCheck.total}개 확인했어요.</p>
            ) : (
              <>
                {(() => {
                  const dead = availCheck.results.filter((x) => x.avail.state === "unavailable");
                  const revived = availCheck.results.filter((x) => x.avail.state === "ok" && x.fav.unavail);
                  const unknown = availCheck.results.filter((x) => x.avail.state === "unknown");
                  return (
                    <>
                      <p className="srcurl">
                        이용 불가 {dead.length}개 · 정상 {availCheck.results.filter((x) => x.avail.state === "ok").length}개 ·
                        확인 불가 {unknown.length}개(그대로 둠)
                        {revived.length > 0 && <> · 다시 이용 가능 {revived.length}개(표시 해제)</>}
                        {availCheck.remaining > 0 && <> · 남은 {availCheck.remaining}개는 다음 확인에서</>}
                      </p>
                      {dead.length > 0 && (
                        <ul className="caststeps">
                          {dead.slice(0, 8).map((x) => (
                            <li key={x.fav.key}>🚫 {x.fav.title} — {x.avail.reason}</li>
                          ))}
                          {dead.length > 8 && <li>… 외 {dead.length - 8}개</li>}
                        </ul>
                      )}
                      <p className="srcurl">
                        Facebook·Instagram·Threads 등은 정상이어도 서버에서 확인할 수 없어 이용 불가로 판정하지 않아요.
                        자동으로 지우지 않으니, 표시만 하거나 확인 후 삭제하세요.
                      </p>
                      <div className="row">
                        {dead.length > 0 || revived.length > 0 ? (
                          <>
                            <button className="primary" onClick={() => applyAvailMarks(false)}>
                              이용 불가 표시하기
                            </button>
                            {dead.length > 0 && (
                              <button className="danger" onClick={() => applyAvailMarks(true)}>
                                표시하고 삭제
                              </button>
                            )}
                          </>
                        ) : null}
                        <button onClick={() => setAvailCheck(null)}>닫기</button>
                      </div>
                    </>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.msg}</span>
          {toast.undo && (
            <button
              onClick={() => {
                setLib(toast.undo!);
                setToast(null);
              }}
            >
              되돌리기
            </button>
          )}
          {toast.action && (
            <button
              onClick={() => {
                toast.action!.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function WebWarn({ url, onTry, onClose }: { url: string; onTry: () => void; onClose: () => void }) {
  const hint = pageHint(url);
  return (
    <div className="webwarn">
      <p className="srcurl">{url}</p>
      {hint ? (
        <>
          <p><b>{hint.title}</b></p>
          <p className="pre">{hint.body}</p>
        </>
      ) : (
        <>
          <p><b>재생 방법을 모르는 주소입니다</b></p>
          <p>
            지원 사이트: YouTube, Vimeo, Dailymotion, Twitch, 네이버TV, SOOP, TikTok, Instagram 릴스, Facebook, Bilibili, 영상 파일(.mp4).
            <br />
            그 밖의 사이트는 차단 모드(새 창·페이지 이동 금지)로 열어 볼 수 있지만, 사이트가 막으면 빈 화면이 됩니다.
          </p>
        </>
      )}
      <div className="row">
        {(!hint || hint.canTry) && <button className="primary" onClick={onTry}>차단 모드로 열기</button>}
        <button onClick={onClose}>닫기</button>
      </div>
    </div>
  );
}

function Preview({
  title,
  thumb,
  label,
  url,
  vertical,
  busy,
  onPlay,
}: {
  title: string;
  thumb?: string;
  label: string;
  url: string;
  vertical: boolean;
  busy: boolean;
  onPlay: () => void;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={vertical ? "preview vertical" : "preview"}>
      <button className="pvimg" onClick={onPlay} disabled={busy} aria-label="여기서 재생">
        {thumb && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt={title} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        ) : (
          <span className="pvph">{label}</span>
        )}
        <span className="pvplay">{busy ? "…" : "▶"}</span>
      </button>
      <div className="pvbody">
        <div className="pvbtns">
          <button className="primary" onClick={onPlay} disabled={busy}>
            {busy ? "영상 주소 확인 중…" : "▶ 여기서 재생"}
          </button>
          <a className="btnlink" href={url} target="_blank" rel="noopener noreferrer">
            ↗ {label} 앱에서 보기
          </a>
        </div>
        <p className="pvhint">
          {label} 영상은 로그인해야 보이거나 외부 재생을 막은 경우가 많습니다. 여기서 “이용할 수 없는 동영상”이 나오면 [{label} 앱에서 보기]를 눌러 주세요.
        </p>
      </div>
    </div>
  );
}

function Thumb({ src, url, label }: { src?: string; url?: string; label: string }) {
  const [broken, setBroken] = useState(false);
  // 저장된 썸네일이 없어도 주소에서 알 수 있으면(YouTube 등) 그걸로 표시
  const derived = src ?? (url ? parseVideoUrl(url)?.thumb : undefined);
  if (!derived || broken)
    return (
      <span className="thumb ph" aria-hidden>
        <span className="phplay">▶</span>
        <span>{label}</span>
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="thumb" src={derived} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  );
}

type UnlockReq = { folder?: string; saveTo?: string; then?: () => void; note?: string };

function UnlockSheet({
  folder,
  saveTo,
  note,
  face,
  onFace,
  onClose,
  onOpen,
}: {
  folder?: string;
  saveTo?: string;
  note?: string;
  face: boolean;
  onFace: () => Promise<string | void>;
  onClose: () => void;
  onOpen: () => void;
}) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState(note ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (face) void prefetchChallenge();
  }, [face]);
  return (
    <div className="sheetbg" onClick={onClose}>
      <form
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!pw || busy) return;
          setBusy(true);
          setErr("");
          try {
            const r = await fetch("/api/unlock", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password: pw }),
            });
            if (r.ok) return onOpen();
            setErr(
              r.status === 429
                ? "여러 번 틀려서 잠시 막혔습니다. 10분 뒤 다시 시도해 주세요."
                : r.status === 409
                  ? "앱 비밀번호가 설정돼 있지 않아 잠긴 폴더를 열 수 없습니다."
                  : "비밀번호가 맞지 않습니다.",
            );
            setPw("");
          } catch {
            setErr("연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>🔒 {saveTo ? `잠긴 폴더 '${saveTo}'에 저장` : folder ? `잠긴 폴더 '${folder}'` : "잠긴 폴더"}</h2>
        {face && (
          <button
            type="button"
            className="primary faceid"
            onClick={() => {
              setErr("");
              if (!faceIdReadyNow()) {
                setErr("Face ID 준비 중입니다. 잠시 뒤 다시 눌러 주세요.");
                void prefetchChallenge();
                return;
              }
              void onFace().then((m) => m && setErr(m));
            }}
          >
            😀 Face ID로 열기
          </button>
        )}
        <p className="pvhint">{face ? "또는 " : ""}앱에 들어올 때 쓰는 로그인 비밀번호를 넣어 주세요.</p>
        <label>
          비밀번호
          <input
            type="password"
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoFocus={!face}
          />
        </label>
        {err && <p className="error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row">
          <button type="submit" className="primary" disabled={!pw || busy}>
            {busy ? "확인 중…" : saveTo ? "확인하고 저장" : "열기"}
          </button>
          <button type="button" onClick={onClose}>취소</button>
        </div>
      </form>
    </div>
  );
}

/** Face ID 등록: ① 로그인 비밀번호 확인 → ② [Face ID 등록하기]를 눌러 Face ID 촬영 (아이폰은 탭 직후에만 Face ID를 띄울 수 있어 두 단계) */
function FaceIdSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [step, setStep] = useState<"pw" | "face">("pw");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void prefetchChallenge();
  }, []);
  const MSG: Record<string, string> = {
    cancel: "Face ID 등록을 취소했습니다.",
    "no-challenge": "준비 중입니다. 잠시 뒤 다시 눌러 주세요.",
    wrong: "비밀번호가 맞지 않습니다.",
    "too-many": "여러 번 틀려서 잠시 막혔습니다. 10분 뒤 다시 시도해 주세요.",
    failed: "등록하지 못했습니다. 다시 시도해 주세요.",
    network: "연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
  };
  return (
    <div className="sheetbg" onClick={onClose}>
      <form
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (step !== "pw" || !pw || busy) return;
          setBusy(true);
          setErr("");
          try {
            const r = await fetch("/api/unlock", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password: pw }),
            });
            if (r.ok) setStep("face");
            else setErr(r.status === 429 ? MSG["too-many"] : MSG.wrong);
          } catch {
            setErr(MSG.network);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>😀 Face ID 등록</h2>
        {step === "pw" ? (
          <>
            <p className="pvhint">먼저 로그인 비밀번호를 확인합니다.</p>
            <label>
              비밀번호
              <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
            </label>
          </>
        ) : (
          <p className="pvhint">비밀번호를 확인했습니다. 아래 버튼을 누르고 Face ID를 확인하면 등록됩니다. (아이폰이 &lsquo;패스키 저장&rsquo;을 물으면 [계속]을 눌러 주세요)</p>
        )}
        {err && <p className="error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row">
          {step === "pw" ? (
            <button type="submit" className="primary" disabled={!pw || busy}>
              {busy ? "확인 중…" : "다음"}
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => {
                setErr("");
                setBusy(true);
                registerFaceId(pw).then((r) => {
                  setBusy(false);
                  if (r.ok) return onDone();
                  setErr(MSG[r.reason]);
                  if (r.reason === "wrong") setStep("pw");
                });
              }}
            >
              {busy ? "등록 중…" : "Face ID 등록하기"}
            </button>
          )}
          <button type="button" onClick={onClose}>취소</button>
        </div>
      </form>
    </div>
  );
}

function EditSheet({
  fav,
  folders,
  locked,
  onClose,
  onSave,
  onDelete,
  onShare,
}: {
  fav: Favorite;
  folders: string[];
  locked: Set<string>;
  onClose: () => void;
  onSave: (p: Partial<Favorite>) => void;
  onDelete: () => void;
  onShare: (f: { title: string; url: string; start: number; note: string }) => void;
}) {
  const [title, setTitle] = useState(fav.title);
  const [folder, setFolder] = useState(fav.folder);
  // 저장된 폴더가 목록에 없으면(예: 단축어로 만든 폴더) 새 폴더 입력으로 보여 줌
  const [adding, setAdding] = useState(!!fav.folder && !folders.includes(fav.folder));
  const [newFolder, setNewFolder] = useState(fav.folder);
  const [note, setNote] = useState(fav.note);
  const [start, setStart] = useState(fav.start ? formatTime(fav.start) : "");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeMsg, setAnalyzeMsg] = useState("");

  // 링크 내용을 분석해 제목·메모·폴더 제안값을 폼에 채운다. 저장은 사용자가 확정.
  const analyze = async () => {
    setAnalyzing(true);
    setAnalyzeMsg("");
    try {
      const r = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: fav.url }),
      });
      const j = (await r.json()) as {
        ok?: boolean;
        error?: string;
        title?: string;
        note?: string;
        translated?: boolean;
      };
      if (!j.ok || !j.title) {
        setAnalyzeMsg(j.error ?? "링크 내용을 가져오지 못했어요. 기존 값을 유지합니다.");
        return;
      }
      setTitle(j.title);
      if (j.note) setNote(j.note);
      const suggested = classifyFolder({ title: j.title, note: j.note ?? "" }, folders, [...locked]);
      if (suggested) {
        if (folders.includes(suggested)) {
          setAdding(false);
          setFolder(suggested);
        } else {
          setAdding(true);
          setNewFolder(suggested);
        }
      }
      setAnalyzeMsg(
        `제안값을 채웠어요${j.translated ? " (한국어로 번역함)" : ""}${suggested ? ` · 폴더: ${suggested}` : ""}. 확인 후 저장하세요.`,
      );
    } catch {
      setAnalyzeMsg("링크 내용을 가져오지 못했어요. 기존 값을 유지합니다.");
    } finally {
      setAnalyzing(false);
    }
  };
  return (
    <div className="sheetbg" onClick={onClose}>
      <form
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            title: title.trim() || fav.url,
            folder: (adding ? newFolder : folder).trim().slice(0, 40),
            note: note.slice(0, 1000),
            start: parseTime(start),
          });
        }}
      >
        <h2>다시 볼 영상 편집</h2>
        {fav.unavail && (
          <p className="srcurl" role="status">
            🚫 이용 불가로 표시된 콘텐츠예요. {fav.unavail.reason} 링크 분석·콘텐츠 정리 대상에서 제외됩니다.
          </p>
        )}
        <button type="button" onClick={() => void analyze()} disabled={analyzing}>
          {analyzing ? "🔍 분석 중…" : "🔍 링크 분석해서 정리"}
        </button>
        {analyzeMsg && <p className="srcurl" role="status">{analyzeMsg}</p>}
        <label>
          제목
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        </label>
        <div className="field">
          <span className="fieldname" id="vb-folder-label">폴더</span>
          <div className="chips wrap" role="radiogroup" aria-labelledby="vb-folder-label">
            <button
              type="button"
              role="radio"
              aria-checked={!adding && folder === ""}
              className={!adding && folder === "" ? "chip on" : "chip"}
              onClick={() => {
                setAdding(false);
                setFolder("");
              }}
            >
              폴더 없음
            </button>
            {folders.map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={!adding && folder === f}
                className={!adding && folder === f ? "chip on" : "chip"}
                onClick={() => {
                  setAdding(false);
                  setFolder(f);
                }}
              >
                {locked.has(f) ? "🔒" : "📁"} {f}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={adding}
              className={adding ? "chip add on" : "chip add"}
              onClick={() => {
                setAdding(true);
                setNewFolder("");
              }}
            >
              ＋ 새 폴더
            </button>
          </div>
          {adding && (
            <input
              aria-label="새 폴더 이름"
              value={newFolder}
              onChange={(e) => setNewFolder(e.target.value)}
              placeholder="예: 요리"
              maxLength={40}
              autoFocus
            />
          )}
        </div>
        <label>
          시작 위치
          <input
            value={start}
            onChange={(e) => setStart(e.target.value)}
            placeholder="예: 3:15 (비우면 처음부터)"
            inputMode="numeric"
          />
        </label>
        <label>
          메모
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} placeholder="예: 7분부터 양념 비율" />
        </label>
        <p className="srcurl">{fav.url}</p>
        <div className="row">
          <button type="submit" className="primary">저장</button>
          <button type="button" onClick={onClose}>취소</button>
          <button
            type="button"
            onClick={() => onShare({ title: title.trim() || fav.title, url: fav.url, start: parseTime(start), note })}
          >
            📤 공유
          </button>
          <button type="button" className="danger" onClick={onDelete}>삭제</button>
        </div>
      </form>
    </div>
  );
}

function short(s: string) {
  return s.length > 20 ? `${s.slice(0, 20)}…` : s;
}

function timeAgo(t: number) {
  const d = (Date.now() - t) / 1000;
  if (d < 60) return "방금";
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}일 전`;
  return new Date(t).toLocaleDateString("ko-KR");
}
