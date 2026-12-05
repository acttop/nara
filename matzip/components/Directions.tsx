"use client";
import { isInKorea, type Coords } from "@/lib/geo";
import { directionsUrl, kakaoAppRouteUrl } from "@/lib/menuLinks";

/** 지도에서 고른 식당 아래에 붙는 길찾기 버튼 줄 */
export function Directions({ place, here }: { place: { name: string; lat: number; lng: number }; here: Coords | null }) {
  const abroad = !isInKorea(place);
  return (
    <div className="directions">
      <a className="btn primary" href={directionsUrl(place, abroad)} target="_blank" rel="noreferrer">
        🧭 {abroad ? "Google 지도 길찾기" : "카카오맵 길찾기"}
      </a>
      {!abroad && (
        <span className="dir-modes" aria-label="카카오맵 앱으로 바로 길찾기">
          {(
            [
              ["PUBLICTRANSIT", "🚇 대중교통"],
              ["CAR", "🚗 자동차"],
              ["FOOT", "🚶 도보"],
            ] as const
          ).map(([by, label]) => (
            <a key={by} className="chip" href={kakaoAppRouteUrl(place, here, by)}>
              {label}
            </a>
          ))}
        </span>
      )}
    </div>
  );
}
