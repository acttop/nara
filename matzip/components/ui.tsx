"use client";
import { openStatus } from "@/lib/hours";
import { kakaoMenuUrl, naverMenuUrl } from "@/lib/menuLinks";
import type { PlaceCandidate, PlaceInfo } from "@/lib/types";

export function Stars({
  value,
  onChange,
  size = 18,
}: {
  value: number;
  onChange?: (v: number) => void;
  size?: number;
}) {
  return (
    <span className="stars" role={onChange ? "radiogroup" : "img"} aria-label={`내 평점 ${value}점`}>
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button
            key={n}
            type="button"
            className={n <= value ? "star on" : "star"}
            style={{ fontSize: size + 8 }}
            aria-label={`${n}점`}
            onClick={() => onChange(n === value ? 0 : n)}
          >
            ★
          </button>
        ) : (
          <span key={n} className={n <= value ? "star on" : "star"} style={{ fontSize: size }}>
            ★
          </span>
        ),
      )}
    </span>
  );
}

/** 영업 상태 배지. 예) [영업 중] 21:00 영업 종료 */
export function OpenBadge({ info, compact }: { info?: PlaceInfo | null; compact?: boolean }) {
  if (!info) return null;
  if (info.businessStatus === "CLOSED_PERMANENTLY") return <span className="badge closed">폐업</span>;
  if (info.businessStatus === "CLOSED_TEMPORARILY") return <span className="badge closed">임시 휴업</span>;
  const s = openStatus(info.periods, undefined, info.utcOffsetMinutes);
  return (
    <span className="open-line">
      <span className={`badge ${s.state}`}>{s.label}</span>
      {!compact && s.detail && <span className="muted"> {s.detail}</span>}
    </span>
  );
}

/** Google 평점 + 리뷰 수. 리뷰 30개 미만은 신뢰도 낮음 표시 */
export function GoogleRating({ info }: { info?: PlaceInfo | null }) {
  if (!info || info.rating == null) return null;
  const few = (info.ratingCount ?? 0) < 30;
  return (
    <span className={few ? "grating few" : "grating"} title="Google 평점">
      G ★{info.rating.toFixed(1)}
      <span className="muted">
        {" "}({(info.ratingCount ?? 0).toLocaleString()}{few ? ", 리뷰 적음" : ""})
      </span>
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** 가격대 표시. 예) 💰 10,000~20,000원 */
export function PriceTag({ info }: { info?: PlaceInfo | null }) {
  if (!info?.priceText) return null;
  return <span className="price">💰 {info.priceText}</span>;
}

/** 카카오맵·네이버 지도 공식 페이지의 메뉴로 바로 이동 */
export function MenuLinks({ p, compact }: { p: PlaceCandidate; compact?: boolean }) {
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  if (p.kakaoId.startsWith("g:")) {
    // 해외 등 Google 장소: 구글 지도의 메뉴·사진 탭에서 확인
    return (
      <span className={compact ? "menu-links compact" : "menu-links"} onClick={stop}>
        <a href={p.info?.mapsUri ?? p.kakaoUrl} target="_blank" rel="noreferrer">
          {compact ? "메뉴(구글)" : "구글 지도에서 메뉴·사진"}
        </a>
      </span>
    );
  }
  return (
    <span className={compact ? "menu-links compact" : "menu-links"} onClick={stop}>
      <a href={kakaoMenuUrl(p)} target="_blank" rel="noreferrer">{compact ? "메뉴(카카오)" : "카카오맵 메뉴"}</a>
      <a href={naverMenuUrl(p)} target="_blank" rel="noreferrer">{compact ? "메뉴(네이버)" : "네이버 메뉴"}</a>
    </span>
  );
}
