import { NextRequest, NextResponse } from "next/server";
import { OTT_LIST } from "@/lib/ott";
import { img, kstToday, tmdb, type ShowSummary } from "@/lib/tv";

type TmdbDiscover = {
  results: {
    id: number;
    name: string;
    original_name: string;
    first_air_date?: string;
    poster_path?: string | null;
  }[];
};

const toSummary = (r: TmdbDiscover["results"][number]): ShowSummary => ({
  id: r.id,
  name: r.name,
  originalName: r.original_name,
  firstAirDate: r.first_air_date || null,
  poster: img(r.poster_path, "w185"),
  overview: "",
});

const MIN_KR = 6;

// 첫 화면: 오늘 방송하는 한국 프로그램 + 구독 중인 OTT별 한국 TV 인기작
export async function GET(request: NextRequest) {
  const subs = (request.nextUrl.searchParams.get("subs") ?? "")
    .split(",")
    .map(Number)
    .filter((n) => OTT_LIST.some((o) => o.id === n))
    .slice(0, 3);
  const today = kstToday();
  try {
    const [todayRes, ...ottRes] = await Promise.all([
      tmdb<TmdbDiscover>("/discover/tv", {
        language: "ko-KR",
        with_origin_country: "KR",
        "air_date.gte": today,
        "air_date.lte": today,
        sort_by: "popularity.desc",
      }),
      ...subs.map(async (id) => {
        const o = OTT_LIST.find((x) => x.id === id)!;
        const base = {
          language: "ko-KR",
          watch_region: "KR",
          with_watch_providers: [o.id, ...(o.also ?? [])].join("|"),
          sort_by: "popularity.desc",
        };
        const kr = await tmdb<TmdbDiscover>("/discover/tv", { ...base, with_origin_country: "KR" });
        // 한국 작품이 적은 서비스(예: 애플TV+)는 전체 인기작으로 대체
        if (kr.results.length >= MIN_KR) return { ...kr, korean: true };
        return { ...(await tmdb<TmdbDiscover>("/discover/tv", base)), korean: false };
      }),
    ]);
    return NextResponse.json({
      date: today,
      today: todayRes.results.map(toSummary),
      ott: subs.map((id, i) => ({
        id,
        name: OTT_LIST.find((x) => x.id === id)!.name,
        korean: ottRes[i].korean,
        shows: ottRes[i].results.map(toSummary),
      })),
    });
  } catch (e) {
    console.error("[tv/home]", e);
    return NextResponse.json({ error: "upstream", message: "목록을 불러오지 못했습니다." }, { status: 502 });
  }
}
