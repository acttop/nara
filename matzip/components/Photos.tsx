"use client";
import { useRef, useState } from "react";
import { savePhoto, usePhotoUrl } from "@/lib/photos";

export function PhotoThumb({ id, onClick, size = 64 }: { id: string; onClick?: () => void; size?: number }) {
  const url = usePhotoUrl(id, "thumb");
  return (
    <button
      type="button"
      className="thumb"
      style={{ width: size, height: size, backgroundImage: url ? `url(${url})` : undefined }}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      aria-label="사진 크게 보기"
    />
  );
}

/**
 * 카드 안 큰 사진 묶음. 장수에 따라 배치가 바뀜
 * 예) 1장 → 가로 꽉 찬 4:3 한 장 / 2장 → 반반 / 3장 이상 → 3칸 격자, 6장 넘으면 마지막 칸에 "+N"
 */
export function PhotoGallery({ ids, onOpen }: { ids: string[]; onOpen: (index: number) => void }) {
  const shown = ids.slice(0, 6);
  const extra = ids.length - shown.length;
  const cls = ids.length === 1 ? "one" : ids.length === 2 ? "two" : "many";
  return (
    <div className={`gallery ${cls}`}>
      {shown.map((id, k) => (
        <GalleryTile
          key={id}
          id={id}
          // 1~2장은 크게 보이므로 원본 화질, 3장 이상은 미리보기 화질
          kind={ids.length <= 2 ? "full" : "thumb"}
          more={k === shown.length - 1 && extra > 0 ? extra : 0}
          onClick={() => onOpen(k)}
        />
      ))}
    </div>
  );
}

function GalleryTile({ id, kind, more, onClick }: { id: string; kind: "thumb" | "full"; more: number; onClick: () => void }) {
  const url = usePhotoUrl(id, kind);
  return (
    <button
      type="button"
      className="gallery-tile"
      style={{ backgroundImage: url ? `url(${url})` : undefined }}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={more ? `사진 ${more}장 더 보기` : "사진 크게 보기"}
    >
      {more > 0 && <span className="gallery-more">+{more}</span>}
    </button>
  );
}

/** 사진 선택 버튼. 아이폰에서는 [사진 보관함 / 사진 찍기 / 파일 선택] 메뉴가 뜬다. */
export function PhotoPicker({ onAdd, label = "📷 사진" }: { onAdd: (ids: string[]) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const onChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError("");
    const ids: string[] = [];
    for (const f of Array.from(files).slice(0, 10)) {
      try {
        ids.push(await savePhoto(f));
      } catch {
        setError("일부 사진을 저장하지 못했습니다. (저장 공간 또는 이미지 형식 확인)");
      }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    if (ids.length) onAdd(ids);
  };

  return (
    <>
      <label className={busy ? "btn small ghost disabled" : "btn small ghost"}>
        {busy ? "처리 중…" : label}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          disabled={busy}
          onChange={(e) => onChange(e.target.files)}
        />
      </label>
      {error && <span className="error-text tiny">{error}</span>}
    </>
  );
}

/** 전체 화면 사진 보기 (좌우 넘기기, 삭제) */
export function PhotoViewer({
  ids,
  start,
  caption,
  onClose,
  onDelete,
}: {
  ids: string[];
  start: number;
  caption?: string;
  onClose: () => void;
  onDelete?: (id: string) => void;
}) {
  const [i, setI] = useState(start);
  const id = ids[Math.min(i, ids.length - 1)];
  const url = usePhotoUrl(id, "full");
  const touchX = useRef<number | null>(null);
  if (!id) return null;
  const go = (d: number) => setI((x) => (x + d + ids.length) % ids.length);

  return (
    <div
      className="viewer"
      role="dialog"
      aria-label="사진 보기"
      onClick={(e) => {
        // 상세 시트 배경 클릭(시트 닫기)으로 전파되지 않게 막음
        e.stopPropagation();
        onClose();
      }}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current == null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        touchX.current = null;
      }}
    >
      <div className="viewer-top" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="viewer-btn" onClick={onClose}>닫기</button>
        <span>{ids.length > 1 ? `${i + 1} / ${ids.length}` : caption}</span>
        {onDelete ? (
          <button
            type="button"
            className="viewer-btn danger"
            onClick={() => {
              if (!confirm("이 사진을 삭제할까요?")) return;
              onDelete(id);
              if (ids.length <= 1) onClose();
              else setI((x) => Math.min(x, ids.length - 2));
            }}
          >
            삭제
          </button>
        ) : (
          <span />
        )}
      </div>
      {url && <img src={url} alt={caption ?? "방문 사진"} onClick={(e) => e.stopPropagation()} />}
      {ids.length > 1 && caption && <div className="viewer-caption">{caption}</div>}
    </div>
  );
}
