import { NextRequest, NextResponse } from "next/server";
import { img, norm, tmdb, type Credit, type PersonResult, type ShowSummary } from "@/lib/tv";
import { TV_ALIASES } from "@/lib/tvAliases";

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

type TmdbPersonDetail = {
  id: number;
  name: string;
  profile_path?: string | null;
  known_for_department?: string;
  also_known_as?: string[];
  birthday?: string | null;
  deathday?: string | null;
  place_of_birth?: string | null;
  biography?: string;
  external_ids?: { instagram_id?: string | null };
};

const DEPT_KO: Record<string, string> = {
  Acting: "배우·방송인",
  Directing: "연출",
  Writing: "작가",
  Production: "제작",
  Sound: "음악",
  Crew: "스태프",
};

// 출생지 영문 표기를 자주 쓰는 지명만 한글로 (나머지는 원문 유지)
const PLACE_KO: [RegExp, string][] = [
  [/South Korea|Republic of Korea|Korea/g, "대한민국"],
  [/Seoul/g, "서울"],
  [/Busan/g, "부산"],
  [/Incheon/g, "인천"],
  [/Daegu/g, "대구"],
  [/Gwangju/g, "광주"],
  [/Daejeon/g, "대전"],
  [/Ulsan/g, "울산"],
  [/Gyeonggi(-do)?( Province)?/g, "경기도"],
  [/Gangwon(-do)?( Province)?/g, "강원도"],
  [/Jeju(-do)?( Island)?/g, "제주"],
  [/North Chungcheong( Province)?|Chungcheongbuk-do/g, "충청북도"],
  [/South Chungcheong( Province)?|Chungcheongnam-do/g, "충청남도"],
  [/North Jeolla( Province)?|Jeollabuk-do/g, "전라북도"],
  [/South Jeolla( Province)?|Jeollanam-do/g, "전라남도"],
  [/North Gyeongsang( Province)?|Gyeongsangbuk-do/g, "경상북도"],
  [/South Gyeongsang( Province)?|Gyeongsangnam-do/g, "경상남도"],
  [/ \[.*?\]/g, ""],
];

const HANGUL = /[가-힣]/;

async function personProfile(pid: number) {
  const d = await tmdb<TmdbPersonDetail>(`/person/${pid}`, { language: "ko-KR", append_to_response: "external_ids" });
  let bio = d.biography?.trim() ?? "";
  if (!bio) {
    // 한국어 소개가 없으면 영어 소개로 대체
    const en = await tmdb<TmdbPersonDetail>(`/person/${pid}`, { language: "en-US" }).catch(() => null);
    bio = en?.biography?.trim() ?? "";
  }
  let place = d.place_of_birth?.trim() || null;
  if (place) for (const [re, ko] of PLACE_KO) place = place.replace(re, ko);
  return {
    name: d.name,
    profile: img(d.profile_path, "h632"),
    department: d.known_for_department ? DEPT_KO[d.known_for_department] ?? d.known_for_department : null,
    aka: [...new Set((d.also_known_as ?? []).filter((a) => HANGUL.test(a) && norm(a) !== norm(d.name)))].slice(0, 3),
    birthday: d.birthday || null,
    deathday: d.deathday || null,
    birthplace: place,
    bio,
    instagram: d.external_ids?.instagram_id || null,
  };
}

// 출연자명과 일치하는 인물을 찾아 TV 출연작을 반환 (고정 출연 최신순 → 게스트 인기순)
async function findPerson(q: string, hasShows: boolean, pid: number | null): Promise<PersonResult | null> {
  let person: { id: number } | undefined;
  if (pid) {
    person = { id: pid }; // 출연진에서 선택한 경우 동명이인 없이 정확히 그 인물
  } else {
    const data = await tmdb<TmdbSearch<TmdbPerson>>("/search/person", { query: q, language: "ko-KR", page: "1" });
    const exact = data.results.find((p) => norm(p.name) === norm(q) || norm(p.original_name ?? "") === norm(q));
    // 프로그램 검색 결과가 있으면 이름이 정확히 일치할 때만, 없으면 첫 번째 인물을 사용
    person = exact ?? (hasShows ? undefined : data.results[0]);
  }
  if (!person) return null;
  const profilePromise = personProfile(person.id);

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

  const prof = await profilePromise;
  return {
    id: person.id,
    ...prof,
    credits: list.slice(0, MAX_CREDITS),
  };
}

// 띄어쓰기 없이 입력해도 찾도록 보완 검색
// TMDB는 "놀면뭐하니"는 0건이지만 "놀면"은 찾으므로, 검색어 앞부분(접두어)으로 여러 번 검색한 뒤
// 띄어쓰기를 무시한 제목이 검색어를 포함하는 결과만 골라낸다.
const MIN_PREFIX = 2;
const MAX_PREFIX_TRIES = 6;
const MAX_SPLIT_TRIES = 8;

function matches(r: TmdbShow, nq: string): boolean {
  return norm(r.name).includes(nq) || norm(r.original_name).includes(nq);
}

async function searchShows(q: string): Promise<TmdbShow[]> {
  const first = await tmdb<TmdbSearch<TmdbShow>>("/search/tv", { query: q, language: "ko-KR", page: "1" });
  const nq = norm(q);
  if (first.results.some((r) => matches(r, nq))) return first.results;
  if (nq.length <= MIN_PREFIX) return [...(await searchAbbreviation(nq)), ...first.results];

  const compact = q.replace(/\s+/g, "");
  const prefixes: string[] = [];
  for (let len = compact.length - 1; len >= MIN_PREFIX && prefixes.length < MAX_PREFIX_TRIES; len--) {
    prefixes.push(compact.slice(0, len));
  }
  const tries = await Promise.allSettled(
    prefixes.map((p) => tmdb<TmdbSearch<TmdbShow>>("/search/tv", { query: p, language: "ko-KR", page: "1" })),
  );
  const found: TmdbShow[] = [];
  const seen = new Set(first.results.map((r) => r.id));
  for (const t of tries) {
    if (t.status !== "fulfilled") continue;
    for (const r of t.value.results) {
      if (!seen.has(r.id) && matches(r, nq)) {
        seen.add(r.id);
        found.push(r);
      }
    }
  }
  if (found.length === 0 && first.results.length === 0) {
    // 2단계: 띄어쓰기 한 칸을 위치별로 넣어 검색 ("나는솔로" → "나는 솔로" → TMDB가 "나는 SOLO"를 찾음)
    const splits: string[] = [];
    for (let i = MIN_PREFIX; i <= compact.length - MIN_PREFIX && splits.length < MAX_SPLIT_TRIES; i++) {
      splits.push(`${compact.slice(0, i)} ${compact.slice(i)}`);
    }
    const tries2 = await Promise.allSettled(
      splits.map((p) => tmdb<TmdbSearch<TmdbShow>>("/search/tv", { query: p, language: "ko-KR", page: "1" })),
    );
    for (const t of tries2) {
      if (t.status !== "fulfilled") continue;
      for (const r of t.value.results) {
        if (!seen.has(r.id)) {
          seen.add(r.id);
          found.push(r);
        }
      }
    }
  }
  if (found.length === 0) {
    // 3단계: 줄임말 ("나혼산" → "나 혼자 산다")
    for (const r of await searchAbbreviation(nq)) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        found.push(r);
      }
    }
    return [...found, ...first.results];
  }
  // 보완 검색으로 찾은 정확한 결과를 앞에, 원래 결과를 뒤에
  return [...found.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)), ...first.results];
}

// ── 줄임말 자동 매칭 ──
// 줄임말 각 글자가 제목의 단어들에 순서대로 들어 있고, 첫 글자가 제목 첫 글자와 같으면 매칭
// 예) 나혼산 → [나][혼]자 [산]다, 골때녀 → [골] [때]리는 그[녀]들
const ABBR_RE = /^[가-힣0-9]{2,6}$/;
const ABBR_PAGES = 5;

function titleWords(title: string): string[] {
  return title.split(/[\s:\-,.!?()·~]+/).filter(Boolean);
}

function abbreviationScore(abbr: string, title: string): number {
  const words = titleWords(title);
  if (words.length < 2 || words[0][0] !== abbr[0]) return 0;
  let i = 0;
  let initials = 0;
  let used = 0;
  for (const w of words) {
    if (i >= abbr.length) break;
    let from = 0;
    let hit = false;
    while (i < abbr.length) {
      const at = w.indexOf(abbr[i], from);
      if (at < 0) break;
      if (at === 0) initials++;
      from = at + 1;
      i++;
      hit = true;
    }
    if (hit) used++;
  }
  if (i < abbr.length || used < 2) return 0;
  // 단어 첫 글자로 맞은 글자가 많을수록, 제목 단어 수가 줄임말 길이에 가까울수록 높은 점수
  return initials * 10 - Math.abs(words.length - abbr.length);
}

async function searchAbbreviation(nq: string): Promise<TmdbShow[]> {
  if (!ABBR_RE.test(nq)) return [];
  const pages = await Promise.allSettled(
    Array.from({ length: ABBR_PAGES }, (_, i) =>
      tmdb<TmdbSearch<TmdbShow>>("/search/tv", { query: nq[0], language: "ko-KR", page: String(i + 1) }),
    ),
  );
  const seen = new Set<number>();
  const scored: { r: TmdbShow; score: number }[] = [];
  for (const p of pages) {
    if (p.status !== "fulfilled") continue;
    for (const r of p.value.results) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const score = abbreviationScore(nq, r.name);
      if (score > 0) scored.push({ r, score });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || (b.r.popularity ?? 0) - (a.r.popularity ?? 0))
    .slice(0, 6)
    .map((x) => x.r);
}

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const pidRaw = request.nextUrl.searchParams.get("pid");
  const pid = pidRaw && /^\d{1,9}$/.test(pidRaw) ? Number(pidRaw) : null;
  if (q.length < 1 || q.length > 100) {
    return NextResponse.json({ error: "bad_request", message: "프로그램명이나 출연자를 입력해 주세요." }, { status: 400 });
  }
  try {
    // 줄임말 사전에 있으면 정식 제목 검색 결과를 맨 앞에
    const alias = TV_ALIASES[norm(q)];
    const [aliasShows, queryShows] = await Promise.all([alias ? searchShows(alias) : Promise.resolve([]), searchShows(q)]);
    const ids = new Set<number>();
    const shows = [...(alias ? aliasShows.filter((r) => matches(r, norm(alias))).slice(0, 3) : []), ...queryShows].filter(
      (r) => !ids.has(r.id) && ids.add(r.id),
    );
    const results = shows.slice(0, 12).map(toSummary);
    let person: PersonResult | null = null;
    try {
      person = await findPerson(q, results.length > 0, pid);
    } catch (e) {
      console.error("[tv/search person]", e); // 인물 검색 실패는 프로그램 결과만 반환
    }
    return NextResponse.json({ results, person });
  } catch (e) {
    console.error("[tv/search]", e);
    return NextResponse.json({ error: "upstream", message: "검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
