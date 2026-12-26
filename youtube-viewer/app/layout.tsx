import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MyTube — 즐겨찾기 채널 뷰어",
  description: "즐겨찾는 YouTube 채널을 모아보고 광고 최소화 플레이어로 시청",
  appleWebApp: { capable: true, title: "MyTube", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0f0f0f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        {/* iOS Safari 글자 자동 확대 차단. globals.css에 쓰면 빌드 도구가 -webkit- 접두사를 지워 아이폰에 적용되지 않음 → 여기서 직접 넣음 */}
        <style
          dangerouslySetInnerHTML={{
            __html: "html,body,.pv,.pv *{-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
