"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { distanceM, formatDistance, type Coords } from "@/lib/geo";
import { todayWeekdayTextIndex } from "@/lib/hours";
import { sharePlaces } from "@/lib/share";
import { patchInfo, removePlace, upsertPlace, usePlaces } from "@/lib/store";
import { COMMON_KINDS, kindOf } from "@/lib/kind";
import { SPOT_KINDS, areaOf, autoSpotKind, isSpot, regionOf, spotIcon, spotKindOf } from "@/lib/spot";
import type { PlaceInfo, SavedPlace, Visit } from "@/lib/types";
import { sortVisits } from "./VisitSheet";
import { PhotoPicker, PhotoThumb, PhotoViewer } from "./Photos";
import { GoogleRating, MenuLinks, OpenBadge, PriceTag, Stars } from "./ui";
import dynamic from "next/dynamic";
const MapView = dynamic(() => import("./MapView").then((m) => m.MapView), { ssr: false });

export async function fetchPlaceInfo(p: { name: string; lat: number; lng: number; kakaoId?: string }) {
  // Google에서 찾은 식당(해외 등)은 장소 ID로 바로 조회
  const q = p.kakaoId?.startsWith("g:")
    ? new URLSearchParams({ id: p.kakaoId.slice(2) })
    : new URLSearchParams({ name: p.name, lat: String(p.lat), lng: String(p.lng) });
  const { info } = await api<{ info: PlaceInfo | null }>(`/api/place-info?${q}`);
  return info;
}

/**
 * 종류 고르기. 예) 카카오 분류가 "음식점"뿐인 곳을 "한식"으로 바꾸면 내 맛집 종류 필터에 "한식"으로 잡힘
 * - "자동"을 고르면 원래 분류로 돌아감
 */
function KindPicker({ d, onChange }: { d: SavedPlace; onChange: (kind: string | undefined) => void }) {
  const places = usePlaces();
  const [text, setText] = useState("");
  // 가볼 곳은 가볼 곳 종류(관광명소·자연·공원…), 맛집은 음식 종류(한식·일식…)
  const spot = isSpot(d);
  const of = spot ? spotKindOf : kindOf;
  const auto = spot ? autoSpotKind(d) : kindOf({ ...d, kind: undefined });
  const current = of(d);
  // 기본 종류 + 같은 목록에서 이미 쓰는 종류(직접 만든 종류 포함, 중복 제거)
  const options = [
    ...new Set([...(spot ? SPOT_KINDS : COMMON_KINDS), ...places.filter((p) => isSpot(p) === spot).map((p) => of(p)).filter(Boolean)]),
  ];
  const pick = (k: string) => onChange(k === auto ? undefined : k);
  const addCustom = () => {
    const k = text.trim();
    if (k) pick(k);
    setText("");
  };
  return (
    <div className="field">
      <label>종류</label>
      <div className="chips kind-chips">
        <button type="button" className={!d.kind ? "chip on" : "chip"} onClick={() => onChange(undefined)}>
          자동{auto ? ` (${auto})` : ""}
        </button>
        {options
          .filter((k) => k !== auto)
          .map((k) => (
            <button key={k} type="button" className={d.kind && current === k ? "chip on" : "chip"} onClick={() => pick(k)}>
              {spot ? `${spotIcon(k)} ${k}` : k}
            </button>
          ))}
      </div>
      <div className="row">
        <input
          value={text}
          placeholder={spot ? "목록에 없으면 직접 만들기 (예: 야경, 벚꽃)" : "목록에 없으면 직접 입력 (예: 국밥)"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <button type="button" className="btn small" onClick={addCustom}>적용</button>
      </div>
    </div>
  );
}

const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date()); // YYYY-MM-DD

function ChipInput({
  label,
  values,
  placeholder,
  onChange,
}: {
  label: string;
  values: string[];
  placeholder: string;
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState("");
  const add = () => {
    const items = text.split(",").map((s) => s.trim()).filter(Boolean);
    if (items.length) onChange([...values, ...items.filter((i) => !values.includes(i))]);
    setText("");
  };
  return (
    <div className="field">
      <label>{label}</label>
      <div className="chips">
        {values.map((v) => (
          <button key={v} type="button" className="chip removable" onClick={() => onChange(values.filter((x) => x !== v))}>
            {v} ✕
          </button>
        ))}
      </div>
      <div className="row">
        <input
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn small" onClick={add}>추가</button>
      </div>
    </div>
  );
}

export function PlaceSheet({
  place,
  isNew,
  here,
  onClose,
}: {
  place: SavedPlace;
  isNew: boolean;
  here: Coords | null;
  onClose: () => void;
}) {
  const [d, setD] = useState<SavedPlace>(place);
  const [infoState, setInfoState] = useState<"idle" | "loading" | "error">("idle");
  const [infoError, setInfoError] = useState("");
  const [visitDate, setVisitDate] = useState(today());
  const [visitNote, setVisitNote] = useState("");
  const [visitPhotos, setVisitPhotos] = useState<string[]>([]);
  const [viewer, setViewer] = useState<{ visit: number; start: number } | null>(null);
  const set = <K extends keyof SavedPlace>(k: K, v: SavedPlace[K]) => setD((x) => ({ ...x, [k]: v }));

  const refreshInfo = async () => {
    setInfoState("loading");
    try {
      const info = await fetchPlaceInfo(d);
      setD((x) => ({ ...x, info }));
      if (!isNew) patchInfo(d.id, info);
      setInfoState("idle");
    } catch (e) {
      setInfoError((e as Error).message);
      setInfoState("error");
    }
  };

  // 새로 저장하는 식당은 영업정보를 자동 조회 (저장된 식당은 [새로고침]으로만 조회해 과금 절감)
  useEffect(() => {
    if (isNew && !d.info) void refreshInfo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 방문 기록 입력칸에 쓰다 만 내용(메모·사진, 또는 오늘이 아닌 날짜)이 있는지 */
  const visitPending = visitNote.trim() !== "" || visitPhotos.length > 0 || visitDate !== today();

  const withVisit = (x: SavedPlace): SavedPlace => {
    const newVisit = { date: visitDate, note: visitNote.trim(), photos: visitPhotos };
    const visits = [newVisit, ...x.visits].sort((a, b) => b.date.localeCompare(a.date));
    return { ...x, visits, status: "visited" };
  };

  // [방문 기록 추가]를 누르지 않고 [저장]만 눌러도 입력한 방문 기록이 빠지지 않게 함께 저장
  const save = () => {
    const next = visitPending ? withVisit(d) : d;
    upsertPlace({ ...next, visits: sortVisits(next.visits.map((v) => ({ ...v, note: v.note.trim() }))) });
    onClose();
  };

  const addVisit = () => {
    setD(withVisit);
    setVisitNote("");
    setVisitPhotos([]);
    setVisitDate(today());
  };

  /** i번째 방문 기록 날짜·메모 수정 (저장 버튼을 눌러야 확정, 저장할 때 날짜순 정렬) */
  const setVisit = (i: number, patch: Partial<Visit>) =>
    setD((x) => ({ ...x, visits: x.visits.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));

  /** i번째 방문 기록의 사진 목록 변경 (저장 버튼을 눌러야 확정) */
  const setVisitPhotoIds = (i: number, photos: string[]) =>
    setD((x) => ({ ...x, visits: x.visits.map((v, j) => (j === i ? { ...v, photos } : v)) }));

  const spot = isSpot(d);
  const abroad = regionOf(d) === "overseas";
  const dist = here && !(spot && abroad) ? formatDistance(distanceM(here, d)) : "";
  const todayIdx = todayWeekdayTextIndex(undefined, d.info?.utcOffsetMinutes);
  const isGoogle = d.kakaoId.startsWith("g:");
  const naverUrl = `https://map.naver.com/p/search/${encodeURIComponent(`${d.name} ${d.roadAddress || d.address}`)}`;
  const googleUrl =
    d.info?.mapsUri ??
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.name)}&query_place_id=${d.info?.googlePlaceId ?? ""}`;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={`${d.name} 상세`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="link-btn" onClick={onClose}>닫기</button>
          <strong>{spot ? (isNew ? "가볼 곳 저장" : "가볼 곳 정보") : isNew ? "맛집 저장" : "맛집 정보"}</strong>
          <button type="button" className="link-btn strong" onClick={save}>저장</button>
        </div>

        <div className="sheet-body">
          <h2 className="place-title">{d.name}</h2>
          <div className="muted">
            {spot && `${abroad ? "✈️ 해외" : "🇰🇷 국내"} · ${areaOf(d)} · `}
            {d.categoryPath || d.category}
            {dist && ` · ${dist}`}
          </div>
          <div className="muted small">{d.roadAddress || d.address}</div>

          {Number.isFinite(d.lat) && Number.isFinite(d.lng) && (
            <MapView
              compact
              here={here}
              focus="pins"
              pins={[{ id: d.id, name: d.name, lat: d.lat, lng: d.lng, label: d.info?.rating != null ? `★${d.info.rating.toFixed(1)}` : "📍", saved: d.status === "visited" }]}
              onSelect={() => {}}
            />
          )}

          <div className="ext-links">
            {!isGoogle && <a href={d.kakaoUrl} target="_blank" rel="noreferrer">카카오맵</a>}
            {!isGoogle && <a href={naverUrl} target="_blank" rel="noreferrer">네이버지도</a>}
            <a href={isGoogle ? (d.info?.mapsUri ?? d.kakaoUrl) : googleUrl} target="_blank" rel="noreferrer">구글지도</a>
            {d.phone && <a href={`tel:${d.phone}`}>전화</a>}
            <button
              type="button"
              className="share-btn"
              onClick={async () => {
                const r = await sharePlaces([d]).catch(() => null);
                if (r === "copied") alert("가게 이름과 장소를 복사했습니다. 카톡·메시지에 붙여넣으세요.");
              }}
            >
              공유
            </button>
          </div>

          {!spot && (
          <section className="card">
            <div className="section-title">
              메뉴 보기 <span className="src">공식 지도 페이지</span>
            </div>
            <p className="muted small" style={{ margin: "0 0 8px" }}>
              메뉴와 가격은 {isGoogle ? "구글 지도" : "카카오맵·네이버 지도"}에서 최신 정보로 확인하고, 마음에 드는 메뉴는 아래 [메뉴]에 적어 두세요.
            </p>
            <MenuLinks p={d} />
          </section>
          )}

          <section className="card">
            <div className="section-title">
              영업시간 · 평점 <span className="src">Google Places</span>
              <button type="button" className="link-btn" onClick={refreshInfo} disabled={infoState === "loading"}>
                {infoState === "loading" ? "조회 중…" : "새로고침"}
              </button>
            </div>
            {infoState === "error" && <p className="error-text">{infoError}</p>}
            {d.info ? (
              <>
                <div className="info-row">
                  <OpenBadge info={d.info} />
                  <GoogleRating info={d.info} />
                  <PriceTag info={d.info} />
                </div>
                {d.info.summary && <p className="summary">“{d.info.summary}”</p>}
                {d.info.weekdayText.length > 0 ? (
                  <ul className="hours">
                    {d.info.weekdayText.map((t, i) => (
                      <li key={t} className={i === todayIdx ? "today" : ""}>{t}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted small">Google에 등록된 영업시간이 없습니다.</p>
                )}
                {d.info.reviews && d.info.reviews.length > 0 && (
                  <div className="reviews">
                    <div className="sub-title">최근 Google 리뷰</div>
                    {d.info.reviews.map((r, i) => (
                      <blockquote key={i} className="review">
                        <div className="review-head">
                          <Stars value={r.rating} size={11} />
                          <span className="muted tiny">{r.author} · {r.when}</span>
                        </div>
                        <p>{r.text.length > 140 ? `${r.text.slice(0, 140)}…` : r.text}</p>
                      </blockquote>
                    ))}
                    {d.info.mapsUri && (
                      <a className="tiny" href={d.info.mapsUri} target="_blank" rel="noreferrer">Google 지도에서 리뷰 더 보기</a>
                    )}
                  </div>
                )}
                {d.info.reviews === undefined && (
                  <p className="muted tiny">가격대·리뷰는 [새로고침]을 누르면 표시됩니다.</p>
                )}
                <p className="muted tiny">
                  Google 매칭: {d.info.googleName} · {new Date(d.info.fetchedAt).toLocaleDateString("ko-KR")} 조회
                </p>
              </>
            ) : (
              infoState !== "loading" && (
                <p className="muted small">Google에서 이 {spot ? "장소" : "식당"}를 찾지 못했습니다. 카카오맵·네이버지도 링크에서 확인해 주세요.</p>
              )
            )}
          </section>

          <section className="card">
            <div className="field">
              <label>저장 목록</label>
              <div className="segmented list-toggle" role="group" aria-label="저장 목록">
                {(
                  [
                    [false, "🍽️ 맛집"],
                    [true, "📍 가볼 곳"],
                  ] as const
                ).map(([s, label]) => (
                  <button
                    key={label}
                    type="button"
                    className={spot === s ? "on" : ""}
                    // 목록을 옮기면 종류 체계가 달라지므로 직접 고른 종류는 자동으로 되돌림
                    onClick={() => spot !== s && setD((x) => ({ ...x, list: s ? "spot" : undefined, kind: undefined }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="segmented">
              {(["want", "visited"] as const).map((s) => (
                <button key={s} type="button" className={d.status === s ? "on" : ""} onClick={() => set("status", s)}>
                  {s === "want" ? "가보고 싶음" : "가봤음"}
                </button>
              ))}
            </div>
            <KindPicker d={d} onChange={(k) => set("kind", k)} />
            <div className="field">
              <label>내 평점</label>
              <Stars value={d.myRating} onChange={(v) => set("myRating", v)} />
            </div>
            {!spot && (
              <ChipInput label="메뉴" values={d.menus} placeholder="예: 순대국, 수육 (쉼표로 여러 개)" onChange={(v) => set("menus", v)} />
            )}
            <ChipInput
              label="태그"
              values={d.tags}
              placeholder={spot ? "예: 가족여행, 벚꽃, 야경" : "예: 회식, 혼밥, 데이트"}
              onChange={(v) => set("tags", v)}
            />
            <div className="field">
              <label>메모</label>
              <textarea
                rows={3}
                value={d.memo}
                placeholder={spot ? "가는 법, 입장료, 좋은 계절, 같이 갈 사람 등" : "웨이팅, 주차, 추천 조합 등"}
                onChange={(e) => set("memo", e.target.value)}
              />
            </div>
          </section>

          <section className="card">
            <div className="section-title">방문 기록 ({d.visits.length})</div>
            <div className="visit-form">
              <div className="row">
                <input type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} style={{ maxWidth: 150 }} />
                <input value={visitNote} placeholder="한 줄 메모" onChange={(e) => setVisitNote(e.target.value)} />
              </div>
              {visitPhotos.length > 0 && (
                <div className="thumbs">
                  {visitPhotos.map((id) => (
                    <span key={id} className="thumb-wrap">
                      <PhotoThumb id={id} size={56} />
                      <button
                        type="button"
                        className="thumb-x"
                        aria-label="사진 빼기"
                        onClick={() => setVisitPhotos((p) => p.filter((x) => x !== id))}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="row">
                <PhotoPicker onAdd={(ids) => setVisitPhotos((p) => [...p, ...ids])} />
                <button type="button" className="btn small grow" onClick={addVisit}>
                  방문 기록 추가{visitPhotos.length > 0 ? ` (사진 ${visitPhotos.length})` : ""}
                </button>
              </div>
            </div>
            <ul className="visits">
              {d.visits.map((v, i) => (
                <li key={`${v.date}-${i}`}>
                  <div className="visit-head">
                    <input
                      type="date"
                      className="visit-date-input"
                      aria-label="방문 날짜 수정"
                      value={v.date}
                      onChange={(e) => e.target.value && setVisit(i, { date: e.target.value })}
                    />
                    <input
                      className="grow visit-note-input"
                      aria-label="방문 메모 수정"
                      value={v.note}
                      placeholder="메모"
                      onChange={(e) => setVisit(i, { note: e.target.value })}
                    />
                    <button
                      type="button"
                      className="link-btn danger"
                      onClick={() => {
                        if ((v.photos?.length ?? 0) > 0 && !confirm("사진이 있는 방문 기록입니다. 삭제할까요?")) return;
                        set("visits", d.visits.filter((_, j) => j !== i));
                      }}
                    >
                      삭제
                    </button>
                  </div>
                  <div className="thumbs">
                    {(v.photos ?? []).map((id, k) => (
                      <PhotoThumb key={id} id={id} size={64} onClick={() => setViewer({ visit: i, start: k })} />
                    ))}
                    <PhotoPicker label="+ 사진" onAdd={(ids) => setVisitPhotoIds(i, [...(v.photos ?? []), ...ids])} />
                  </div>
                </li>
              ))}
            </ul>
            {visitPending && (
              <p className="muted tiny">입력한 방문 기록은 [저장]을 누르면 함께 저장됩니다.</p>
            )}
            {d.visits.length > 0 && (
              <p className="muted tiny">기존 방문 기록의 날짜·메모·사진을 고친 뒤 상단 [저장]을 눌러야 반영됩니다.</p>
            )}
          </section>

          {d.links.length > 0 && (
            <section className="card">
              <div className="section-title">처음 찾은 링크</div>
              {d.links.map((l) => (
                <a key={l} className="source-link" href={l} target="_blank" rel="noreferrer">{l}</a>
              ))}
            </section>
          )}

          <button type="button" className="btn primary block" onClick={save}>저장</button>
          {!isNew && (
            <button
              type="button"
              className="btn danger block"
              onClick={() => {
                if (confirm(`'${d.name}'을(를) 삭제할까요?`)) {
                  removePlace(d.id);
                  onClose();
                }
              }}
            >
              삭제
            </button>
          )}
          <p className="muted tiny center">
            {isGoogle
              ? `${spot ? "장소" : "식당"} 정보·영업시간/평점: Google Places (영업 여부는 현지 시간 기준)`
              : `${spot ? "장소" : "식당"} 기본정보: 카카오 로컬 · 영업시간/평점: Google Places`}
          </p>
        </div>
      </div>
      {viewer && d.visits[viewer.visit] && (
        <PhotoViewer
          ids={d.visits[viewer.visit].photos ?? []}
          start={viewer.start}
          caption={`${d.name} · ${d.visits[viewer.visit].date}`}
          onClose={() => setViewer(null)}
          onDelete={(id) =>
            setVisitPhotoIds(viewer.visit, (d.visits[viewer.visit].photos ?? []).filter((x) => x !== id))
          }
        />
      )}
    </div>
  );
}
