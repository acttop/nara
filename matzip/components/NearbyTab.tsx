"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type LocationState } from "@/lib/client";
import { newSavedPlace, usePlaces } from "@/lib/store";
import { formatDistance, isInKorea } from "@/lib/geo";
import type { PlaceCandidate, SavedPlace } from "@/lib/types";
import { CandidateCard, type InfoSlot } from "./CandidateCard";
import { fetchPlaceInfo } from "./PlaceSheet";
import { Empty } from "./ui";
import { Directions } from "./Directions";
import { AddLinkTab } from "./AddLinkTab";
import dynamic from "next/dynamic";
const MapView = dynamic(() => import("./MapView").then((m) => m.MapView), { ssr: false });
import { remaining, useQuota } from "@/lib/quota";

const RADII = [500, 1000, 2000, 5000];
const MIN_RATINGS = [0, 4.0, 4.3, 4.5];
/** 평점 필터·정렬 시 자동으로 Google 평점을 확인할 개수 (한 번에) */
const CHECK_STEP = 15;
const RECENT_KEY = "matzip.recentRegions.v1";

type RegionResult = { items: PlaceCandidate[]; source: string; nextPageToken?: string; dropped: number };

export function NearbyTab({
  loc,
  initialText,
  openSheet,
}: {
  loc: LocationState;
  /** iOS 단축어 ?add=<공유 텍스트> → 이름·링크 검색에서 바로 분석 */
  initialText?: string;
  openSheet: (p: SavedPlace, isNew: boolean) => void;
}) {
  const places = usePlaces();
  const [q, setQ] = useState("");
  const [radius, setRadius] = useState(1000);
  const [type, setType] = useState<"FD6" | "CE7">("FD6");
  const [items, setItems] = useState<PlaceCandidate[] | null>(null);
  const [source, setSource] = useState<string>("kakao");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [infos, setInfos] = useState<Record<string, InfoSlot>>({});
  const [toast, setToast] = useState("");
  const refreshing = useRef(false);
  const [minRating, setMinRating] = useState(0);
  const [sortBy, setSortBy] = useState<"distance" | "rating">("distance");
  const [checkLimit, setCheckLimit] = useState(CHECK_STEP);
  const quota = useQuota();
  const [mode, setMode] = useState<"list" | "map">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 검색 범위: 내 주변(거리 반경) / 지역(거리 제한 없음, Google 평점 기준) / 이름·링크(특정 가게, 제한 없음)
  const [scope, setScope] = useState<"near" | "region" | "name">(initialText ? "name" : "near");
  useEffect(() => {
    if (initialText) setScope("name");
  }, [initialText]);
  const [region, setRegion] = useState("");
  const [recentRegions, setRecentRegions] = useState<string[]>([]);
  const [nextToken, setNextToken] = useState<string | undefined>();
  const [dropped, setDropped] = useState(0);
  const [searchedRegion, setSearchedRegion] = useState("");
  const [moreLoading, setMoreLoading] = useState(false);

  useEffect(() => {
    try {
      setRecentRegions(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"));
    } catch {
      /* 무시 */
    }
  }, []);

  const abroad = loc.coords != null && !isInKorea(loc.coords);

  const onRefresh = () => {
    refreshing.current = true;
    loc.refresh();
  };

  // 위치 새로고침이 끝나면 안내 + 검색 결과가 있으면 새 위치로 다시 검색
  useEffect(() => {
    if (!refreshing.current || loc.loading) return;
    refreshing.current = false;
    if (loc.error) {
      setToast(loc.error);
      setTimeout(() => setToast(""), 3500);
      return;
    }
    const moved = loc.movedM;
    setToast(
      moved == null || moved < 30
        ? "위치를 갱신했습니다 (이동 없음)"
        : `위치를 갱신했습니다 · ${formatDistance(moved)} 이동`,
    );
    setTimeout(() => setToast(""), 2500);
    if (items && scope === "near") void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.loading, loc.updatedAt]);

  /** 지역 검색 요청. 예) /api/region-search?region=구리시&q=칼국수&minRating=4 */
  const regionUrl = (r: string, rating: number, pageToken?: string) => {
    const sp = new URLSearchParams({ region: r, q: q.trim(), minRating: String(rating), type });
    if (loc.coords) {
      sp.set("lat", String(loc.coords.lat));
      sp.set("lng", String(loc.coords.lng));
    }
    if (pageToken) sp.set("pageToken", pageToken);
    return `/api/region-search?${sp}`;
  };

  const searchRegion = async (rating = minRating) => {
    const r = region.trim();
    if (!r) {
      setError("지역을 입력해 주세요. 예) 구리시, 강남역, 성수동");
      return;
    }
    if (remaining(quota) <= 0) {
      setError("오늘 Google 호출 한도를 모두 썼습니다. 내일 다시 시도하거나 설정에서 한도를 늘려 주세요.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await api<RegionResult>(regionUrl(r, rating));
      setItems(res.items);
      setSource("google");
      setNextToken(res.nextPageToken);
      setDropped(res.dropped);
      setSearchedRegion(r);
      setSelectedId(null);
      setSortBy("rating");
      const recent = [r, ...recentRegions.filter((x) => x !== r)].slice(0, 6);
      setRecentRegions(recent);
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const loadMoreRegion = async () => {
    if (!nextToken || remaining(quota) <= 0) return;
    setMoreLoading(true);
    try {
      const res = await api<RegionResult>(regionUrl(searchedRegion, minRating, nextToken));
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((c) => c.kakaoId));
        return [...(prev ?? []), ...res.items.filter((c) => !seen.has(c.kakaoId))];
      });
      setNextToken(res.nextPageToken);
      setDropped((n) => n + res.dropped);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMoreLoading(false);
    }
  };

  // 이름·링크에 다녀와도 직전 주변/지역 검색 결과를 그대로 보여 주기 위한 기억
  const lastScope = useRef<"near" | "region">("near");
  const switchScope = (s: "near" | "region" | "name") => {
    if (s === scope) return;
    setScope(s);
    if (s === "name" || s === lastScope.current) return; // 결과 유지
    lastScope.current = s;
    setItems(null);
    setError("");
    setNextToken(undefined);
    setSelectedId(null);
    // 지역 검색은 기본 ★4.0 이상
    if (s === "region") {
      if (minRating === 0) setMinRating(4.0);
      setSortBy("rating");
    } else setSortBy("distance");
  };

  // 지역 검색 중 평점 기준을 바꾸면 그 기준으로 다시 검색 (Google이 기준 이상만 돌려줌)
  const firstRating = useRef(true);
  useEffect(() => {
    if (firstRating.current) {
      firstRating.current = false;
      return;
    }
    if (scope === "region" && items && searchedRegion) void searchRegion(minRating);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minRating]);

  const search = async () => {
    if (scope === "region") return searchRegion();
    if (!loc.coords && !q.trim()) {
      setError("현재 위치를 가져오는 중입니다. 위치 권한을 허용하거나 검색어를 입력해 주세요.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const sp = new URLSearchParams({ q: q.trim(), radius: String(radius), type });
      if (loc.coords) {
        sp.set("lat", String(loc.coords.lat));
        sp.set("lng", String(loc.coords.lng));
      }
      const r = await api<{ items: PlaceCandidate[]; source: string }>(`/api/search?${sp}`);
      setItems(r.items);
      setSource(r.source);
      setCheckLimit(CHECK_STEP);
      setSelectedId(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const loadInfo = async (c: PlaceCandidate) => {
    setInfos((m) => ({ ...m, [c.kakaoId]: "loading" }));
    try {
      const info = await fetchPlaceInfo(c);
      setInfos((m) => ({ ...m, [c.kakaoId]: info }));
    } catch (e) {
      setInfos((m) => ({ ...m, [c.kakaoId]: { error: (e as Error).message } }));
    }
  };

  /** 후보의 Google 평점 상태: number(확인됨) | null(평점 없음) | undefined(미확인/조회 중) */
  const ratingOf = (c: PlaceCandidate): number | null | undefined => {
    const slot = infos[c.kakaoId] ?? c.info;
    if (slot === undefined || slot === "loading") return undefined;
    if (slot === null || "error" in slot) return null;
    return slot.rating ?? null;
  };
  const ratingMode = minRating > 0 || sortBy === "rating";

  // 평점 필터·정렬을 켜면 아직 평점을 모르는 가까운 곳부터 자동 확인 (checkLimit곳까지)
  useEffect(() => {
    if (!ratingMode || !items || source === "google") return;
    if (remaining(quota) <= 0) return;
    items
      .slice(0, checkLimit)
      .filter((c) => !c.info && infos[c.kakaoId] === undefined)
      .slice(0, remaining(quota))
      .forEach(loadInfo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingMode, items, checkLimit, source]);

  const view = useMemo(() => {
    if (!items) return null;
    let list = items;
    if (minRating > 0) list = list.filter((c) => (ratingOf(c) ?? 0) >= minRating);
    if (sortBy === "rating")
      list = [...list].sort((a, b) => {
        const ra = ratingOf(a) ?? -1;
        const rb = ratingOf(b) ?? -1;
        if (rb !== ra) return rb - ra;
        const ca = (infos[a.kakaoId] as { ratingCount?: number } | undefined)?.ratingCount ?? a.info?.ratingCount ?? 0;
        const cb = (infos[b.kakaoId] as { ratingCount?: number } | undefined)?.ratingCount ?? b.info?.ratingCount ?? 0;
        return cb - ca;
      });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, infos, minRating, sortBy]);

  const pending = items?.filter((c) => infos[c.kakaoId] === "loading").length ?? 0;
  const unchecked = items?.filter((c) => !c.info && infos[c.kakaoId] === undefined).length ?? 0;

  const loadTop = () => items?.slice(0, 10).filter((c) => infos[c.kakaoId] === undefined).forEach(loadInfo);

  const open = (c: PlaceCandidate) => {
    const saved = places.find((p) => p.kakaoId === c.kakaoId);
    if (saved) return openSheet(saved, false);
    const slot = infos[c.kakaoId];
    const draft = newSavedPlace(c);
    if (slot && slot !== "loading" && !("error" in slot)) draft.info = slot;
    openSheet(draft, true);
  };

  return (
    <div className="tab">
      <div className="loc-line">
        {loc.coords ? (
          <span>
            📍 <b>{loc.region ?? (abroad ? "해외" : "현재 위치")}</b>
            {abroad && <span className="badge" style={{ marginLeft: 4 }}>Google 검색</span>}
            <span className="muted">
              {" · "}
              {loc.updatedAt &&
                new Date(loc.updatedAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" })}{" "}
              기준{loc.accuracy ? ` (오차 ${Math.round(loc.accuracy)}m)` : ""}
            </span>
          </span>
        ) : (
          <span className={loc.error ? "error-text" : "muted"}>{loc.error ?? "위치 확인 중…"}</span>
        )}
        <button type="button" className="btn small ghost" onClick={onRefresh} disabled={loc.loading}>
          {loc.loading ? <span className="spin">↻</span> : "↻"} {loc.loading ? "확인 중" : "위치 새로고침"}
        </button>
      </div>

      <div className="segmented scope-toggle" role="group" aria-label="검색 범위">
        <button type="button" className={scope === "near" ? "on" : ""} onClick={() => switchScope("near")}>
          📍 내 주변
        </button>
        <button type="button" className={scope === "region" ? "on" : ""} onClick={() => switchScope("region")}>
          🗺️ 지역
        </button>
        <button type="button" className={scope === "name" ? "on" : ""} onClick={() => switchScope("name")}>
          🔎 이름·링크
        </button>
      </div>

      {/* 이름·링크 검색: 다른 범위로 갔다 와도 입력·결과가 남도록 숨김 처리 */}
      <div style={scope === "name" ? undefined : { display: "none" }}>
        <AddLinkTab here={loc.coords} initialText={initialText} openSheet={openSheet} embedded />
      </div>

      {scope !== "name" && (
      <>

      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        {scope === "region" && (
          <input
            className="region-input"
            value={region}
            enterKeyHint="search"
            aria-label="지역"
            placeholder="지역 (예: 구리시)"
            onChange={(e) => setRegion(e.target.value)}
          />
        )}
        <input
          type="search"
          value={q}
          enterKeyHint="search"
          aria-label="음식 종류"
          placeholder={scope === "region" ? "음식 (예: 칼국수, 비우면 전체)" : "국밥, 파스타… (비우면 주변 전체)"}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" className="btn primary" disabled={loading}>{loading ? "검색 중" : "검색"}</button>
      </form>
      <div className="filters">
        <div className="segmented small">
          {(["FD6", "CE7"] as const).map((t) => (
            <button key={t} type="button" className={type === t ? "on" : ""} onClick={() => setType(t)}>
              {t === "FD6" ? "음식점" : "카페"}
            </button>
          ))}
        </div>
        {scope === "near" && (
        <div className="segmented small">
          {RADII.map((r) => (
            <button key={r} type="button" className={radius === r ? "on" : ""} onClick={() => setRadius(r)}>
              {r < 1000 ? `${r}m` : `${r / 1000}km`}
            </button>
          ))}
        </div>
        )}
      </div>
      {scope === "region" && recentRegions.length > 0 && (
        <div className="chips scroll recent-regions" aria-label="최근 지역">
          {recentRegions.map((r) => (
            <button key={r} type="button" className={region === r ? "chip on" : "chip"} onClick={() => setRegion(r)}>
              {r}
            </button>
          ))}
        </div>
      )}

      <div className="filters">
        <div className="segmented small" role="group" aria-label="Google 평점 필터">
          {MIN_RATINGS.map((r) => (
            <button key={r} type="button" className={minRating === r ? "on" : ""} onClick={() => setMinRating(r)}>
              {r === 0 ? "★전체" : `★${r.toFixed(1)}+`}
            </button>
          ))}
        </div>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value as "distance" | "rating")} aria-label="정렬">
          <option value="distance">거리순</option>
          <option value="rating">평점순</option>
        </select>
      </div>

      {error && <p className="error-text">{error}</p>}

      {items && (
        <div className="list-head">
          <span className="muted small">
            {minRating > 0 ? `${view?.length ?? 0}/${items.length}곳` : `${items.length}곳`} ·{" "}
            {sortBy === "rating" ? "평점순" : "거리순"} ·{" "}
            {scope === "region" ? `${searchedRegion} · 리뷰 10개 이상` : `출처 ${source === "google" ? "Google Places" : "카카오 로컬"}`}
          </span>
          <span className="row" style={{ gap: 6 }}>
            {mode === "list" && items.length > 0 && source !== "google" && !ratingMode && (
              <button type="button" className="link-btn" onClick={loadTop}>영업시간 보기</button>
            )}
            <span className="segmented small view-toggle" role="group" aria-label="보기 방식">
              <button type="button" className={mode === "list" ? "on" : ""} onClick={() => setMode("list")}>
                목록
              </button>
              <button type="button" className={mode === "map" ? "on" : ""} onClick={() => setMode("map")}>
                지도
              </button>
            </span>
          </span>
        </div>
      )}
      {items && ratingMode && source !== "google" && (pending > 0 || unchecked > 0) && (
        <div className="rating-check muted small">
          {pending > 0 ? (
            <span><span className="spin">↻</span> Google 평점 확인 중 {pending}곳</span>
          ) : (
            <span>평점 미확인 {unchecked}곳 (먼 곳)</span>
          )}
          {pending === 0 && unchecked > 0 && remaining(quota) > 0 && (
            <button type="button" className="link-btn" onClick={() => setCheckLimit((n) => n + CHECK_STEP)}>
              {Math.min(CHECK_STEP, unchecked)}곳 더 확인
            </button>
          )}
          {remaining(quota) <= 0 && <span className="error-text"> · 오늘 Google 호출 한도 소진</span>}
        </div>
      )}
      {items?.length === 0 && (
        <Empty>
          {scope === "region"
            ? `${searchedRegion}에서 조건에 맞는 곳이 없습니다. 평점 기준을 낮추거나 지역을 넓혀 보세요.${dropped ? ` (리뷰 10개 미만·다른 지역 ${dropped}곳 제외)` : ""}`
            : "조건에 맞는 식당이 없습니다. 반경을 넓혀 보세요."}
        </Empty>
      )}
      {items && items.length > 0 && view?.length === 0 && pending === 0 && (
        <Empty>
          Google 평점 ★{minRating.toFixed(1)} 이상인 곳이 없습니다.
          {unchecked > 0 ? " 위 ‘더 확인’으로 먼 곳도 찾아보거나 기준을 낮춰 보세요." : " 기준을 낮추거나 반경을 넓혀 보세요."}
        </Empty>
      )}
      {!items && !loading && (
        <Empty>
          {scope === "region" ? (
            <>
              <b>지역</b>과 <b>음식</b>을 넣고 검색하면 거리와 상관없이 Google 평점 높은 순으로 보여드립니다. 예) 구리시 + 칼국수
            </>
          ) : (
            <>
              검색어 없이 <b>검색</b>을 누르면 지금 위치 주변 식당을 거리순으로 보여드립니다.
            </>
          )}
        </Empty>
      )}
      {mode === "map" && view && view.length > 0 && (
        <>
          <MapView
            here={loc.coords}
            radius={scope === "region" || q.trim() ? undefined : radius}
            focus={scope === "region" ? "pins" : "here"}
            pins={view.map((c, i) => {
              const r = ratingOf(c);
              return {
                id: c.kakaoId,
                name: c.name,
                lat: c.lat,
                lng: c.lng,
                label: typeof r === "number" ? `★${r.toFixed(1)}` : String(i + 1),
                saved: places.some((p) => p.kakaoId === c.kakaoId),
              };
            })}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              const c = view.find((x) => x.kakaoId === id);
              if (c && infos[id] === undefined && !c.info && remaining(quota) > 0) void loadInfo(c);
            }}
          />
          {(() => {
            const c = view.find((x) => x.kakaoId === selectedId);
            return c ? (
              <>
              <ul className="list map-card">
                <CandidateCard
                  c={c}
                  saved={places.find((p) => p.kakaoId === c.kakaoId)}
                  info={infos[c.kakaoId]}
                  onInfo={() => loadInfo(c)}
                  onSave={() => open(c)}
                />
              </ul>
                <Directions place={c} here={loc.coords} />
              </>
            ) : (
              <p className="muted small" style={{ textAlign: "center" }}>
                핀을 누르면 영업시간·평점과 함께 식당 정보를 보여드립니다. (숫자 핀 = 거리순 번호, ★ = Google 평점, 초록 = 저장한 곳)
              </p>
            );
          })()}
        </>
      )}
      <ul className="list" style={mode === "map" ? { display: "none" } : undefined}>
        {view?.map((c) => (
          <CandidateCard
            key={c.kakaoId}
            c={c}
            saved={places.find((p) => p.kakaoId === c.kakaoId)}
            info={infos[c.kakaoId]}
            onInfo={() => loadInfo(c)}
            onSave={() => open(c)}
          />
        ))}
      </ul>
      {scope === "region" && items && nextToken && (
        <button type="button" className="btn ghost more-btn" onClick={loadMoreRegion} disabled={moreLoading || remaining(quota) <= 0}>
          {moreLoading ? "불러오는 중…" : "20곳 더 보기 (Google 1회)"}
        </button>
      )}
      </>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
