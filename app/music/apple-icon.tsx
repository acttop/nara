import { ImageResponse } from "next/og";
import { IconArt } from "./icon-art";

// iPhone "홈 화면에 추가" 아이콘 (iOS가 모서리를 자동으로 둥글게 처리하므로 사각형으로 그린다)
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<IconArt size={180} rounded={false} />, size);
}
