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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 검색 결과 지도 (Leaflet + CARTO/OpenStreetMap 바탕지도, API 키 불필요)
 * - 내 위치: 파란 점, 검색 반경: 원
 * - 식당: 평점(또는 순번) 핀, 저장한 곳은 초록 핀, 선택한 곳은 크게
 */
export function MapView({
  here,
  radius,
  pins,
  selectedId,
  onSelect,
}: {
  here: Coords | null;
  radius?: number;
  pins: MapPin[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const fitKey = useRef("");
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // 지도 생성 (브라우저에서만 Leaflet 로드)
  useEffect(() => {
    let alive = true;
    void import("leaflet").then((mod) => {
      if (!alive || !box.current || map.current) return;
      L.current = mod;
      const m = mod.map(box.current, { zoomControl: false, attributionControl: true });
      // CARTO 바탕지도: 도로·지명만 있고 병원·상점 등 시설 아이콘이 없는 깔끔한 지도 (다크 모드는 어두운 지도)
      // 주소 예) 밝은 지도 …/rastertiles/voyager/15/27940/12692.png, 어두운 지도 …/dark_all/15/27940/12692.png
      const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
      const carto = mod.tileLayer(
        `https://{s}.basemaps.cartocdn.com/${dark ? "dark_all" : "rastertiles/voyager"}/{z}/{x}/{y}{r}.png`,
        { maxZoom: 20, subdomains: "abcd", attribution: "© OpenStreetMap © CARTO" },
      );
      // 바탕지도를 못 불러오면 OpenStreetMap 기본 지도로 자동 전환
      let errors = 0;
      let loaded = 0;
      carto.on("tileload", () => loaded++);
      carto.on("tileerror", () => {
        if (++errors >= 3 && loaded === 0 && m.hasLayer(carto)) {
          m.removeLayer(carto);
          mod.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: "© OpenStreetMap",
          }).addTo(m);
        }
      });
      carto.addTo(m);
      mod.control.zoom({ position: "bottomright" }).addTo(m);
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
        html: `<div class="pin${p.saved ? " saved" : ""}${sel ? " sel" : ""}"><span>${esc(p.label)}</span>${
          sel ? `<em>${esc(p.name)}</em>` : ""
        }</div>`,
        iconSize: [0, 0],
      });
      mod.marker([p.lat, p.lng], { icon, zIndexOffset: sel ? 1000 : 0, title: p.name })
        .on("click", () => onSelectRef.current(p.id))
        .addTo(g);
    }
    // 결과가 바뀔 때만 화면 맞춤 (선택만 바뀌면 그대로)
    const key = pins.map((p) => p.id).join(",") + (here ? `@${here.lat},${here.lng}` : "");
    if (key !== fitKey.current) {
      fitKey.current = key;
      const pts: [number, number][] = pins.map((p) => [p.lat, p.lng]);
      if (here) pts.push([here.lat, here.lng]);
      if (pts.length > 1) m.fitBounds(mod.latLngBounds(pts), { padding: [36, 36], maxZoom: 17 });
      else if (pts.length === 1) m.setView(pts[0], 16);
    }
  }

  // 선택한 곳이 화면 밖이면 이동
  useEffect(() => {
    const p = pins.find((x) => x.id === selectedId);
    const m = map.current;
    if (p && m && !m.getBounds().contains([p.lat, p.lng])) m.panTo([p.lat, p.lng]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return <div ref={box} className="map-box" role="region" aria-label="검색 결과 지도" />;
}
