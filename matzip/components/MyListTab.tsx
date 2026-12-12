"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { distanceM, formatDistance, type Coords } from "@/lib/geo";
import { openStatus } from "@/lib/hours";
import { sharePlaces } from "@/lib/share";
import { patchInfo, usePlaces } from "@/lib/store";
import { remaining, useQuota } from "@/lib/quota";
import { fetchPlaceInfo } from "./PlaceSheet";
import { Directions } from "./Directions";
import dynamic from "next/dynamic";
const MapView = dynamic(() => import("./MapView").then((m) => m.MapView), { ssr: false });
import type { SavedPlace } from "@/lib/types";
import { PhotoThumb } from "./Photos";
import { Empty, GoogleRating, OpenBadge, PriceTag, Stars } from "./ui";
import { kindOf } from "@/lib/kind";
import { isSpot } from "@/lib/spot";
import { DupBanner } from "./DupBanner";

/** 대표 사진: 가장 최근 방문 기록의 첫 사진 (방문 기록은 최신순 정렬) */
const coverPhoto = (p: SavedPlace) => p.visits.find((v) => v.photos?.length)?.photos?.[0];

/** 대분류 종류. 예) "음식점 > 한식 > 국밥" → 한식 */

type Sort = "distance" | "rating" | "google" | "recent";
const MIN_RATINGS = [4.0, 4.3, 4.5];
/** 평점 필터·정렬 시 한 번에 자동 확인하는 개수 */
const CHECK_STEP = 15;
type Filter = "all" | "want" | "visited";

export function MyListTab({
  here,
  openSheet,
}: {
  here: Coords | null;
  openSheet: (p: SavedPlace, isNew: boolean) => void;
}) {
  const all = usePlaces();
  // [가볼 곳]에 저장한 장소는 맛집 목록에서 뺌
  const places = useMemo(() => all.filter((p) => !isSpot(p)), [all]);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("distance");
  const [openOnly, setOpenOnly] = useState(false);
  const [cat, setCat] = useState("");
  const [text, setText] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [toast, setToast] = useState("");
  const [minRating, setMinRating] = useState(0);
  const [mode, setMode] = useState<"list" | "map">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checking, setChecking] = useState(0);
  const tried = useRef(new Set<string>()); // 이번 실행에서 이미 조회해 본 곳 (Google에 없어도 반복 호출 안 함)
  const quota = useQuota();

  const ratingMode = minRating > 0 || sort === "google";
  /** 평점을 아직 모르는 곳 (영업정보를 한 번도 받아오지 않음) */
  const unchecked = places.filter((p) => !p.info && !tried.current.has(p.id));

  const checkRatings = async (limit = CHECK_STEP) => {
    const targets = unchecked.slice(0, Math.min(limit, remaining(quota)));
    if (targets.length === 0) return;
    targets.forEach((p) => tried.current.add(p.id));
    setChecking((n) => n + targets.length);
    await Promise.all(
      targets.map(async (p) => {
        try {
          const info = await fetchPlaceInfo(p);
          if (info) patchInfo(p.id, info);
        } catch {
          /* 개별 실패는 무시 (상세 화면에서 다시 조회 가능) */
        } finally {
          setChecking((n) => n - 1);
        }
      }),
    );
  };

  // 평점 필터·평점순을 켜면 평점 모르는 곳을 자동 확인 (최대 15곳)
  useEffect(() => {
    if (ratingMode && checking === 0) void checkRatings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingMode]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const exitSelect = () => {
    setSelecting(false);
    setSelected([]);
  };
  const share = async () => {
    // 화면 정렬 순서 그대로 공유
    const picked = rows.map((r) => r.p).filter((p) => selected.includes(p.id));
    if (picked.length === 0) return;
    try {
      const r = await sharePlaces(picked);
      if (r === "copied") setToast(`${picked.length}곳 정보를 복사했습니다. 카톡·메시지에 붙여넣으세요.`);
      if (r !== "cancelled") exitSelect();
    } catch {
      setToast("공유하지 못했습니다. 다시 시도해 주세요.");
    }
    setTimeout(() => setToast(""), 3000);
  };

  /** 종류(한식·일식…)별 개수, 많은 순. 예) [["한식", 5], ["일식", 2]] */
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of places) {
      const c = kindOf(p);
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [places]);

  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    return places
      .map((p) => ({ p, dist: here ? distanceM(here, p) : undefined }))
      .filter(({ p }) => filter === "all" || p.status === filter)
      // 종류는 정확히 일치해야 함 (예전엔 "음식점"이 모든 분류 경로에 들어 있어 전부 걸러지지 않았음)
      .filter(({ p }) => !cat || kindOf(p) === cat)
      .filter(({ p }) => !minRating || (p.info?.rating ?? 0) >= minRating)
      .filter(({ p }) => {
        if (!openOnly) return true;
        const s = openStatus(p.info?.periods, undefined, p.info?.utcOffsetMinutes).state;
        return s === "open" || s === "closing";
      })
      .filter(
        ({ p }) =>
          !t ||
          [p.name, p.category, p.address, p.roadAddress, p.memo, ...p.menus, ...p.tags]
            .join(" ")
            .toLowerCase()
            .includes(t),
      )
      .sort((a, b) => {
        if (sort === "distance" && a.dist != null && b.dist != null) return a.dist - b.dist;
        if (sort === "rating") return b.p.myRating - a.p.myRating || (b.p.info?.rating ?? 0) - (a.p.info?.rating ?? 0);
        if (sort === "google")
          return (
            (b.p.info?.rating ?? -1) - (a.p.info?.rating ?? -1) ||
            (b.p.info?.ratingCount ?? 0) - (a.p.info?.ratingCount ?? 0)
          );
        return b.p.createdAt.localeCompare(a.p.createdAt);
      });
  }, [places, here, filter, cat, openOnly, minRating, text, sort]);

  /** 지금 걸린 조건 요약. 예) ["가봤음", "한식", "G★4.3+"] */
  const activeFilters = [
    filter === "visited" ? "가봤음" : filter === "want" ? "가고싶음" : "",
    cat,
    openOnly ? "영업 중" : "",
    minRating ? `G★${minRating.toFixed(1)}+` : "",
    text.trim() ? `“${text.trim()}”` : "",
  ].filter(Boolean);
  const clearFilters = () => {
    setFilter("all");
    setCat("");
    setOpenOnly(false);
    setMinRating(0);
    setText("");
  };

  const visited = places.filter((p) => p.status === "visited").length;

  const renderCard = (p: SavedPlace, dist?: number) => (
          <li
            key={p.id}
            className={selecting && selected.includes(p.id) ? "card place-card selected" : "card place-card"}
            onClick={() => (selecting ? toggle(p.id) : openSheet(p, false))}
          >
            {selecting && (
              <span className={selected.includes(p.id) ? "check on" : "check"} aria-hidden>
                ✓
              </span>
            )}
            <div className="card-main">
              <div className="title-row">
                <strong>{p.name}</strong>
                {p.myRating > 0 && <Stars value={p.myRating} size={13} />}
              </div>
              <div className="muted small">
                {kindOf(p) && kindOf(p) !== p.category && <span className="kind">{kindOf(p)}</span>}
                {p.category}
                {dist != null && ` · ${formatDistance(dist)}`}
                {p.visits.length > 0 && ` · 방문 ${p.visits.length}회`}
                {p.status === "want" && " · 가고싶음"}
              </div>
              <div className="info-row">
                <OpenBadge info={p.info} compact />
                <GoogleRating info={p.info} />
                <PriceTag info={p.info} />
              </div>
              {(p.menus.length > 0 || p.tags.length > 0) && (
                <div className="muted small ellipsis">
                  {p.menus.join(", ")}
                  {p.tags.length > 0 && ` #${p.tags.join(" #")}`}
                </div>
              )}
            </div>
            {coverPhoto(p) && <PhotoThumb id={coverPhoto(p)!} size={68} />}
          </li>
  );

  const toggle2 = (
    <span className="segmented small view-toggle" role="group" aria-label="보기 방식">
      <button type="button" className={mode === "list" ? "on" : ""} onClick={() => setMode("list")}>
        목록
      </button>
      <button
        type="button"
        className={mode === "map" ? "on" : ""}
        onClick={() => {
          exitSelect();
          setMode("map");
        }}
      >
        지도
      </button>
    </span>
  );

  return (
    <div className="tab">
      <DupBanner places={places} />
      {/* 숫자를 누르면 해당 상태로 필터 (다시 누르면 전체) */}
      <div className="stats" role="group" aria-label="상태별 보기">
        {(
          [
            ["all", "전체", places.length],
            ["visited", "가봤음", visited],
            ["want", "가고싶음", places.length - visited],
          ] as const
        ).map(([k, label, n]) => (
          <button
            key={k}
            type="button"
            className={filter === k ? "on" : ""}
            aria-pressed={filter === k}
            onClick={() => setFilter(filter === k && k !== "all" ? "all" : k)}
          >
            <b>{n}</b>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="row">
        <input
          type="search"
          value={text}
          placeholder="이름·메뉴·태그·메모 검색"
          onChange={(e) => setText(e.target.value)}
        />
        <select className="sort-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="정렬">
          <option value="distance">가까운순</option>
          <option value="rating">내 평점순</option>
          <option value="google">구글 평점순</option>
          <option value="recent">최근순</option>
        </select>
      </div>
      <div className="chips scroll">
        <button type="button" className={openOnly ? "chip on" : "chip"} onClick={() => setOpenOnly((v) => !v)}>
          🟢 지금 영업 중
        </button>
        {MIN_RATINGS.map((r) => (
          <button
            key={r}
            type="button"
            className={minRating === r ? "chip on" : "chip"}
            aria-pressed={minRating === r}
            onClick={() => setMinRating(minRating === r ? 0 : r)}
          >
            G★{r.toFixed(1)}+
          </button>
        ))}
      </div>
      {categories.length > 0 && (
        <div className="chips scroll" role="group" aria-label="종류">
          <button type="button" className={!cat ? "chip on" : "chip"} onClick={() => setCat("")}>
            전체 종류
          </button>
          {categories.map(([c, n]) => (
            <button key={c} type="button" className={cat === c ? "chip on" : "chip"} onClick={() => setCat(cat === c ? "" : c)}>
              {c} <span className="chip-n">{n}</span>
            </button>
          ))}
        </div>
      )}

      {ratingMode && (checking > 0 || unchecked.length > 0) && (
        <div className="rating-check muted small">
          {checking > 0 ? (
            <span><span className="spin">↻</span> Google 평점 확인 중 {checking}곳</span>
          ) : (
            <span>Google 평점 미확인 {unchecked.length}곳</span>
          )}
          {checking === 0 && remaining(quota) > 0 && (
            <button type="button" className="link-btn" onClick={() => void checkRatings()}>
              {Math.min(CHECK_STEP, unchecked.length)}곳 확인
            </button>
          )}
          {remaining(quota) <= 0 && <span className="error-text">오늘 Google 호출 한도 소진</span>}
        </div>
      )}

      {places.length > 0 && (
        <div className="list-head">
          <span className="muted small">
            {selecting ? (
              `${selected.length}곳 선택됨`
            ) : activeFilters.length > 0 ? (
              <>
                <b className="filter-sum">{activeFilters.join(" · ")}</b> {rows.length}곳
                <span className="muted"> / 전체 {places.length}곳</span>
                <button type="button" className="link-btn clear-btn" onClick={clearFilters}>
                  ✕ 해제
                </button>
              </>
            ) : (
              `전체 ${rows.length}곳`
            )}
          </span>
          <span className="row" style={{ gap: 4 }}>
            {selecting && (
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  setSelected(selected.length === rows.length ? [] : rows.map((r) => r.p.id))
                }
              >
                {selected.length === rows.length ? "선택 해제" : "전체 선택"}
              </button>
            )}
            {mode === "list" && (
              <button type="button" className="link-btn strong" onClick={() => (selecting ? exitSelect() : setSelecting(true))}>
                {selecting ? "취소" : "공유"}
              </button>
            )}
            {!selecting && toggle2}
          </span>
        </div>
      )}

      {places.length === 0 && (
        <Empty>
          아직 저장한 맛집이 없습니다.
          <br />
          <b>주변</b> 탭에서 찾거나 <b>링크</b> 탭에 네이버·카카오·구글 지도 링크를 붙여넣어 보세요.
        </Empty>
      )}
      {places.length > 0 && rows.length === 0 && <Empty>조건에 맞는 맛집이 없습니다.</Empty>}

      {mode === "map" && rows.length > 0 && (
        <>
          <MapView
            here={here}
            pins={rows.map(({ p }, i) => ({
              id: p.id,
              name: p.name,
              lat: p.lat,
              lng: p.lng,
              label: p.info?.rating != null ? `★${p.info.rating.toFixed(1)}` : String(i + 1),
              saved: p.status === "visited",
            }))}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
          {(() => {
            const r = rows.find((x) => x.p.id === selectedId);
            return r ? (
              <>
                <ul className="list map-card">{renderCard(r.p, r.dist)}</ul>
                <Directions place={r.p} here={here} />
              </>
            ) : (
              <p className="muted small" style={{ textAlign: "center" }}>
                핀을 누르면 맛집 정보를 보여드립니다. (초록 = 가봤음, 주황 = 가고싶음, ★ = Google 평점)
              </p>
            );
          })()}
        </>
      )}
      <ul className="list" style={mode === "map" ? { display: "none" } : undefined}>
        {rows.map(({ p, dist }) => renderCard(p, dist))}
      </ul>

      {selecting && <div style={{ height: 64 }} aria-hidden />}
      {selecting && (
        <div className="action-bar">
          <button type="button" className="btn primary block" disabled={selected.length === 0} onClick={share}>
            {selected.length > 0 ? `${selected.length}곳 공유하기` : "공유할 맛집을 선택하세요"}
          </button>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
