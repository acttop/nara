// 기기·브라우저 구분 (TV로 보기 안내용)
export type Platform = "ios" | "android-chrome" | "desktop-chrome" | "other";

export function detectPlatform(ua: string, touchPoints: number): Platform {
  // iPadOS는 데스크톱 Safari처럼 "Macintosh"로 자신을 알리므로 터치 지원으로 구분
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  if (ios) return "ios";
  const chromium = /Chrome\/|Edg\//.test(ua) && !/OPR\/|SamsungBrowser/.test(ua);
  if (/Android/.test(ua)) return chromium ? "android-chrome" : "other";
  return chromium ? "desktop-chrome" : "other";
}
