import { NextRequest, NextResponse } from "next/server";
import { img, norm, tmdb, type Credit, type PersonResult, type ShowSummary } from "@/lib/tv";

type TmdbShow = {
  id: number;
  name: string;
  original_name: string;
  first_air_date?: string;
  poster_path?: string | null;
  overview?: string;
  popularity?: number;
};
type TmdbSearch<T> = { results: T[] };
type TmdbPerson = {
  id: number;
  name: string;
  original_name?: string;
  profile_path?: string | null;
  known_for_department?: string;
  popularity?: number;
};
type TmdbCredits = {
  cast: (TmdbShow & { character?: string; episode_count?: number })[];
};

const GUEST_MAX_EPISODES = 3; // 3회 이하 출연은 게스트로 분류
const MAX_CREDITS = 30;

function toSummary(r: TmdbShow): ShowSummary {
  return {
    id: r.id,
    name: r.name,
    originalName: r.original_name,
    firstAirDate: r.first_air_date || null,
    poster: img(r.poster_path, "w185"),
    overview: r.overview ?? "",
  };
}

// 출연자명과 일치하는 인물을 찾아 TV 출연작을 반환 (고정 출연 최신순 → 게스트 인기순)
async function findPerson(q: string, hasShows: boolean): Promise<PersonResult | null> {
  const data = await tmdb<TmdbSearch<TmdbPerson>>("/search/person", { query: q, language: "ko-KR", page: "1" });
  const exact = data.results.find((p) => norm(p.name) === norm(q) || norm(p.original_name ?? "") === norm(q));
  // 프로그램 검색 결과가 있으면 이름이 정확히 일치할 때만, 없으면 첫 번째 인물을 사용
  const person = exact ?? (hasShows ? undefined : data.results[0]);
  if (!person) return null;

  const credits = await tmdb<TmdbCredits>(`/person/${person.id}/tv_credits`, { language: "ko-KR" });
  const byId = new Map<number, Credit>();
  for (const c of credits.cast) {
    const episodes = c.episode_count ?? 0;
    const prev = byId.get(c.id);
    if (prev && prev.episodes >= episodes) continue;
    byId.set(c.id, {
      ...toSummary(c),
      role: c.character?.trim() || "",
      episodes,
      guest: episodes > 0 && episodes <= GUEST_MAX_EPISODES,
    });
  }
  const pop = new Map(credits.cast.map((c) => [c.id, c.popularity ?? 0]));
  const list = [...byId.values()].sort((a, b) => {
    if (a.guest !== b.guest) return a.guest ? 1 : -1;
    if (!a.guest) return (b.firstAirDate ?? "").localeCompare(a.firstAirDate ?? "");
    return (pop.get(b.id) ?? 0) - (pop.get(a.id) ?? 0);
  });

  return {
    id: person.id,
    name: person.name,
    profile: img(person.profile_path, "w185"),
    department: person.known_for_department ?? null,
    credits: list.slice(0, MAX_CREDITS),
  };
}

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 1 || q.length > 100) {
    return NextResponse.json({ error: "bad_request", message: "프로그램명이나 출연자를 입력해 주세요." }, { status: 400 });
  }
  try {
    const shows = await tmdb<TmdbSearch<TmdbShow>>("/search/tv", { query: q, language: "ko-KR", page: "1" });
    const results = shows.results.slice(0, 12).map(toSummary);
    let person: PersonResult | null = null;
    try {
      person = await findPerson(q, results.length > 0);
    } catch (e) {
      console.error("[tv/search person]", e); // 인물 검색 실패는 프로그램 결과만 반환
    }
    return NextResponse.json({ results, person });
  } catch (e) {
    console.error("[tv/search]", e);
    return NextResponse.json({ error: "upstream", message: "검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
