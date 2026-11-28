import { NextRequest, NextResponse } from "next/server";
import { img, tmdb, type ShowSummary } from "@/lib/tv";

type TmdbSearch = {
  results: {
    id: number;
    name: string;
    original_name: string;
    first_air_date?: string;
    poster_path?: string | null;
    overview?: string;
  }[];
};

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 1 || q.length > 100) {
    return NextResponse.json({ error: "bad_request", message: "프로그램명을 입력해 주세요." }, { status: 400 });
  }
  try {
    const data = await tmdb<TmdbSearch>("/search/tv", { query: q, language: "ko-KR", page: "1" });
    const results: ShowSummary[] = data.results.slice(0, 12).map((r) => ({
      id: r.id,
      name: r.name,
      originalName: r.original_name,
      firstAirDate: r.first_air_date || null,
      poster: img(r.poster_path, "w185"),
      overview: r.overview ?? "",
    }));
    return NextResponse.json({ results });
  } catch (e) {
    console.error("[tv/search]", e);
    return NextResponse.json({ error: "upstream", message: "검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
