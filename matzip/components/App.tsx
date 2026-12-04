"use client";
import { useEffect, useState } from "react";
import { useLocation } from "@/lib/client";
import { allPhotoIds, gcPhotos } from "@/lib/photos";
import { readPlaces } from "@/lib/store";
import type { SavedPlace } from "@/lib/types";
import { AddLinkTab } from "./AddLinkTab";
import { MyListTab } from "./MyListTab";
import { NearbyTab } from "./NearbyTab";
import { PlaceSheet } from "./PlaceSheet";
import { SettingsTab } from "./SettingsTab";

type Tab = "mine" | "nearby" | "link" | "settings";
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "mine", label: "내 맛집", icon: "⭐" },
  { key: "nearby", label: "주변", icon: "📍" },
  { key: "link", label: "링크", icon: "🔗" },
  { key: "settings", label: "설정", icon: "⚙️" },
];

const TITLES: Record<Tab, string> = {
  mine: "나의 맛집",
  nearby: "내 주변 맛집",
  link: "링크로 추가",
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

  // 앱 시작 시 저장하지 않고 닫은 방문 사진(어디에도 연결 안 된 사진) 정리
  useEffect(() => {
    void gcPhotos(new Set(allPhotoIds(readPlaces()))).catch(() => {});
  }, []);

  const openSheet = (place: SavedPlace, isNew: boolean) => setSheet({ place, isNew });

  return (
    <div className="app">
      <header className="app-header">
        <h1>{TITLES[tab]}</h1>
      </header>
      <main>
        {tab === "mine" && <MyListTab here={loc.coords} openSheet={openSheet} />}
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
