"use client";
import { useState } from "react";
import { patchPlace } from "@/lib/store";
import type { SavedPlace, Visit } from "@/lib/types";
import { PhotoPicker, PhotoThumb, PhotoViewer } from "./Photos";
import { Stars } from "./ui";

/** 방문 기록 정렬: 최신 날짜가 앞으로 */
export const sortVisits = (visits: Visit[]) => [...visits].sort((a, b) => b.date.localeCompare(a.date));

/**
 * 방문 기록 하나 수정 화면 (방문기록 탭에서 기록을 누르면 열림)
 * - 날짜·메모·사진 수정, 기록 삭제
 * - 맛집 정보는 이름과 내 평점만. 전체 정보는 [맛집 정보]로 이동
 * 예) 12.7 면가명가 "칼국수 진함" → 날짜를 12.6으로, 메모에 "주차 불편" 추가 후 [저장]
 */
export function VisitSheet({
  place,
  index,
  onClose,
  onOpenPlace,
}: {
  place: SavedPlace;
  index: number;
  onClose: () => void;
  onOpenPlace: () => void;
}) {
  const orig = place.visits[index];
  const [date, setDate] = useState(orig?.date ?? "");
  const [note, setNote] = useState(orig?.note ?? "");
  const [photos, setPhotos] = useState<string[]>(orig?.photos ?? []);
  const [rating, setRating] = useState(place.myRating);
  const [viewer, setViewer] = useState<number | null>(null);
  if (!orig) return null;

  const changed =
    date !== orig.date || note !== orig.note || photos.join() !== (orig.photos ?? []).join() || rating !== place.myRating;

  const save = () => {
    if (!date) return;
    const visits = place.visits.map((v, i) => (i === index ? { ...v, date, note: note.trim(), photos } : v));
    patchPlace(place.id, { visits: sortVisits(visits), myRating: rating, status: "visited" });
    onClose();
  };
  const remove = () => {
    if (!confirm(`${orig.date} 방문 기록을 삭제할까요?${photos.length ? ` (사진 ${photos.length}장 포함)` : ""}`)) return;
    patchPlace(place.id, { visits: place.visits.filter((_, i) => i !== index) });
    onClose();
  };
  const close = () => {
    if (changed && !confirm("수정한 내용을 저장하지 않고 닫을까요?")) return;
    onClose();
  };

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" role="dialog" aria-label={`${place.name} 방문 기록`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="link-btn" onClick={close}>닫기</button>
          <strong>방문 기록</strong>
          <button type="button" className="link-btn strong" onClick={save} disabled={!date}>저장</button>
        </div>
        <div className="sheet-body">
          <div className="visit-sheet-place">
            <h2 className="place-title">{place.name}</h2>
            <button type="button" className="link-btn" onClick={onOpenPlace}>맛집 정보 ›</button>
          </div>
          <section className="card">
            <div className="field">
              <label>내 평점</label>
              <Stars value={rating} onChange={setRating} />
            </div>
            <div className="field">
              <label>방문 날짜</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="방문 날짜" />
            </div>
            <div className="field">
              <label>메모</label>
              <textarea
                rows={5}
                value={note}
                aria-label="방문 메모"
                placeholder="먹은 메뉴, 맛, 웨이팅, 함께 간 사람 등"
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="field">
              <label>사진 ({photos.length})</label>
              <div className="thumbs">
                {photos.map((id, k) => (
                  <span key={id} className="thumb-wrap">
                    <PhotoThumb id={id} size={72} onClick={() => setViewer(k)} />
                    <button
                      type="button"
                      className="thumb-x"
                      aria-label="사진 빼기"
                      onClick={() => setPhotos((p) => p.filter((x) => x !== id))}
                    >
                      ✕
                    </button>
                  </span>
                ))}
                <PhotoPicker label="+ 사진" onAdd={(ids) => setPhotos((p) => [...p, ...ids])} />
              </div>
            </div>
          </section>
          <button type="button" className="btn ghost danger-btn" onClick={remove}>
            이 방문 기록 삭제
          </button>
        </div>
      </div>
      {viewer != null && photos[viewer] && (
        <PhotoViewer
          ids={photos}
          start={viewer}
          caption={`${place.name} · ${date}`}
          onClose={() => setViewer(null)}
          onDelete={(id) => setPhotos((p) => p.filter((x) => x !== id))}
        />
      )}
    </div>
  );
}
