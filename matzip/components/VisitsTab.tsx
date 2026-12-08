"use client";
import { useMemo, useState } from "react";
import { kindOf } from "@/lib/kind";
import { usePlaces } from "@/lib/store";
import type { SavedPlace, Visit } from "@/lib/types";
import { PhotoThumb, PhotoViewer } from "./Photos";
import { Empty, Stars } from "./ui";

type Entry = { p: SavedPlace; v: Visit; i: number };

/** "2026-12-08" → "2026년 12월" */
const monthOf = (date: string) => `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`;
/** "2026-12-08" → "12.8 (화)" */
const dayLabel = (date: string) => {
  const d = new Date(`${date}T00:00:00`);
  return `${d.getMonth() + 1}.${d.getDate()} (${"일월화수목금토"[d.getDay()]})`;
};

/**
 * 방문 기록 탭: 방문 기록이 있는 맛집만, 방문한 날짜 최신순 (월별로 묶음)
 * 예) 2026년 12월 → 12.8 (월) 면가명가 · 칼국수 맛있음 [사진]
 */
export function VisitsTab({ openSheet }: { openSheet: (p: SavedPlace, isNew: boolean) => void }) {
  const places = usePlaces();
  const [text, setText] = useState("");
  const [viewer, setViewer] = useState<{ ids: string[]; start: number; caption: string } | null>(null);

  const visited = places.filter((p) => p.visits.length > 0);
  const entries = useMemo(() => {
    const t = text.trim().toLowerCase();
    return places
      .flatMap((p) => p.visits.map((v, i) => ({ p, v, i })))
      .filter(({ p, v }) => !t || [p.name, v.note, kindOf(p), p.address].join(" ").toLowerCase().includes(t))
      .sort((a, b) => b.v.date.localeCompare(a.v.date));
  }, [places, text]);

  const groups = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) {
      const k = monthOf(e.v.date);
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return [...m.entries()];
  }, [entries]);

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
          <b>{places.reduce((n, p) => n + p.visits.reduce((k, v) => k + (v.photos?.length ?? 0), 0), 0)}</b> 장 사진
        </div>
      </div>
      <input
        type="search"
        value={text}
        placeholder="맛집 이름·메모 검색"
        aria-label="방문 기록 검색"
        onChange={(e) => setText(e.target.value)}
        style={{ margin: "10px 0" }}
      />

      {visited.length === 0 && (
        <Empty>
          아직 방문 기록이 없습니다. 맛집 상세 화면의 <b>방문 기록</b>에서 날짜·메모·사진을 넣고 저장해 보세요.
        </Empty>
      )}
      {visited.length > 0 && entries.length === 0 && <Empty>‘{text}’에 맞는 방문 기록이 없습니다.</Empty>}

      {groups.map(([month, list]) => (
        <section key={month} className="visit-month">
          <div className="section-title">
            {month} <span className="muted small">{list.length}회</span>
          </div>
          <ul className="list">
            {list.map(({ p, v, i }) => (
              <li key={`${p.id}-${i}`} className="place-card visit-card" onClick={() => openSheet(p, false)}>
                <div className="visit-date-badge">{dayLabel(v.date)}</div>
                <div className="card-main">
                  <div className="title-row">
                    <strong>{p.name}</strong>
                    {p.myRating > 0 && <Stars value={p.myRating} size={13} />}
                  </div>
                  <div className="muted small">
                    {kindOf(p) && <span className="kind">{kindOf(p)}</span>}
                    {p.category}
                    {p.visits.length > 1 && ` · 총 ${p.visits.length}회 방문`}
                  </div>
                  {v.note && <div className="visit-note">{v.note}</div>}
                  {(v.photos?.length ?? 0) > 0 && (
                    <div className="thumbs" onClick={(e) => e.stopPropagation()}>
                      {v.photos!.map((id, k) => (
                        <PhotoThumb
                          key={id}
                          id={id}
                          size={56}
                          onClick={() => setViewer({ ids: v.photos!, start: k, caption: `${p.name} · ${v.date}` })}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {viewer && <PhotoViewer ids={viewer.ids} start={viewer.start} caption={viewer.caption} onClose={() => setViewer(null)} />}
    </div>
  );
}
