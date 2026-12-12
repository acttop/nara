"use client";
import { useEffect, useState } from "react";
import { useLocation } from "@/lib/client";
import { allPhotoIds, gcPhotos } from "@/lib/photos";
import { onLocalChange, patchPlace, readPlaces, usePlaces } from "@/lib/store";
import { remaining } from "@/lib/quota";
import { scheduleSync, syncNow, useSyncStatus } from "@/lib/sync";
import type { SavedPlace } from "@/lib/types";
import { AddLinkTab } from "./AddLinkTab";
import { MyListTab } from "./MyListTab";
import { NearbyTab } from "./NearbyTab";
import { PlaceSheet, fetchPlaceInfo } from "./PlaceSheet";
import { SettingsTab } from "./SettingsTab";
import { VisitsTab } from "./VisitsTab";

type Tab = "mine" | "visits" | "nearby" | "link" | "settings";
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "mine", label: "내 맛집", icon: "⭐" },
  { key: "visits", label: "방문기록", icon: "📒" },
  { key: "nearby", label: "주변", icon: "📍" },
  { key: "link", label: "추가", icon: "➕" },
  { key: "settings", label: "설정", icon: "⚙️" },
];

const TITLES: Record<Tab, string> = {
  mine: "나의 맛집",
  visits: "방문 기록",
  nearby: "내 주변 맛집",
  link: "맛집 추가",
  settings: "설정",
};

export function App() {
  const loc = useLocation();
  const [tab, setTab] = useState<Tab>("mine");
  const [sheet, setSheet] = useState<{ place: SavedPlace; isNew: boolean } | null>(null);
  const [shared, setShared] = useState<string>();

  // ?add=<링크 또는 공유 텍스트> 로 열리면 링크 탭에서 바로 분석 (iOS 단축어 연동)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const add = sp.get("add") ?? sp.get("url") ?? sp.get("text");
    if (add) {
      setShared(add);
      setTab("link");
      window.history.replaceState(null, "", window.location.pathname);
    } else if (sp.get("tab") === "nearby") {
      setTab("nearby");
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  // 앱 시작 시 저장하지 않고 닫은 방문 사진(어디에도 연결 안 된 사진) 정리 → 클라우드 동기화
  useEffect(() => {
    void gcPhotos(new Set(allPhotoIds(readPlaces())))
      .catch(() => {})
      .finally(() => void syncNow());
    const off = onLocalChange(() => scheduleSync());
    const onVisible = () => document.visibilityState === "visible" && void syncNow();
    const onOnline = () => void syncNow();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);
  const sync = useSyncStatus();

  // 단축어로 저장된 곳(needsInfo)은 앱을 열었을 때 Google 영업시간·평점을 한 번 받아 채움
  const places = usePlaces();
  const [infoTried] = useState(() => new Set<string>());
  useEffect(() => {
    for (const p of places) {
      if (!p.needsInfo || infoTried.has(p.id)) continue;
      if (remaining() <= 0) break;
      infoTried.add(p.id);
      void fetchPlaceInfo(p)
        .then((info) => patchPlace(p.id, { info, needsInfo: undefined }))
        .catch(() => {});
    }
  }, [places, infoTried]);

  const openSheet = (place: SavedPlace, isNew: boolean) => setSheet({ place, isNew });

  return (
    <div className="app">
      <header className="app-header">
        <h1>{TITLES[tab]}</h1>
        <button
          type="button"
          className={`sync-badge ${sync.state}`}
          onClick={() => (sync.state === "error" ? setTab("settings") : void syncNow())}
          aria-label="클라우드 백업 상태"
        >
          {sync.state === "syncing"
            ? "☁️ 백업 중…"
            : sync.state === "error"
              ? "⚠️ 백업 오류"
              : sync.state === "offline"
                ? "☁️ 오프라인"
                : sync.state === "off"
                  ? "☁️ 꺼짐"
                  : "☁️ 백업됨"}
        </button>
      </header>
      <main>
        {tab === "mine" && <MyListTab here={loc.coords} openSheet={openSheet} />}
        {tab === "visits" && <VisitsTab openSheet={openSheet} />}
        {tab === "nearby" && <NearbyTab loc={loc} openSheet={openSheet} />}
        {tab === "link" && <AddLinkTab here={loc.coords} initialText={shared} openSheet={openSheet} />}
        {tab === "settings" && <SettingsTab />}
      </main>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={tab === t.key ? "on" : ""} onClick={() => setTab(t.key)}>
            <span className="icon">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      {sheet && (
        <PlaceSheet
          key={sheet.place.id}
          place={sheet.place}
          isNew={sheet.isNew}
          here={loc.coords}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
