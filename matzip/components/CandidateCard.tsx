"use client";
import { formatDistance } from "@/lib/geo";
import type { PlaceCandidate, PlaceInfo, SavedPlace } from "@/lib/types";
import { GoogleRating, MenuLinks, OpenBadge, PriceTag } from "./ui";

export type InfoSlot = PlaceInfo | null | "loading" | { error: string };

/** 카카오 검색 결과 1건 카드 (주변 검색·링크 추가 공용) */
export function CandidateCard({
  c,
  saved,
  info,
  onInfo,
  onSave,
}: {
  c: PlaceCandidate;
  saved?: SavedPlace;
  info?: InfoSlot;
  onInfo?: () => void;
  onSave: () => void;
}) {
  // Google 검색 결과는 영업정보가 함께 온다
  if (info === undefined && c.info) info = c.info;
  const realInfo = info && info !== "loading" && !("error" in info) ? info : null;
  return (
    <li className="card place-card">
      <div className="card-main" onClick={onSave}>
        <div className="title-row">
          <strong>{c.name}</strong>
          {saved && <span className="badge saved">{saved.status === "visited" ? "가봤음" : "저장됨"}</span>}
        </div>
        <div className="muted small">
          {c.category}
          {c.distanceM != null && ` · ${formatDistance(c.distanceM)}`}
          {" · "}
          {c.roadAddress || c.address}
        </div>
        {realInfo && (
          <div className="info-row">
            <OpenBadge info={realInfo} />
            <GoogleRating info={realInfo} />
            <PriceTag info={realInfo} />
          </div>
        )}
        <MenuLinks p={c} compact />
        {info === null && <div className="muted tiny">Google 영업정보 없음</div>}
        {info && info !== "loading" && "error" in info && <div className="error-text tiny">{info.error}</div>}
      </div>
      <div className="card-actions">
        {onInfo && info === undefined && (
          <button type="button" className="btn small ghost" onClick={onInfo}>영업시간</button>
        )}
        {info === "loading" && <span className="muted tiny">조회 중…</span>}
        <button type="button" className="btn small" onClick={onSave}>{saved ? "열기" : "저장"}</button>
      </div>
    </li>
  );
}
