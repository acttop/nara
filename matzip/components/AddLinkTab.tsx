"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { Coords } from "@/lib/geo";
import { pickConfident } from "@/lib/autopick";
import { newSavedPlace, readPlaces, removePlace, upsertPlace, usePlaces } from "@/lib/store";
import { fetchPlaceInfo } from "./PlaceSheet";
import type { PlaceCandidate, PlaceList, ResolveLinkResult, SavedPlace } from "@/lib/types";
import { CandidateCard } from "./CandidateCard";
import { Empty } from "./ui";
import dynamic from "next/dynamic";
const MapView = dynamic(() => import("./MapView").then((m) => m.MapView), { ssr: false });

export function AddLinkTab({
  here,
  initialText,
  openSheet,
  embedded,
  list = "food",
  abroad = false,
}: {
  here: Coords | null;
  initialText?: string;
  openSheet: (p: SavedPlace, isNew: boolean) => void;
  /** [찾기] 탭 안에 넣어 쓸 때 (탭 여백 없이) */
  embedded?: boolean;
  /** 저장할 목록. "spot"이면 [가볼 곳]에 저장 */
  list?: PlaceList;
  /** [가볼 곳 → 해외]: 이름 검색을 카카오 대신 Google에서 */
  abroad?: boolean;
}) {
  const spot = list === "spot";
  const noun = spot ? "장소" : "식당";
  const places = usePlaces();
  const [text, setText] = useState(initialText ?? "");
  const [result, setResult] = useState<ResolveLinkResult | null>(null);
  const [manual, setManual] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const autoRan = useRef(false);
  // 링크 분석 결과가 확실하면 바로 저장하고 알림 (취소 가능)
  const [done, setDone] = useState<{ place: SavedPlace; isNew: boolean } | null>(null);

  /** 후보를 바로 저장. 이미 저장된 곳이면 링크만 추가 */
  const saveNow = (c: PlaceCandidate, url: string | null) => {
    const saved = readPlaces().find((p) => p.kakaoId === c.kakaoId);
    if (saved) {
      const next = url && !saved.links.includes(url) ? { ...saved, links: [...saved.links, url] } : saved;
      if (next !== saved) upsertPlace(next);
      setDone({ place: next, isNew: false });
      return;
    }
    const p = newSavedPlace(c, url ?? undefined, list);
    upsertPlace(p);
    setDone({ place: p, isNew: true });
    if (!p.info) {
      void fetchPlaceInfo(p)
        .then((info) => info && upsertPlace({ ...(readPlaces().find((x) => x.id === p.id) ?? p), info }))
        .catch(() => {});
    }
  };
  // 이름으로 바로 검색 (링크 복사 없이)
  const [nameQ, setNameQ] = useState("");
  const [nameItems, setNameItems] = useState<PlaceCandidate[] | null>(null);
  const [nameView, setNameView] = useState<"list" | "map">("list");
  const [nameSel, setNameSel] = useState<string | null>(null);
  const [nameLoading, setNameLoading] = useState(false);
  const [nameError, setNameError] = useState("");

  const searchName = async () => {
    const q = nameQ.trim();
    if (!q) return;
    setNameLoading(true);
    setNameError("");
    try {
      const sp = new URLSearchParams({ q, type: "all", scope: "all" });
      if (abroad) sp.set("src", "google");
      if (here) {
        sp.set("lat", String(here.lat));
        sp.set("lng", String(here.lng));
      }
      const { items } = await api<{ items: PlaceCandidate[] }>(`/api/search?${sp}`);
      setNameItems(items);
      setNameSel(null);
    } catch (e) {
      setNameError((e as Error).message);
    } finally {
      setNameLoading(false);
    }
  };

  const pickFromName = (c: PlaceCandidate) => {
    const saved = places.find((p) => p.kakaoId === c.kakaoId);
    if (saved) return openSheet(saved, false);
    openSheet(newSavedPlace(c, undefined, list), true);
  };

  const resolve = async (value = text) => {
    if (!value.trim()) return;
    setLoading(true);
    setError("");
    try {
      const r = await api<ResolveLinkResult>("/api/resolve-link", {
        method: "POST",
        body: JSON.stringify({ text: value, lat: here?.lat, lng: here?.lng }),
      });
      setResult(r);
      setManual(r.query);
      setDone(null);
      const pick = pickConfident(r);
      if (pick) saveNow(pick, r.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // iOS 단축어에서 ?add=<공유 텍스트>로 열면 자동 실행
  useEffect(() => {
    if (initialText && !autoRan.current) {
      autoRan.current = true;
      setText(initialText);
      void resolve(initialText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText]);

  const searchByName = async () => {
    if (!manual.trim()) return;
    setLoading(true);
    setError("");
    try {
      const sp = new URLSearchParams({ q: manual.trim(), type: "all", radius: "20000" });
      if (abroad) sp.set("src", "google");
      if (here) {
        sp.set("lat", String(here.lat));
        sp.set("lng", String(here.lng));
      }
      const { items } = await api<{ items: PlaceCandidate[] }>(`/api/search?${sp}`);
      setResult((r) => ({
        url: r?.url ?? null,
        source: r?.source ?? "직접 검색",
        query: manual.trim(),
        candidates: items,
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const pasteClipboard = async () => {
    try {
      const v = await navigator.clipboard.readText();
      setText(v);
      void resolve(v);
    } catch {
      setError("클립보드를 읽지 못했습니다. 입력칸을 길게 눌러 붙여넣어 주세요.");
    }
  };

  const pick = (c: PlaceCandidate) => {
    const saved = places.find((p) => p.kakaoId === c.kakaoId);
    if (saved) return openSheet(saved, false);
    saveNow(c, result?.url ?? null);
  };

  return (
    <div className={embedded ? "find-name" : "tab"}>
      <p className="muted small">
        {spot
          ? abroad
            ? "가고 싶은 해외 장소 이름으로 찾아 저장하세요. Google에서 찾습니다. (도시를 붙이면 더 정확)"
            : "가고 싶은 곳 이름으로 찾아 저장하세요. 관광지·공원·전시·숙소 모두 됩니다. (지역을 붙이면 더 정확)"
          : "가게 이름으로 찾아 저장하세요. 평점·거리 제한 없이 찾습니다. (지역을 붙이면 더 정확)"}
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          void searchName();
        }}
      >
        <input
          type="search"
          enterKeyHint="search"
          value={nameQ}
          placeholder={spot ? (abroad ? "예) 오사카성, 에펠탑" : "예) 경복궁, 남이섬") : "예) 만선호프 을지로"}
          onChange={(e) => setNameQ(e.target.value)}
        />
        <button type="submit" className="btn primary" disabled={nameLoading || !nameQ.trim()}>
          {nameLoading ? "찾는 중…" : "검색"}
        </button>
      </form>
      {nameError && <p className="error-text">{nameError}</p>}
      {nameItems && (
        <>
          <div className="list-head">
            <span className="muted small">검색 결과 {nameItems.length}곳 — 저장할 곳을 누르세요</span>
            {nameItems.length > 0 && (
              <span className="segmented small view-toggle" role="group" aria-label="검색 결과 보기 방식">
                <button type="button" className={nameView === "list" ? "on" : ""} onClick={() => setNameView("list")}>목록</button>
                <button type="button" className={nameView === "map" ? "on" : ""} onClick={() => setNameView("map")}>지도</button>
              </span>
            )}
            <button type="button" className="btn small ghost" onClick={() => setNameItems(null)}>닫기</button>
          </div>
          {nameItems.length === 0 && <Empty>찾는 곳이 없습니다. 지역명을 함께 넣어 보세요.</Empty>}
          {nameView === "map" && nameItems.length > 0 && (
            <>
              <MapView
                here={here}
                focus="pins"
                pins={nameItems.map((c, i) => ({
                  id: c.kakaoId,
                  name: c.name,
                  lat: c.lat,
                  lng: c.lng,
                  label: String(i + 1),
                  saved: !!places.find((p) => p.kakaoId === c.kakaoId),
                }))}
                selectedId={nameSel}
                onSelect={setNameSel}
              />
              {(() => {
                const c = nameItems.find((x) => x.kakaoId === nameSel);
                return c ? (
                  <ul className="list map-card">
                    <CandidateCard c={c} saved={places.find((p) => p.kakaoId === c.kakaoId)} onSave={() => pickFromName(c)} spot={spot} />
                  </ul>
                ) : (
                  <p className="muted small" style={{ textAlign: "center" }}>핀을 누르면 정보와 저장 버튼이 나옵니다. (숫자 = 목록 순서, 초록 = 이미 저장)</p>
                );
              })()}
            </>
          )}
          <ul className="list" style={nameView === "map" ? { display: "none" } : undefined}>
            {nameItems.map((c) => (
              <CandidateCard
                key={c.kakaoId}
                c={c}
                saved={places.find((p) => p.kakaoId === c.kakaoId)}
                onSave={() => pickFromName(c)}
                spot={spot}
              />
            ))}
          </ul>
        </>
      )}

      <hr className="divider" />
      <p className="muted small">
        또는 네이버 지도·카카오맵·구글 지도에서 <b>공유 → 복사</b>한 링크(또는 공유 텍스트 전체)를 붙여넣으세요.
      </p>
      <textarea
        rows={4}
        value={text}
        placeholder={"예) [네이버 지도]\n만선호프\nhttps://naver.me/xxxx"}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row">
        <button type="button" className="btn ghost" onClick={pasteClipboard}>📋 붙여넣기</button>
        <button type="button" className="btn primary grow" disabled={loading || !text.trim()} onClick={() => resolve()}>
          {loading ? "찾는 중…" : `${noun} 찾기`}
        </button>
      </div>

      {error && <p className="error-text">{error}</p>}

      {done && (
        <div className="card saved-banner" role="status">
          <div>
            <b>✅ {done.place.name}</b>{" "}
            {done.isNew
              ? `→ [${done.place.list === "spot" ? "가볼 곳" : "맛집"}] 저장됨`
              : `— 이미 [${done.place.list === "spot" ? "가볼 곳" : "맛집"}]에 저장된 곳`}
            <div className="muted tiny">{done.place.roadAddress || done.place.address}</div>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn small primary"
              onClick={() => openSheet(readPlaces().find((p) => p.id === done.place.id) ?? done.place, false)}
            >
              열기
            </button>
            {done.isNew && (
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  removePlace(done.place.id);
                  setDone(null);
                }}
              >
                취소
              </button>
            )}
            {!done.isNew && (
              <button type="button" className="btn small ghost" onClick={() => setDone(null)}>
                다른 곳
              </button>
            )}
          </div>
        </div>
      )}

      {result && !done && (
        <>
          <div className="card resolve-info">
            <div className="small">
              <span className="badge">{result.source}</span>{" "}
              {result.query ? <>검색어 <b>{result.query}</b></> : `${noun} 이름을 찾지 못했습니다`}
            </div>
            {result.note && <p className="muted tiny">{result.note}</p>}
            <div className="row">
              <input value={manual} placeholder={`${noun} 이름 직접 입력`} onChange={(e) => setManual(e.target.value)} />
              <button type="button" className="btn small" onClick={searchByName} disabled={loading}>다시 검색</button>
            </div>
          </div>
          <div className="list-head">
            <span className="muted small">후보 {result.candidates.length}곳 — 맞는 {spot ? "곳" : "식당"}을 선택하세요</span>
          </div>
          {result.candidates.length === 0 && <Empty>일치하는 {noun}이 없습니다. 이름을 바꿔 다시 검색해 보세요.</Empty>}
          <ul className="list">
            {result.candidates.map((c) => (
              <CandidateCard
                key={c.kakaoId}
                c={c}
                saved={places.find((p) => p.kakaoId === c.kakaoId)}
                onSave={() => pick(c)}
                spot={spot}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
