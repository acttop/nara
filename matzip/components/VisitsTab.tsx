"use client";
import { useMemo, useState } from "react";
import { usePlaces } from "@/lib/store";
import { VisitSheet } from "./VisitSheet";
import type { SavedPlace, Visit } from "@/lib/types";
import { PhotoGallery, PhotoViewer } from "./Photos";
import { Empty, Stars } from "./ui";

type Entry = { p: SavedPlace; v: Visit; i: number };

/** "2026-12-08" → "2026-12" (월 묶음 키) */
const monthKey = (date: string) => date.slice(0, 7);
/** "2026-12-08" → "12.8 (화)" */
const dayLabel = (date: string) => {
  const d = new Date(`${date}T00:00:00`);
  return `${d.getMonth() + 1}.${d.getDate()} (${"일월화수목금토"[d.getDay()]})`;
};

/**
 * 방문 기록 탭: 방문한 날짜 최신순. 연도 → 월로 묶고, 최근 달만 펼쳐 둠
 * - 카드는 방문 내용(날짜·메모·사진) 중심, 맛집은 이름·내 평점만
 * - 누르면 그 방문 기록 수정 화면
 * 예) 2026년 12월 → 12.8 (월) 면가명가 · 칼국수 맛있음 [사진]
 */
export function VisitsTab({
  openSheet,
}: {
  openSheet: (p: SavedPlace, isNew: boolean) => void;
}) {
  const places = usePlaces();
  const [text, setText] = useState("");
  const [viewer, setViewer] = useState<{
    ids: string[];
    start: number;
    captions: string[];
  } | null>(null);
  // 수정 중인 방문 기록 (맛집 id + 몇 번째 방문)
  const [editing, setEditing] = useState<{ id: string; i: number } | null>(null);
  const editPlace = editing ? places.find((p) => p.id === editing.id) : undefined;

  /**
   * 사진 크게 보기: 지금 목록(검색 결과)의 모든 방문 사진을 최신순으로 이어서 넘겨볼 수 있게 함
   * 예) 12.7 면가명가 사진 1장 → 12.5 샘플 스시 2장 → … 순서로 넘어감
   */
  const openPhotos = (placeId: string, visitIdx: number, k: number) => {
    const ids: string[] = [];
    const captions: string[] = [];
    let start = 0;
    for (const e of entries) {
      if (e.p.id === placeId && e.i === visitIdx) start = ids.length + k;
      for (const id of e.v.photos ?? []) {
        ids.push(id);
        captions.push(`${e.p.name} · ${e.v.date}${e.v.note ? ` · ${e.v.note.split("\n")[0]}` : ""}`);
      }
    }
    setViewer({ ids, start, captions });
  };

  const visited = places.filter((p) => p.visits.length > 0);
  const entries = useMemo(() => {
    const t = text.trim().toLowerCase();
    return places
      .flatMap((p) => p.visits.map((v, i) => ({ p, v, i })))
      .filter(
        ({ p, v }) =>
          !t ||
          [p.name, v.note]
            .join(" ")
            .toLowerCase()
            .includes(t),
      )
      .sort((a, b) => b.v.date.localeCompare(a.v.date));
  }, [places, text]);

  /** 연도 → 월 → 방문. 예) [["2026", [["2026-12", [...]], ["2026-11", [...]]]], ["2025", ...]] */
  const years = useMemo(() => {
    const y = new Map<string, Map<string, Entry[]>>();
    for (const e of entries) {
      const yk = e.v.date.slice(0, 4);
      const mk = monthKey(e.v.date);
      if (!y.has(yk)) y.set(yk, new Map());
      const months = y.get(yk)!;
      months.set(mk, [...(months.get(mk) ?? []), e]);
    }
    return [...y.entries()].map(
      ([yk, months]) => [yk, [...months.entries()]] as const,
    );
  }, [entries]);

  // 펼친 달 (기본: 가장 최근 달만). 검색 중에는 모두 펼침
  const [open, setOpen] = useState<Set<string> | null>(null);
  const latest = entries[0] ? monthKey(entries[0].v.date) : "";
  const isOpen = (mk: string) =>
    text.trim() !== "" || (open ? open.has(mk) : mk === latest);
  const toggle = (mk: string) =>
    setOpen((prev) => {
      const next = new Set(prev ?? (latest ? [latest] : []));
      if (next.has(mk)) next.delete(mk);
      else next.add(mk);
      return next;
    });
  const allMonths = years.flatMap(([, months]) => months.map(([mk]) => mk));
  const allOpen = allMonths.length > 0 && allMonths.every(isOpen);

  return (
    <div className="tab">
      <div className="stats visit-stats">
        <div>
          <b>{visited.length}</b> 곳
        </div>
        <div>
          <b>{places.reduce((n, p) => n + p.visits.length, 0)}</b> 회 방문
        </div>
        <div>
          <b>
            {places.reduce(
              (n, p) =>
                n + p.visits.reduce((k, v) => k + (v.photos?.length ?? 0), 0),
              0,
            )}
          </b>{" "}
          장 사진
        </div>
      </div>
      <input
        type="search"
        value={text}
        placeholder="맛집·장소 이름, 방문 메모 검색"
        aria-label="방문 기록 검색"
        onChange={(e) => setText(e.target.value)}
        style={{ margin: "10px 0" }}
      />

      {visited.length === 0 && (
        <Empty>
          아직 방문 기록이 없습니다. 맛집 상세 화면의 <b>방문 기록</b>에서
          날짜·메모·사진을 넣고 저장해 보세요.
        </Empty>
      )}
      {visited.length > 0 && entries.length === 0 && (
        <Empty>‘{text}’에 맞는 방문 기록이 없습니다.</Empty>
      )}

      {allMonths.length > 1 && !text.trim() && (
        <div className="visit-tools">
          <button
            type="button"
            className="link-btn"
            onClick={() => setOpen(allOpen ? new Set() : new Set(allMonths))}
          >
            {allOpen ? "모두 접기" : "모두 펼치기"}
          </button>
        </div>
      )}

      {years.map(([year, months]) => (
        <section key={year} className="visit-year">
          <h2 className="visit-year-title">
            {year}년{" "}
            <span className="muted small">
              {months.reduce((n, [, l]) => n + l.length, 0)}회 ·{" "}
              {new Set(months.flatMap(([, l]) => l.map((e) => e.p.id))).size}곳
            </span>
          </h2>
          {months.map(([mk, list]) => (
            <div key={mk} className="visit-month">
              <button
                type="button"
                className="visit-month-head"
                aria-expanded={isOpen(mk)}
                onClick={() => toggle(mk)}
              >
                <span className="chev">{isOpen(mk) ? "▾" : "▸"}</span>
                <b>{Number(mk.slice(5, 7))}월</b>
                <span className="muted small">
                  {list.length}회 · {new Set(list.map((e) => e.p.id)).size}곳
                </span>
                {!isOpen(mk) && (
                  <span className="muted small month-names">
                    {[...new Set(list.map((e) => e.p.name))]
                      .slice(0, 3)
                      .join(", ")}
                  </span>
                )}
              </button>
              {isOpen(mk) && (
                <ul className="list">
                  {list.map(({ p, v, i }) => (
                    <li
                      key={`${p.id}-${i}`}
                      className="place-card visit-card"
                      onClick={() => setEditing({ id: p.id, i })}
                    >
                      <div className="visit-date-badge">{dayLabel(v.date)}</div>
                      <div className="card-main">
                        <div className="visit-card-head">
                          <span className="visit-place">{p.list === "spot" ? `📍 ${p.name}` : p.name}</span>
                          {p.myRating > 0 && <Stars value={p.myRating} size={11} />}
                        </div>
                        {v.note ? (
                          <div className="visit-note">{v.note}</div>
                        ) : (
                          <div className="muted small">메모 없음 · 눌러서 기록하기</div>
                        )}

                      </div>
                      {(v.photos?.length ?? 0) > 0 && (
                        <PhotoGallery
                          ids={v.photos!}
                          onOpen={(k) => openPhotos(p.id, i, k)}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      ))}

      {editPlace && editing && (
        <VisitSheet
          key={`${editing.id}-${editing.i}`}
          place={editPlace}
          index={editing.i}
          onClose={() => setEditing(null)}
          onOpenPlace={() => {
            setEditing(null);
            openSheet(editPlace, false);
          }}
        />
      )}
      {viewer && (
        <PhotoViewer
          ids={viewer.ids}
          start={viewer.start}
          captions={viewer.captions}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
