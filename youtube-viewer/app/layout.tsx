import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MyTube — 즐겨찾기 채널 뷰어",
  description: "즐겨찾는 YouTube 채널을 모아보고 광고 최소화 플레이어로 시청",
  // black-translucent + viewport-fit=cover 조합은 iOS 홈 화면 앱에서 레이아웃 높이가
  // 상단 safe-area만큼 짧아져 하단 고정 탭바가 화면 바닥보다 위에 떠 버림 (2026-12-27 실측 62px)
  appleWebApp: { capable: true, title: "MyTube", statusBarStyle: "black" },
  robots: { index: false, follow: false },
};

// viewportFit: "cover"를 넣으면 위와 같은 이유로 하단 탭이 위로 뜸 → 넣지 않음.
// 홈 인디케이터 여백은 globals.css의 display-mode: standalone 규칙으로 확보
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f0f0f" };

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
