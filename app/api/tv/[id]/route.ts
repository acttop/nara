import { NextRequest, NextResponse } from "next/server";
import {
  img,
  streamingIdsFromWikidata,
  providerUrl,
  tmdb,
  type CastMember,
  type Provider,
  type Season,
  type ShowDetail,
  type Video,
} from "@/lib/tv";

type TmdbProvider = { provider_id: number; provider_name: string; logo_path: string | null; display_priority: number };
type TmdbShowLite = {
  id: number;
  origin_country?: string[];
  name: string;
  original_name: string;
  first_air_date?: string;
  poster_path?: string | null;
  overview?: string;
};
type TmdbDetail = TmdbShowLite & {
  homepage?: string;
  status: string;
  networks: { name: string }[];
  genres: { name: string }[];
  vote_average?: number;
  vote_count?: number;
  number_of_episodes?: number;
  created_by?: { name: string }[];
  seasons?: { season_number: number; name: string; episode_count: number; air_date: string | null }[];
  last_episode_to_air?: { season_number: number; episode_number: number; air_date: string; name: string } | null;
  next_episode_to_air?: { episode_number: number; air_date: string } | null;
  aggregate_credits?: {
    cast: {
      id: number;
      name: string;
      profile_path: string | null;
      total_episode_count?: number;
      order?: number;
      roles?: { character?: string }[];
    }[];
  };
  "watch/providers"?: { results?: { KR?: Partial<Record<Provider["type"], TmdbProvider[]>> & { link?: string } } };
  external_ids?: { wikidata_id?: string | null };
  videos?: { results: { key: string; name: string; type: string; site: string; iso_639_1?: string; official?: boolean }[] };
  content_ratings?: { results: { iso_3166_1: string; rating: string }[] };
  recommendations?: { results: TmdbShowLite[] };
};

// TMDB가 한국어 번역을 주지 않는 TV 장르명 보정
const GENRE_KO: Record<string, string> = {
  Reality: "리얼리티",
  Talk: "토크",
  News: "뉴스",
  Kids: "키즈",
  Soap: "일일극",
  "Sci-Fi & Fantasy": "SF·판타지",
  "Action & Adventure": "액션·모험",
  "War & Politics": "전쟁·정치",
};

const TYPES: Exclude<Provider["type"], "est">[] = ["flatrate", "free", "ads", "rent", "buy"];

// TMDB에 국내 시청처가 없을 때 방송사 기준으로 추정하는 OTT
// 지상파 3사·EBS → 웨이브, CJ ENM·JTBC 계열 → 티빙
const NETWORK_OTT: { re: RegExp; id: number; name: string }[] = [
  { re: /^(KBS|KBS1|KBS2|KBS 1TV|KBS 2TV|MBC|SBS|EBS)$/i, id: 356, name: "웨이브" },
  { re: /^(tvN|OCN|Mnet|JTBC|TVING|O'live|tvN STORY|XtvN)$/i, id: 1883, name: "티빙" },
];
const NETFLIX_IDS = new Set([8, 1796]);
const APPLE_IDS = new Set([350, 2]);
const VIDEO_TYPE_RANK: Record<string, number> = { Trailer: 0, Teaser: 1, Clip: 2, Featurette: 3 };

function pickTrailer(videos: NonNullable<TmdbDetail["videos"]>["results"]): Video | null {
  const yt = videos.filter((v) => v.site === "YouTube");
  if (yt.length === 0) return null;
  yt.sort(
    (a, b) =>
      (a.iso_639_1 === "ko" ? 0 : 1) - (b.iso_639_1 === "ko" ? 0 : 1) ||
      (VIDEO_TYPE_RANK[a.type] ?? 9) - (VIDEO_TYPE_RANK[b.type] ?? 9),
  );
  const v = yt[0];
  return { key: v.key, name: v.name, type: v.type };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) {
    return NextResponse.json({ error: "bad_request", message: "잘못된 프로그램 ID입니다." }, { status: 400 });
  }
  try {
    const d = await tmdb<TmdbDetail>(`/tv/${id}`, {
      language: "ko-KR",
      append_to_response: "watch/providers,aggregate_credits,external_ids,videos,content_ratings,recommendations",
      include_video_language: "ko,en,null",
    });
    const kr = d["watch/providers"]?.results?.KR;
    const link = kr?.link ?? null;
    const has = (set: Set<number>) => TYPES.some((t) => (kr?.[t] ?? []).some((p) => set.has(p.provider_id)));
    const onNetflix = has(NETFLIX_IDS);
    const onApple = has(APPLE_IDS);
    const ids = onNetflix || onApple ? await streamingIdsFromWikidata(d.external_ids?.wikidata_id) : null;
    const netflixUrl = onNetflix && ids?.netflix ? `https://www.netflix.com/title/${ids.netflix}` : null;
    // TMDB에 등록된 애플 공식 주소 형식과 동일 (지역은 애플이 자동 판별)
    const appleUrl = onApple && ids?.apple ? `https://tv.apple.com/show/${ids.apple}` : null;
    const direct: number[] = [];

    const seen = new Set<number>();
    const providers: Provider[] = [];
    for (const type of TYPES) {
      for (const p of (kr?.[type] ?? []).sort((a, b) => a.display_priority - b.display_priority)) {
        if (seen.has(p.provider_id)) continue; // 구독형 우선, 중복 제거
        if (p.provider_id === 1796 && seen.has(8)) continue; // 넷플릭스 광고형은 넷플릭스와 같은 링크
        seen.add(p.provider_id);
        providers.push({
          id: p.provider_id,
          name: p.provider_name,
          logo: img(p.logo_path, "w92"),
          type,
          url:
            NETFLIX_IDS.has(p.provider_id) && netflixUrl
              ? netflixUrl
              : APPLE_IDS.has(p.provider_id) && appleUrl
                ? appleUrl
                : providerUrl(p.provider_id, d.name, link),
        });
        if ((NETFLIX_IDS.has(p.provider_id) && netflixUrl) || (APPLE_IDS.has(p.provider_id) && appleUrl)) direct.push(p.provider_id);
      }
    }

    // TMDB 시청처가 없으면 방송사 기준 추정 링크 제공
    if (providers.length === 0) {
      for (const n of d.networks) {
        const m = NETWORK_OTT.find((x) => x.re.test(n.name.trim()));
        if (m && !providers.some((p) => p.id === m.id)) {
          providers.push({ id: m.id, name: m.name, logo: null, type: "est", url: providerUrl(m.id, d.name, link) });
        }
      }
    }

    const MAX_CAST = 12;
    const cast: CastMember[] = (d.aggregate_credits?.cast ?? [])
      .slice()
      .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
      .slice(0, MAX_CAST)
      .map((c) => ({
        id: c.id,
        name: c.name,
        profile: img(c.profile_path, "w185"),
        episodes: c.total_episode_count ?? 0,
        former: (c.roles ?? []).some((r) => /former/i.test(r.character ?? "")),
      }));

    const seasons: Season[] = (d.seasons ?? [])
      .filter((x) => x.episode_count > 0)
      .map((x) => ({ number: x.season_number, name: x.name, episodeCount: x.episode_count, airDate: x.air_date }))
      .sort((a, b) => (a.number === 0 ? 1 : b.number === 0 ? -1 : b.number - a.number)); // 최신 시즌 먼저, 스페셜은 마지막

    const le = d.last_episode_to_air;
    const body: ShowDetail = {
      id: d.id,
      name: d.name,
      originalName: d.original_name,
      firstAirDate: d.first_air_date || null,
      poster: img(d.poster_path),
      overview: d.overview ?? "",
      networks: d.networks.map((n) => n.name),
      homepage: d.homepage && !/(netflix|apple|tving|wavve|disneyplus|coupangplay|watcha)\.com/i.test(d.homepage) ? d.homepage : null,
      status: d.status,
      lastEpisode: le ? { season: le.season_number, episode: le.episode_number, airDate: le.air_date, name: le.name } : null,
      nextEpisode: d.next_episode_to_air
        ? { episode: d.next_episode_to_air.episode_number, airDate: d.next_episode_to_air.air_date }
        : null,
      providers,
      tmdbWatchLink: link,
      cast,
      rating: d.content_ratings?.results.find((r) => r.iso_3166_1 === "KR")?.rating || null,
      vote: d.vote_count && d.vote_count >= 5 ? Math.round((d.vote_average ?? 0) * 10) / 10 : null,
      voteCount: d.vote_count ?? 0,
      genres: d.genres.map((g) => GENRE_KO[g.name] ?? g.name),
      totalEpisodes: d.number_of_episodes ?? null,
      creators: (d.created_by ?? []).map((c) => c.name).slice(0, 3),
      trailer: pickTrailer(d.videos?.results ?? []),
      seasons,
      // 한국 작품을 먼저 보여 줌
      recommendations: [...(d.recommendations?.results ?? [])]
        .sort((a, b) => Number(!a.origin_country?.includes("KR")) - Number(!b.origin_country?.includes("KR")))
        .slice(0, 12)
        .map((r) => ({
        id: r.id,
        name: r.name,
        originalName: r.original_name,
        firstAirDate: r.first_air_date || null,
        poster: img(r.poster_path, "w185"),
        overview: "",
      })),
      netflixUrl,
      direct,
    };
    return NextResponse.json(body);
  } catch (e) {
    console.error("[tv/detail]", e);
    return NextResponse.json({ error: "upstream", message: "프로그램 정보를 불러오지 못했습니다." }, { status: 502 });
  }
}
