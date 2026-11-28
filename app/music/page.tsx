import type { Metadata } from "next";
import MusicScreen from "./music-screen";

export const metadata: Metadata = {
  title: "음악 찾기 · Apple Music 검색 도우미",
  description: "Apple Music 카탈로그에서 곡·앨범·아티스트를 검색하고 나만의 플레이리스트로 정리",
};

export default function MusicPage() {
  return <MusicScreen />;
}
