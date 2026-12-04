"use client";
import { useMemo, useState } from "react";
import { distanceM, formatDistance, type Coords } from "@/lib/geo";
import { openStatus } from "@/lib/hours";
import { sharePlaces } from "@/lib/share";
import { usePlaces } from "@/lib/store";
import type { SavedPlace } from "@/lib/types";
import { PhotoThumb } from "./Photos";
import { Empty, GoogleRating, OpenBadge, PriceTag, Stars } from "./ui";

/** 대표 사진: 가장 최근 방문 기록의 첫 사진 (방문 기록은 최신순 정렬) */
const coverPhoto = (p: SavedPlace) => p.visits.find((v) => v.photos?.length)?.photos?.[0];

type Sort = "distance" | "rating" | "recent";
type Filter = "all" | "want" | "visited";

export function MyListTab({
  here,
  openSheet,
}: {
  here: Coords | null;
  openSheet: (p: SavedPlace, isNew: boolean) => void;
}) {
  const places = usePlaces();
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("distance");
  const [openOnly, setOpenOnly] = useState(false);
  const [cat, setCat] = useState("");
  const [text, setText] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [toast, setToast] = useState("");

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

  const categories = useMemo(
    () => [...new Set(places.map((p) => p.categoryPath.split(" > ")[1] ?? p.category).filter(Boolean))],
    [places],
  );

  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    return places
      .map((p) => ({ p, dist: here ? distanceM(here, p) : undefined }))
      .filter(({ p }) => filter === "all" || p.status === filter)
      .filter(({ p }) => !cat || p.categoryPath.includes(cat))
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
        return b.p.createdAt.localeCompare(a.p.createdAt);
      });
  }, [places, here, filter, cat, openOnly, text, sort]);

  const visited = places.filter((p) => p.status === "visited").length;

  return (
    <div className="tab">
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
          <option value="rating">평점순</option>
          <option value="recent">최근순</option>
        </select>
      </div>
      <div className="chips scroll">
        <button type="button" className={openOnly ? "chip on" : "chip"} onClick={() => setOpenOnly((v) => !v)}>
          🟢 지금 영업 중
        </button>
        {categories.map((c) => (
          <button key={c} type="button" className={cat === c ? "chip on" : "chip"} onClick={() => setCat(cat === c ? "" : c)}>
            {c}
          </button>
        ))}
      </div>

      {places.length > 0 && (
        <div className="list-head">
          <span className="muted small">
            {selecting ? `${selected.length}곳 선택됨` : `${rows.length}곳`}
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
            <button type="button" className="link-btn strong" onClick={() => (selecting ? exitSelect() : setSelecting(true))}>
              {selecting ? "취소" : "선택해서 공유"}
            </button>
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

      <ul className="list">
        {rows.map(({ p, dist }) => (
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
        ))}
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
