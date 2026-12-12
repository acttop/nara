"use client";
import { useEffect, useRef } from "react";
import type { Map as LMap, LayerGroup } from "leaflet";
import type { Coords } from "@/lib/geo";

export type MapPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** 핀에 적을 글자. 예) "4.4" (Google 평점) 또는 "3" (순번) */
  label: string;
  saved?: boolean;
};

/** 바탕지도 스타일 (OpenFreeMap, 무료·키 불필요). 예) https://tiles.openfreemap.org/styles/bright (liberty·positron도 가능) */
const STYLE_URL = "https://tiles.openfreemap.org/styles/bright";
/** 남겨 둘 시설 표시: 지하철·기차역만 (병원·약국·상점 등은 숨김) */
const KEEP_POI = /transit|station|rail|subway/i;

/**
 * 바탕지도 추가: 벡터 지도에서 시설 아이콘(병원 등)을 숨기고 이름은 한국어 우선으로 표시.
 * 6초 안에 못 불러오면 OpenStreetMap 기본 지도로 대체.
 */
function addBaseMap(mod: typeof import("leaflet"), m: LMap) {
  const fallback = () =>
    mod
      .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" })
      .addTo(m);
  let done = false;
  const timer = setTimeout(() => {
    if (!done) {
      done = true;
      fallback();
    }
  }, 6000);
  void Promise.all([import("maplibre-gl"), import("@maplibre/maplibre-gl-leaflet")])
    .then(([maplibre, plugin]) => {
      if (done) return;
      // 번들러가 지도 작업용 워커 파일을 못 찾는 문제: 빌드 때 public/으로 복사한 파일을 직접 지정
      (maplibre.setWorkerUrl ?? (maplibre as unknown as { default: typeof maplibre }).default?.setWorkerUrl)?.(
        `${location.origin}/maplibre-gl-worker.mjs`,
      );
      const gl = plugin.maplibreGL({
        style: STYLE_URL,
        attribution: '© <a href="https://openfreemap.org">OpenFreeMap</a> © OpenStreetMap',
      } as never);
      gl.addTo(m);
      const ml = gl.getMaplibreMap();
      // 스타일(지도 설계도)을 받으면 성공으로 보고 시설 표시를 정리. 개별 지도 조각 오류는 무시
      let styled = false;
      const onStyle = () => {
        if (styled) return;
        styled = true;
        done = true;
        clearTimeout(timer);
        for (const layer of ml.getStyle().layers ?? []) {
          const src = (layer as { "source-layer"?: string })["source-layer"];
          // 시설(POI) 아이콘·이름 숨김 (역 제외)
          if (src === "poi" && !KEEP_POI.test(layer.id)) ml.setLayoutProperty(layer.id, "visibility", "none");
          // 도로 번호·이름 표지판(예: "검배로" 네모 상자) 숨김: 도로 위 글자로 이미 보임
          if (/shield/i.test(layer.id)) ml.setLayoutProperty(layer.id, "visibility", "none");
          // 지명·도로명·정류장 이름은 한국어만. 예) "Namyang Market / 남양시장" 대신 "남양시장"
          if (layer.type === "symbol" && ml.getLayoutProperty(layer.id, "text-field") != null) {
            ml.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", "name:ko"], ["get", "name"]]);
          }
        }
      };
      ml.on("style.load", onStyle);
      ml.on("error", (e) => {
        if (!styled) console.warn("[map] 스타일 오류:", e?.error?.message ?? e);
        if (!done && !styled) {
          done = true;
          clearTimeout(timer);
          m.removeLayer(gl);
          fallback();
        }
      });
    })
    .catch((e) => {
      console.warn("[map] 바탕지도 실패, OSM으로 대체:", e);
      if (!done) {
        done = true;
        clearTimeout(timer);
        fallback();
      }
    });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 검색 결과 지도 (Leaflet + OpenFreeMap 벡터 바탕지도, API 키 불필요)
 * - 내 위치: 파란 점, 검색 반경: 원
 * - 식당: 평점(또는 순번) 핀, 저장한 곳은 초록 핀, 선택한 곳은 크게
 */
export function MapView({
  here,
  radius,
  pins,
  selectedId,
  onSelect,
  focus = "here",
  compact = false,
}: {
  here: Coords | null;
  radius?: number;
  /** 처음 화면 맞춤 기준. here: 내 위치 가운데 / pins: 모든 핀이 보이게 (지역 검색) */
  focus?: "here" | "pins";
  pins: MapPin[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
  /** 작은 지도 (맛집 상세 화면용): 높이 낮게, 확대 버튼·내 위치 버튼 생략 */
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const fitKey = useRef("");
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  // 버튼은 지도 만들 때 한 번 붙이므로, 항상 최신 위치·핀으로 맞추도록 참조로 호출
  const fitRef = useRef(() => {});
  fitRef.current = () => fitView("here");

  // 지도 생성 (브라우저에서만 Leaflet 로드)
  useEffect(() => {
    let alive = true;
    void import("leaflet").then((mod) => {
      if (!alive || !box.current || map.current) return;
      L.current = mod;
      const m = mod.map(box.current, { zoomControl: false, attributionControl: true });
      addBaseMap(mod, m);
      if (!compact) mod.control.zoom({ position: "bottomright" }).addTo(m);
      // 내 위치로 돌아가기 버튼
      const Locate = mod.Control.extend({
        onAdd() {
          const b = mod.DomUtil.create("button", "leaflet-bar map-locate");
          b.type = "button";
          b.title = "내 위치로";
          b.setAttribute("aria-label", "내 위치로");
          b.textContent = "◎";
          mod.DomEvent.disableClickPropagation(b);
          b.onclick = () => fitRef.current();
          return b;
        },
      });
      if (!compact) new Locate({ position: "bottomright" }).addTo(m);
      layer.current = mod.layerGroup().addTo(m);
      map.current = m;
      m.setView(here ? [here.lat, here.lng] : [37.5665, 126.978], 15);
      draw();
    });
    return () => {
      alive = false;
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => draw());

  function draw() {
    const mod = L.current;
    const m = map.current;
    const g = layer.current;
    if (!mod || !m || !g) return;
    g.clearLayers();
    if (here) {
      if (radius) mod.circle([here.lat, here.lng], { radius, color: "#ff6b35", weight: 1, fillOpacity: 0.04 }).addTo(g);
      mod.circleMarker([here.lat, here.lng], { radius: 7, color: "#fff", weight: 2, fillColor: "#0a84ff", fillOpacity: 1 })
        .bindTooltip("내 위치")
        .addTo(g);
    }
    for (const p of pins) {
      const sel = p.id === selectedId;
      const icon = mod.divIcon({
        className: "",
        html: `<div class="pin${p.saved ? " saved" : ""}${sel ? " sel" : ""}"><em>${esc(p.name)}</em><span>${esc(p.label)}</span></div>`,
        iconSize: [0, 0],
      });
      mod.marker([p.lat, p.lng], { icon, zIndexOffset: sel ? 1000 : 0, title: p.name })
        .on("click", () => onSelectRef.current(p.id))
        .addTo(g);
    }
    // 결과가 바뀔 때만 화면 맞춤 (선택만 바뀌면 그대로)
    const key = pins.map((p) => p.id).join(",") + (here ? `@${here.lat},${here.lng}` : "") + `r${radius ?? ""}${focus}`;
    if (key !== fitKey.current) {
      fitKey.current = key;
      fitView(focus);
    }
  }

  /**
   * 화면 맞춤. 내 위치를 알면 항상 내 위치를 가운데에 둔다.
   * - 검색 반경이 있으면 반경 원이 꼭 맞게 (예: 500m → 지름 1km 범위)
   * - 반경이 없으면(내 맛집) 가까운 맛집 5곳이 보이는 만큼, 최소 600m·최대 4km 범위
   * - 내 위치를 모르거나 지역 검색(mode pins)이면 모든 핀이 보이게 (◎ 버튼은 항상 내 위치로)
   */
  function fitView(mode: "here" | "pins") {
    const mod = L.current;
    const m = map.current;
    if (!mod || !m) return;
    if (here && (mode === "here" || pins.length === 0)) {
      const c = mod.latLng(here.lat, here.lng);
      let span: number;
      if (radius) span = radius * 2;
      else {
        const near = pins
          .map((p) => c.distanceTo([p.lat, p.lng]))
          .sort((a, b) => a - b)
          .slice(0, 5)
          .filter((d) => d <= 2000);
        span = Math.max(600, (near.at(-1) ?? 300) * 2);
      }
      m.fitBounds(c.toBounds(span), { padding: [24, 24], maxZoom: 17 });
      return;
    }
    const pts: [number, number][] = pins.map((p) => [p.lat, p.lng]);
    if (pts.length > 1) m.fitBounds(mod.latLngBounds(pts), { padding: [36, 36], maxZoom: 17 });
    else if (pts.length === 1) m.setView(pts[0], 16);
  }

  // 선택한 곳이 화면 밖이면 이동
  useEffect(() => {
    const p = pins.find((x) => x.id === selectedId);
    const m = map.current;
    if (p && m && !m.getBounds().contains([p.lat, p.lng])) m.panTo([p.lat, p.lng]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return <div ref={box} className={`map-box${compact ? " compact" : ""}`} role="region" aria-label={compact ? "위치 지도" : "검색 결과 지도"} />;
}
