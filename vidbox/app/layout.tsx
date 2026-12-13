import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VidBox",
  description: "광고·외부 링크를 막고 다시 볼 영상을 즐겨찾기로 모아 두는 동영상 브라우저",
  applicationName: "VidBox",
  appleWebApp: { capable: true, title: "VidBox", statusBarStyle: "black" },
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  formatDetection: { telephone: false },
  referrer: "strict-origin-when-cross-origin",
};

// viewport-fit=cover는 iOS 홈 화면 앱에서 상단이 흐려지는 문제가 있어(MyTube 경험) 넣지 않음
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#111214",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        {/* 빌드가 -webkit- 접두사를 지우므로 직접 넣음: 아이폰 회전 시 글자 자동 확대 방지 */}
        <style>{`html{-webkit-text-size-adjust:100%;text-size-adjust:100%}`}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
