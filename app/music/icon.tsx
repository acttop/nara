import { ImageResponse } from "next/og";
import { IconArt } from "./icon-art";

// 브라우저 탭 아이콘
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(<IconArt size={64} rounded />, size);
}
