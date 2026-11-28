import type { Metadata } from "next";
import MusicScreen from "./music-screen";

export const metadata: Metadata = {
  title: "음악 찾기 · Apple Music 검색 도우미",
  description: "Apple Music 카탈로그에서 곡·앨범·아티스트를 검색하고 나만의 플레이리스트로 정리",
  // 홈 화면에 추가했을 때 아이콘 아래 표시되는 이름 (전체 화면 모드는 새로고침이 어려워 사용하지 않음)
  appleWebApp: { title: "음악 찾기" },
};

export default function MusicPage() {
  return <MusicScreen />;
}
