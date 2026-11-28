import { NextRequest, NextResponse } from "next/server";
import { img, providerUrl, tmdb, type CastMember, type Provider, type ShowDetail } from "@/lib/tv";

type TmdbProvider = { provider_id: number; provider_name: string; logo_path: string | null; display_priority: number };
type TmdbDetail = {
  id: number;
  name: string;
  original_name: string;
  first_air_date?: string;
  poster_path?: string | null;
  overview?: string;
  homepage?: string;
  status: string;
  networks: { name: string }[];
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
};

const TYPES: Provider["type"][] = ["flatrate", "free", "ads", "rent", "buy"];

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) {
    return NextResponse.json({ error: "bad_request", message: "잘못된 프로그램 ID입니다." }, { status: 400 });
  }
  try {
    const d = await tmdb<TmdbDetail>(`/tv/${id}`, { language: "ko-KR", append_to_response: "watch/providers,aggregate_credits" });
    const kr = d["watch/providers"]?.results?.KR;
    const link = kr?.link ?? null;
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
          url: providerUrl(p.provider_id, d.name, link),
        });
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

    const le = d.last_episode_to_air;
    const body: ShowDetail = {
      id: d.id,
      name: d.name,
      originalName: d.original_name,
      firstAirDate: d.first_air_date || null,
      poster: img(d.poster_path),
      overview: d.overview ?? "",
      networks: d.networks.map((n) => n.name),
      homepage: d.homepage || null,
      status: d.status,
      lastEpisode: le ? { season: le.season_number, episode: le.episode_number, airDate: le.air_date, name: le.name } : null,
      nextEpisode: d.next_episode_to_air
        ? { episode: d.next_episode_to_air.episode_number, airDate: d.next_episode_to_air.air_date }
        : null,
      providers,
      tmdbWatchLink: link,
      cast,
    };
    return NextResponse.json(body);
  } catch (e) {
    console.error("[tv/detail]", e);
    return NextResponse.json({ error: "upstream", message: "프로그램 정보를 불러오지 못했습니다." }, { status: 502 });
  }
}
