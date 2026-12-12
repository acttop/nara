"use client";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { distanceM, formatDistance, type Coords } from "@/lib/geo";
import { areaOf, isSpot, regionOf, spotIcon, spotKindOf, type Region } from "@/lib/spot";
import { usePlaces } from "@/lib/store";
import { DupBanner } from "./DupBanner";
import type { SavedPlace } from "@/lib/types";
import { AddLinkTab } from "./AddLinkTab";
import { Directions } from "./Directions";
import { PhotoThumb } from "./Photos";
import { Empty, GoogleRating, Stars } from "./ui";
const MapView = dynamic(() => import("./MapView").then((m) => m.MapView), { ssr: false });

type Filter = "all" | "want" | "visited";
type Sort = "recent" | "distance" | "rating";

/** 대표 사진: 가장 최근 방문 기록의 첫 사진 */
const coverPhoto = (p: SavedPlace) => p.visits.find((v) => v.photos?.length)?.photos?.[0];

/** 많은 순 개수 목록. 예) [["서울", 3], ["제주", 1]] */
function countBy(items: SavedPlace[], key: (p: SavedPlace) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const p of items) {
    const k = key(p);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));
}

/**
 * [가볼 곳] 탭: 맛집이 아닌 가고 싶은 장소(관광명소·공원·전시·숙소 등)를 국내/해외로 나눠 관리
 * - 국내는 시·도별, 해외는 나라별로 묶고, 종류(기본 8가지 + 직접 만든 종류)로 거름
 * - 추가는 [찾기 → 이름·링크]와 같은 방식(이름 검색·지도 앱 링크). 해외는 Google에서 찾음
 * 예) ✈️ 해외 → 일본 2 · 프랑스 1 → 🏛️ 관광명소 → "오사카성"
 */
export function SpotsTab({
  here,
  initialText,
  openSheet,
}: {
  here: Coords | null;
  initialText?: string;
  openSheet: (p: SavedPlace, isNew: boolean) => void;
}) {
  const all = usePlaces();
  const spots = useMemo(() => all.filter(isSpot), [all]);
  const [region, setRegion] = useState<Region>("domestic");
  const [adding, setAdding] = useState(!!initialText);
  const [filter, setFilter] = useState<Filter>("all");
  const [area, setArea] = useState("");
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [mode, setMode] = useState<"list" | "map">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let domestic = 0;
    for (const p of spots) if (regionOf(p) === "domestic") domestic++;
    return { domestic, overseas: spots.length - domestic };
  }, [spots]);

  const inRegion = useMemo(() => spots.filter((p) => regionOf(p) === region), [spots, region]);
  const areas = useMemo(() => countBy(inRegion, areaOf), [inRegion]);
  const kinds = useMemo(() => countBy(inRegion, spotKindOf), [inRegion]);
  const visited = inRegion.filter((p) => p.status === "visited").length;
  const abroad = region === "overseas";
  const sortBy: Sort = abroad && sort === "distance" ? "recent" : sort;

  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    return inRegion
      .map((p) => ({ p, dist: here && !abroad ? distanceM(here, p) : undefined }))
      .filter(({ p }) => filter === "all" || p.status === filter)
      .filter(({ p }) => !area || areaOf(p) === area)
      .filter(({ p }) => !kind || spotKindOf(p) === kind)
      .filter(
        ({ p }) =>
          !t ||
          [p.name, p.category, p.address, p.roadAddress, p.memo, ...p.tags].join(" ").toLowerCase().includes(t),
      )
      .sort((a, b) => {
        if (sortBy === "distance" && a.dist != null && b.dist != null) return a.dist - b.dist;
        if (sortBy === "rating")
          return b.p.myRating - a.p.myRating || (b.p.info?.rating ?? 0) - (a.p.info?.rating ?? 0);
        return b.p.createdAt.localeCompare(a.p.createdAt);
      });
  }, [inRegion, here, abroad, filter, area, kind, text, sortBy]);

  const switchRegion = (r: Region) => {
    setRegion(r);
    setArea("");
    setKind("");
    setSelectedId(null);
  };

  const activeFilters = [
    filter === "visited" ? "가봤음" : filter === "want" ? "가고싶음" : "",
    area,
    kind,
    text.trim() ? `“${text.trim()}”` : "",
  ].filter(Boolean);
  const clearFilters = () => {
    setFilter("all");
    setArea("");
    setKind("");
    setText("");
  };

  const renderCard = (p: SavedPlace, dist?: number) => {
    const k = spotKindOf(p);
    return (
      <li key={p.id} className="card place-card" onClick={() => openSheet(p, false)}>
        <div className="card-main">
          <div className="title-row">
            <strong>{p.name}</strong>
            {p.myRating > 0 && <Stars value={p.myRating} size={13} />}
          </div>
          <div className="muted small">
            <span className="kind">{spotIcon(k)} {k}</span>
            {areaOf(p)}
            {dist != null && ` · ${formatDistance(dist)}`}
            {p.visits.length > 0 && ` · 방문 ${p.visits.length}회`}
            {p.status === "want" && " · 가고싶음"}
          </div>
          <div className="info-row">
            <GoogleRating info={p.info} />
          </div>
          {(p.tags.length > 0 || p.memo) && (
            <div className="muted small ellipsis">
              {p.tags.length > 0 && `#${p.tags.join(" #")} `}
              {p.memo.split("\n")[0]}
            </div>
          )}
        </div>
        {coverPhoto(p) && <PhotoThumb id={coverPhoto(p)!} size={68} />}
      </li>
    );
  };

  return (
    <div className="tab">
      <DupBanner places={spots} />
      <div className="segmented region-toggle" role="group" aria-label="국내/해외">
        {(
          [
            ["domestic", "🇰🇷 국내", counts.domestic],
            ["overseas", "✈️ 해외", counts.overseas],
          ] as const
        ).map(([r, label, n]) => (
          <button key={r} type="button" className={region === r ? "on" : ""} aria-pressed={region === r} onClick={() => switchRegion(r)}>
            {label} <span className="chip-n">{n}</span>
          </button>
        ))}
      </div>

      <button type="button" className={adding ? "btn ghost block" : "btn primary block"} onClick={() => setAdding((v) => !v)}>
        {adding ? "추가 닫기" : `＋ ${abroad ? "해외" : "국내"} 가고 싶은 곳 추가`}
      </button>
      {adding && (
        <div className="card spot-add">
          <AddLinkTab
            key={region}
            here={here}
            initialText={initialText}
            openSheet={openSheet}
            embedded
            list="spot"
            abroad={abroad}
          />
        </div>
      )}

      <div className="stats" role="group" aria-label="상태별 보기">
        {(
          [
            ["all", "전체", inRegion.length],
            ["want", "가고싶음", inRegion.length - visited],
            ["visited", "가봤음", visited],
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

      {inRegion.length > 0 && (
        <>
          <div className="row">
            <input type="search" value={text} placeholder="이름·주소·태그·메모 검색" onChange={(e) => setText(e.target.value)} />
            <select className="sort-select" value={sortBy} onChange={(e) => setSort(e.target.value as Sort)} aria-label="정렬">
              <option value="recent">최근순</option>
              {!abroad && <option value="distance">가까운순</option>}
              <option value="rating">내 평점순</option>
            </select>
          </div>
          {areas.length > 0 && (
            <div className="chips scroll" role="group" aria-label={abroad ? "나라" : "지역"}>
              <button type="button" className={!area ? "chip on" : "chip"} onClick={() => setArea("")}>
                {abroad ? "전체 나라" : "전체 지역"}
              </button>
              {areas.map(([a, n]) => (
                <button key={a} type="button" className={area === a ? "chip on" : "chip"} onClick={() => setArea(area === a ? "" : a)}>
                  {a} <span className="chip-n">{n}</span>
                </button>
              ))}
            </div>
          )}
          <div className="chips scroll" role="group" aria-label="종류">
            <button type="button" className={!kind ? "chip on" : "chip"} onClick={() => setKind("")}>
              전체 종류
            </button>
            {kinds.map(([k, n]) => (
              <button key={k} type="button" className={kind === k ? "chip on" : "chip"} onClick={() => setKind(kind === k ? "" : k)}>
                {spotIcon(k)} {k} <span className="chip-n">{n}</span>
              </button>
            ))}
          </div>

          <div className="list-head">
            <span className="muted small">
              {activeFilters.length > 0 ? (
                <>
                  <b className="filter-sum">{activeFilters.join(" · ")}</b> {rows.length}곳
                  <span className="muted"> / {inRegion.length}곳</span>
                  <button type="button" className="link-btn clear-btn" onClick={clearFilters}>
                    ✕ 해제
                  </button>
                </>
              ) : (
                `${abroad ? "해외" : "국내"} ${rows.length}곳`
              )}
            </span>
            <span className="segmented small view-toggle" role="group" aria-label="보기 방식">
              <button type="button" className={mode === "list" ? "on" : ""} onClick={() => setMode("list")}>
                목록
              </button>
              <button type="button" className={mode === "map" ? "on" : ""} onClick={() => setMode("map")}>
                지도
              </button>
            </span>
          </div>
        </>
      )}

      {inRegion.length === 0 && !adding && (
        <Empty>
          아직 {abroad ? "해외" : "국내"}에 가고 싶은 곳이 없습니다.
          <br />
          위 <b>＋ 추가</b>에서 이름으로 찾거나 지도 앱 링크를 붙여넣어 보세요.
          {abroad && (
            <>
              <br />
              해외는 Google에서 찾습니다. (예: 오사카성, 에펠탑)
            </>
          )}
        </Empty>
      )}
      {inRegion.length > 0 && rows.length === 0 && <Empty>조건에 맞는 곳이 없습니다.</Empty>}

      {mode === "map" && rows.length > 0 && (
        <>
          <MapView
            here={abroad ? null : here}
            focus="pins"
            pins={rows.map(({ p }) => ({
              id: p.id,
              name: p.name,
              lat: p.lat,
              lng: p.lng,
              label: spotIcon(spotKindOf(p)),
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
                핀을 누르면 정보를 보여드립니다. (초록 = 가봤음, 주황 = 가고싶음)
              </p>
            );
          })()}
        </>
      )}
      <ul className="list" style={mode === "map" ? { display: "none" } : undefined}>
        {rows.map(({ p, dist }) => renderCard(p, dist))}
      </ul>
    </div>
  );
}
