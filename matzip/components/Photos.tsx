"use client";
import { useEffect, useRef, useState } from "react";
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
/**
 * 전체 화면 사진 보기. 옆으로 밀어서 넘기기(아이폰 기본 스크롤처럼 손가락을 따라 움직임), ‹ › 버튼, 아래로 밀면 닫힘
 * - captions: 사진마다 다른 설명. 예) ["면가명가 · 2026-12-07", "샘플 스시 · 2026-12-05"]
 * - 사진을 한 번 누르면 위아래 막대 숨김/보임, 검은 바탕을 누르면 닫힘
 */
export function PhotoViewer({
  ids,
  start,
  caption,
  captions,
  onClose,
  onDelete,
}: {
  ids: string[];
  start: number;
  caption?: string;
  captions?: string[];
  onClose: () => void;
  onDelete?: (id: string) => void;
}) {
  const [i, setI] = useState(Math.min(start, Math.max(ids.length - 1, 0)));
  const [chrome, setChrome] = useState(true);
  const strip = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [dragY, setDragY] = useState(0);

  // 처음 연 사진 위치로 이동 (애니메이션 없이)
  useEffect(() => {
    const el = strip.current;
    if (el) el.scrollLeft = start * el.clientWidth;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 키보드 ← → Esc (아이패드·PC)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (ids.length === 0) return null;
  const cur = Math.min(i, ids.length - 1);
  const go = (d: number) => {
    const el = strip.current;
    const next = Math.min(Math.max(cur + d, 0), ids.length - 1);
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
    setI(next);
  };
  const label = captions?.[cur] ?? caption;

  return (
    <div
      className={`viewer${chrome ? "" : " bare"}`}
      role="dialog"
      aria-label="사진 보기"
      style={dragY ? { transform: `translateY(${dragY}px)`, opacity: Math.max(0.3, 1 - dragY / 400) } : undefined}
      onClick={(e) => {
        // 상세 시트 배경 클릭(시트 닫기)으로 전파되지 않게 막음
        e.stopPropagation();
        onClose();
      }}
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchMove={(e) => {
        if (!touch.current) return;
        const dy = e.touches[0].clientY - touch.current.y;
        const dx = e.touches[0].clientX - touch.current.x;
        // 아래로 미는 동작(세로가 더 큼)만 따라 내려감
        if (dy > 0 && dy > Math.abs(dx) * 1.5) setDragY(dy);
      }}
      onTouchEnd={() => {
        if (dragY > 120) onClose();
        setDragY(0);
        touch.current = null;
      }}
    >
      <div className="viewer-top" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="viewer-btn" onClick={onClose}>닫기</button>
        <span className="viewer-count">{ids.length > 1 ? `${cur + 1} / ${ids.length}` : ""}</span>
        {onDelete ? (
          <button
            type="button"
            className="viewer-btn danger"
            onClick={() => {
              if (!confirm("이 사진을 삭제할까요?")) return;
              onDelete(ids[cur]);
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
      <div
        ref={strip}
        className="viewer-strip"
        onScroll={(e) => {
          const el = e.currentTarget;
          const n = Math.round(el.scrollLeft / el.clientWidth);
          if (n !== cur) setI(n);
        }}
      >
        {ids.map((id, k) => (
          <ViewerSlide
            key={id}
            id={id}
            // 지금 사진과 양옆 사진만 원본을 불러옴 (많아도 빠르게)
            load={Math.abs(k - cur) <= 1}
            alt={captions?.[k] ?? caption ?? "방문 사진"}
            onTap={() => setChrome((c) => !c)}
          />
        ))}
      </div>
      {ids.length > 1 && cur > 0 && (
        <button type="button" className="viewer-nav prev" aria-label="이전 사진" onClick={(e) => (e.stopPropagation(), go(-1))}>‹</button>
      )}
      {ids.length > 1 && cur < ids.length - 1 && (
        <button type="button" className="viewer-nav next" aria-label="다음 사진" onClick={(e) => (e.stopPropagation(), go(1))}>›</button>
      )}
      {(label || ids.length > 1) && (
        <div className="viewer-bottom" onClick={(e) => e.stopPropagation()}>
          {label && <div className="viewer-caption">{label}</div>}
          {ids.length > 1 && ids.length <= 20 && (
            <div className="viewer-dots">
              {ids.map((id, k) => (
                <span key={id} className={k === cur ? "on" : ""} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ViewerSlide({ id, load, alt, onTap }: { id: string; load: boolean; alt: string; onTap: () => void }) {
  const full = usePhotoUrl(load ? id : undefined, "full");
  const thumb = usePhotoUrl(id, "thumb");
  const url = full ?? thumb;
  return (
    <div className="viewer-slide">
      {url && (
        <img
          src={url}
          alt={alt}
          onClick={(e) => {
            e.stopPropagation();
            onTap();
          }}
        />
      )}
    </div>
  );
}
