"use client";
import { formatDistance } from "@/lib/geo";
import { autoSpotKind, spotIcon } from "@/lib/spot";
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
  spot,
}: {
  c: PlaceCandidate;
  saved?: SavedPlace;
  info?: InfoSlot;
  onInfo?: () => void;
  onSave: () => void;
  /** 가볼 곳 추가 화면: 메뉴 링크 대신 종류 표시 */
  spot?: boolean;
}) {
  // Google 검색 결과는 영업정보가 함께 온다
  if (info === undefined && c.info) info = c.info;
  const realInfo = info && info !== "loading" && !("error" in info) ? info : null;
  return (
    <li className="card place-card">
      <div className="card-main" onClick={onSave}>
        <div className="title-row">
          <strong>{c.name}</strong>
          {saved && (
            <span className="badge saved">
              {saved.list === "spot" ? "가볼 곳" : "맛집"} {saved.status === "visited" ? "가봤음" : "저장됨"}
            </span>
          )}
        </div>
        <div className="muted small">
          {spot && <span className="kind">{spotIcon(autoSpotKind(c))} {autoSpotKind(c)}</span>}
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
        {!spot && <MenuLinks p={c} compact />}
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
