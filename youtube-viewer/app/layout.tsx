import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MyTube — 즐겨찾기 채널 뷰어",
  description: "즐겨찾는 YouTube 채널을 모아보고 광고 최소화 플레이어로 시청",
  appleWebApp: { capable: true, title: "MyTube", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f0f0f", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
