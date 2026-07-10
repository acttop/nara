import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "나라장터 발주계획 검색",
  description:
    "조달청 나라장터 발주계획현황서비스(data.go.kr 15129462) 기반 발주계획 검색",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
