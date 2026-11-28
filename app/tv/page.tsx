import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import TvScreen from "./tv-screen";

export const metadata: Metadata = {
  title: "TV 다시보기 찾기",
  description: "프로그램명을 입력하면 한국에서 합법적으로 시청 가능한 OTT·방송사 다시보기를 찾아줍니다.",
  manifest: "/tv.webmanifest",
  icons: { icon: "/tv-icon-192.png", apple: "/tv-apple-icon.png" },
  appleWebApp: { capable: true, title: "다시보기", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#1a5dc8",
};

export default function Page() {
  return (
    <Suspense>
      <TvScreen />
    </Suspense>
  );
}
