import { NextRequest, NextResponse } from "next/server";
import { img, tmdb, type Episode } from "@/lib/tv";

type TmdbSeason = {
  episodes: {
    episode_number: number;
    name: string;
    air_date: string | null;
    runtime: number | null;
    overview?: string;
    still_path?: string | null;
  }[];
};

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; season: string }> }) {
  const { id, season } = await params;
  if (!/^\d{1,9}$/.test(id) || !/^\d{1,3}$/.test(season)) {
    return NextResponse.json({ error: "bad_request", message: "잘못된 요청입니다." }, { status: 400 });
  }
  try {
    const d = await tmdb<TmdbSeason>(`/tv/${id}/season/${season}`, { language: "ko-KR" });
    const episodes: Episode[] = d.episodes
      .map((e) => ({
        number: e.episode_number,
        name: e.name,
        airDate: e.air_date,
        runtime: e.runtime,
        overview: e.overview ?? "",
        still: img(e.still_path, "w300"),
      }))
      .reverse(); // 최신 회차 먼저
    return NextResponse.json({ episodes });
  } catch (e) {
    console.error("[tv/season]", e);
    return NextResponse.json({ error: "upstream", message: "회차 정보를 불러오지 못했습니다." }, { status: 502 });
  }
}
