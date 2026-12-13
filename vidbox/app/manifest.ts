import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VidBox 동영상 브라우저",
    short_name: "VidBox",
    description: "광고·외부 링크를 막고 다시 볼 영상을 즐겨찾기로 모아 두는 동영상 브라우저",
    start_url: "/",
    display: "standalone",
    background_color: "#111214",
    theme_color: "#111214",
    lang: "ko",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
