"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { OTT_LIST } from "@/lib/ott";
import type { Credit, Episode, PersonResult, Provider, ShowDetail, ShowSummary, Video } from "@/lib/tv";
import s from "./tv.module.css";

const TYPE_LABEL: Record<Provider["type"], string> = {
  flatrate: "구독",
  free: "무료",
  ads: "광고형",
  rent: "대여",
  buy: "구매",
  est: "방송사 기준",
};

// 한국 시간 기준 오늘 (YYYY-MM-DD)
function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ── 내 구독 OTT (이 기기 브라우저에만 저장) ──
const SUBS_KEY = "tv.subs";
const DEFAULT_SUBS = [8, 350]; // 넷플릭스, 애플TV+

function loadSubs(): number[] {
  try {
    const raw = localStorage.getItem(SUBS_KEY);
    if (!raw) return DEFAULT_SUBS;
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((n) => typeof n === "number") : DEFAULT_SUBS;
  } catch {
    return DEFAULT_SUBS;
  }
}

function saveSubs(v: number[]) {
  try {
    localStorage.setItem(SUBS_KEY, JSON.stringify(v));
  } catch {
    /* 저장 불가 환경(사생활 보호 모드 등)은 무시 */
  }
}

// provider id → 내가 구독 중인 OTT인지 (넷플릭스 광고형 등 같은 서비스 포함)
function isSubscribed(providerId: number, subs: number[]): boolean {
  return OTT_LIST.some((o) => subs.includes(o.id) && (o.id === providerId || o.also?.includes(providerId)));
}

type Home = { date: string; today: ShowSummary[]; ott: { id: number; name: string; korean: boolean; shows: ShowSummary[] }[] };

export default function TvScreen() {
  const router = useRouter();
  const sp = useSearchParams();
  const [input, setInput] = useState(sp.get("q") ?? "");
  const [results, setResults] = useState<ShowSummary[] | null>(null);
  const [person, setPerson] = useState<PersonResult | null>(null);
  const [detail, setDetail] = useState<ShowDetail | null>(null);
  const [home, setHome] = useState<Home | null>(null);
  const [subs, setSubs] = useState<number[]>(DEFAULT_SUBS);
  const [showSubs, setShowSubs] = useState(false);
  const [loading, setLoading] = useState<"search" | "detail" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = sp.get("q") ?? "";
  const id = sp.get("id");
  const pid = sp.get("pid");

  useEffect(() => setSubs(loadSubs()), []);

  const runSearch = useCallback(async (query: string, personId: string | null) => {
    setLoading("search");
    setError(null);
    try {
      const res = await fetch(`/api/tv/search?q=${encodeURIComponent(query)}${personId ? `&pid=${personId}` : ""}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.message);
      setResults(body.results);
      setPerson(body.person ?? null);
    } catch (e) {
      setError((e as Error).message || "검색 실패");
      setResults(null);
      setPerson(null);
    } finally {
      setLoading(null);
    }
  }, []);

  const loadDetail = useCallback(async (showId: string) => {
    setLoading("detail");
    setError(null);
    try {
      const res = await fetch(`/api/tv/${showId}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.message);
      setDetail(body);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError((e as Error).message || "조회 실패");
      setDetail(null);
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    if (q) runSearch(q, pid);
    else {
      setResults(null);
      setPerson(null);
    }
  }, [q, pid, runSearch]);

  useEffect(() => {
    if (id) loadDetail(id);
    else setDetail(null);
  }, [id, loadDetail]);

  // 첫 화면 목록 (검색 전)
  const subsKey = subs.join(",");
  useEffect(() => {
    if (q) return;
    let alive = true;
    fetch(`/api/tv/home?subs=${subsKey}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => alive && body && setHome(body))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [q, subsKey]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = input.trim();
    if (v) router.push(`/tv?q=${encodeURIComponent(v)}`);
  }

  function open(showId: number) {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (pid) p.set("pid", pid);
    p.set("id", String(showId));
    router.push(`/tv?${p.toString()}`);
  }

  // 출연진 선택: 프로필 + 출연작 화면으로 (pid로 동명이인 구분)
  function searchPerson(name: string, personId: number) {
    setInput(name);
    router.push(`/tv?q=${encodeURIComponent(name)}&pid=${personId}`);
  }

  function toggleSub(ottId: number) {
    const next = subs.includes(ottId) ? subs.filter((x) => x !== ottId) : [...subs, ottId];
    setSubs(next);
    saveSubs(next);
  }

  const myProviders = detail ? detail.providers.filter((p) => isSubscribed(p.id, subs)) : [];
  const otherProviders = detail ? detail.providers.filter((p) => !isSubscribed(p.id, subs)) : [];
  const primary = myProviders[0] ?? null;

  return (
    <main className={s.wrap}>
      <header className={s.header}>
        <h1 className={s.title}>
          <a href="/tv" onClick={(e) => { e.preventDefault(); setInput(""); router.push("/tv"); }} className={s.titleLink}>
            TV 다시보기 찾기
          </a>
        </h1>
        <p className={s.sub}>프로그램명·출연자로 다시보기를 찾아드려요</p>
      </header>

      <form className={s.search} onSubmit={submit} role="search">
        <input
          className={s.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="프로그램명 또는 출연자 (예: 런닝맨, 유재석)"
          aria-label="프로그램명 또는 출연자"
        />
        <button className={s.button} type="submit" disabled={!input.trim()}>
          검색
        </button>
      </form>

      <div className={s.subsBar}>
        <button type="button" className={s.subsToggle} onClick={() => setShowSubs((v) => !v)} aria-expanded={showSubs}>
          내 구독: {OTT_LIST.filter((o) => subs.includes(o.id)).map((o) => o.name).join(", ") || "없음"} {showSubs ? "▲" : "▼"}
        </button>
        {showSubs && (
          <div className={s.subsChips}>
            {OTT_LIST.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`${s.chip} ${subs.includes(o.id) ? s.chipOn : ""}`}
                onClick={() => toggleSub(o.id)}
                aria-pressed={subs.includes(o.id)}
              >
                {subs.includes(o.id) ? "✓ " : ""}
                {o.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <div className={s.error}>{error}</div>}

      {detail && id && (
        <section className={s.detail} aria-live="polite">
          {detail.poster && <img className={s.detailPoster} src={detail.poster} alt="" />}
          <div className={s.detailBody}>
            <h2 className={s.detailTitle}>
              {detail.name}
              {detail.rating && <span className={s.rating}>{/^\d+$/.test(detail.rating) ? `${detail.rating}세` : detail.rating}</span>}
            </h2>
            <p className={s.meta}>
              {[
                detail.networks.join(", "),
                detail.firstAirDate?.slice(0, 4),
                detail.status === "Ended" ? "종영" : "방영중",
                detail.genres.slice(0, 2).join("·"),
                detail.totalEpisodes ? `총 ${detail.totalEpisodes}회` : null,
                detail.vote ? `★ ${detail.vote}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {detail.creators.length > 0 && <p className={s.meta}>제작: {detail.creators.join(", ")}{detail.creators.length >= 3 ? " 외" : ""}</p>}
            {detail.lastEpisode && (
              <p className={s.episode}>
                최신 회차: <b>{detail.lastEpisode.episode}회</b> ({detail.lastEpisode.airDate})
                {detail.nextEpisode && <> · 다음 방송 {detail.nextEpisode.airDate}</>}
              </p>
            )}

            {primary && (
              <a
                className={`${s.watchBtn} ${primary.id === 8 || primary.id === 1796 ? s.watchNetflix : primary.id === 350 ? s.watchApple : ""}`}
                href={primary.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                ▶ {OTT_LIST.find((o) => o.id === primary.id || o.also?.includes(primary.id))?.name ?? primary.name}에서{" "}
                {detail.direct.includes(primary.id) ? "바로 보기" : "보기"}
              </a>
            )}
            {!primary && detail.providers.length > 0 && subs.length > 0 && (
              <p className={s.notice}>구독 중인 서비스에서는 볼 수 없어요. 아래 다른 서비스를 확인해 주세요.</p>
            )}

            {detail.trailer && <Trailer video={detail.trailer} />}

            <h3 className={s.h3}>시청 가능한 곳</h3>
            {detail.providers.length === 0 && !detail.homepage && (
              <p className={s.muted}>현재 한국에서 확인된 시청처가 없습니다.</p>
            )}
            {detail.providers.some((p) => p.type === "est") && (
              <p className={s.hint}>시청처 정보가 아직 없어, 방송사 기준으로 볼 수 있을 만한 곳을 안내해요.</p>
            )}
            <div className={s.providers}>
              {[...myProviders, ...otherProviders].map((p) => (
                <a key={p.id} className={s.provider} href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.logo && <img src={p.logo} alt="" width={32} height={32} onError={(e) => (e.currentTarget.style.display = "none")} />}
                  <span className={s.pname}>{p.name}</span>
                  {isSubscribed(p.id, subs) && <span className={s.mine}>구독중</span>}
                  <span className={s.ptype}>{TYPE_LABEL[p.type]}</span>
                </a>
              ))}
              {detail.homepage && (
                <a className={s.provider} href={detail.homepage} target="_blank" rel="noopener noreferrer">
                  <span className={s.pIcon}>📺</span>
                  <span className={s.pname}>{detail.networks[0] ?? "방송사"} 공식</span>
                  <span className={s.ptype}>홈페이지</span>
                </a>
              )}
            </div>

            {detail.seasons.length > 0 && (
              <Episodes
                key={detail.id}
                showId={detail.id}
                seasons={detail.seasons}
                watch={primary ?? detail.providers[0] ?? null}
                homepage={detail.homepage}
              />
            )}

            {detail.cast.length > 0 && (
              <>
                <h3 className={s.h3}>출연진</h3>
                <ul className={s.cast}>
                  {detail.cast.map((c) => (
                    <li key={c.id}>
                      <a
                        className={s.castItem}
                        href={`/tv?q=${encodeURIComponent(c.name)}&pid=${c.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          searchPerson(c.name, c.id);
                        }}
                        title={`${c.name} 프로필·출연작 보기`}
                      >
                        <span className={s.castPhoto}>
                          {c.profile ? <img src={c.profile} alt="" loading="lazy" /> : <span>{c.name.slice(0, 1)}</span>}
                        </span>
                        <span className={s.castName}>{c.name}</span>
                        <span className={s.castMeta}>
                          {c.former ? "전 멤버" : c.episodes > 0 ? `${c.episodes}회` : ""}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {detail.overview && <p className={s.overview}>{detail.overview}</p>}

            {detail.recommendations.length > 0 && (
              <>
                <h3 className={s.h3}>비슷한 작품</h3>
                <Row items={detail.recommendations} onOpen={open} />
              </>
            )}

            <p className={s.source}>정보 출처: TMDB · JustWatch · Wikidata (한국 기준, 실제와 다를 수 있음)</p>
          </div>
        </section>
      )}

      {loading && <p className={s.muted}>{loading === "search" ? "검색 중…" : "불러오는 중…"}</p>}

      {!q && home && (
        <>
          {home.today.length > 0 && (
            <section className={s.section}>
              <h2 className={s.sectionTitle}>
                오늘 방송 <span className={s.count}>{home.date.slice(5).replace("-", "/")}</span>
              </h2>
              <Row items={home.today} onOpen={open} />
            </section>
          )}
          {home.ott.map((o) => (
            <section key={o.id} className={s.section}>
              <h2 className={s.sectionTitle}>{o.name}에서 볼 수 있는 {o.korean ? "한국 TV" : "인기 시리즈"}</h2>
              <Row items={o.shows} onOpen={open} />
            </section>
          ))}
        </>
      )}

      {results && results.length === 0 && !person && !loading && <p className={s.muted}>“{q}” 검색 결과가 없습니다.</p>}

      {person && <Profile key={person.id} person={person} />}

      {person && person.credits.length > 0 && (
        <section className={s.section}>
          <h2 className={s.sectionTitle}>
            {person.name} 출연작 <span className={s.count}>{person.credits.length}</span>
          </h2>
          <Grid items={person.credits} activeId={id} q={q} onOpen={open} />
        </section>
      )}

      {results && results.length > 0 && (
        <section className={s.section}>
          {person && person.credits.length > 0 && <h2 className={s.sectionTitle}>프로그램명 검색 결과</h2>}
          <Grid items={results} activeId={id} q={q} onOpen={open} />
        </section>
      )}
    </main>
  );
}

function age(birthday: string, until: string | null): number {
  const b = new Date(birthday);
  const t = until ? new Date(until) : new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
}

function fmtDate(d: string): string {
  const [y, m, day] = d.split("-");
  return `${y}년 ${Number(m)}월 ${Number(day)}일`;
}

// 출연자 프로필 카드
function Profile({ person }: { person: PersonResult }) {
  const [more, setMore] = useState(false);
  const long = person.bio.length > 160;
  return (
    <section className={s.profile}>
      <div className={s.profileHead}>
        <div className={s.profilePhoto}>
          {person.profile ? <img src={person.profile} alt="" /> : <span>{person.name.slice(0, 1)}</span>}
        </div>
        <div className={s.profileInfo}>
          <h2 className={s.profileName}>{person.name}</h2>
          {person.aka.length > 0 && <p className={s.profileAka}>{person.aka.join(" · ")}</p>}
          <dl className={s.profileFacts}>
            {person.department && (
              <>
                <dt>분야</dt>
                <dd>{person.department}</dd>
              </>
            )}
            {person.birthday && (
              <>
                <dt>출생</dt>
                <dd>
                  {fmtDate(person.birthday)}
                  {!person.deathday && ` (만 ${age(person.birthday, null)}세)`}
                </dd>
              </>
            )}
            {person.deathday && (
              <>
                <dt>사망</dt>
                <dd>{fmtDate(person.deathday)}</dd>
              </>
            )}
            {person.birthplace && (
              <>
                <dt>출생지</dt>
                <dd>{person.birthplace}</dd>
              </>
            )}
          </dl>
          {person.instagram && (
            <a className={s.insta} href={`https://www.instagram.com/${person.instagram}/`} target="_blank" rel="noopener noreferrer">
              인스타그램 @{person.instagram}
            </a>
          )}
        </div>
      </div>
      {person.bio && (
        <>
          <p className={`${s.bio} ${more || !long ? s.bioOpen : ""}`}>{person.bio}</p>
          {long && (
            <button type="button" className={s.bioMore} onClick={() => setMore((v) => !v)}>
              {more ? "접기" : "더 보기"}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// 예고편: 처음에는 썸네일만, 누르면 유튜브 플레이어 로드 (데이터 절약)
function Trailer({ video }: { video: Video }) {
  const [play, setPlay] = useState(false);
  return (
    <div className={s.trailer}>
      {play ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${video.key}?autoplay=1&playsinline=1&rel=0`}
          title={video.name}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      ) : (
        <button type="button" className={s.trailerThumb} onClick={() => setPlay(true)} aria-label={`${video.name} 재생`}>
          <img src={`https://i.ytimg.com/vi/${video.key}/hqdefault.jpg`} alt="" />
          <span className={s.playIcon}>▶</span>
          <span className={s.trailerLabel}>{video.type === "Trailer" ? "예고편" : video.type === "Teaser" ? "티저" : "영상"} · {video.name}</span>
        </button>
      )}
    </div>
  );
}

const EP_PAGE = 10;

function Episodes({
  showId,
  seasons,
  watch,
  homepage,
}: {
  showId: number;
  seasons: ShowDetail["seasons"];
  watch: Provider | null;
  homepage: string | null;
}) {
  const [season, setSeason] = useState(seasons[0].number);
  const [open, setOpen] = useState(false);
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [limit, setLimit] = useState(EP_PAGE);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setEpisodes(null);
    setErr(false);
    setLimit(EP_PAGE);
    setShowUpcoming(false);
    fetch(`/api/tv/${showId}/season/${season}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b) => alive && setEpisodes(b.episodes))
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, [open, showId, season]);

  const today = kstToday();
  const aired = episodes?.filter((e) => e.airDate && e.airDate <= today) ?? [];
  const upcoming = episodes?.filter((e) => !e.airDate || e.airDate > today).reverse() ?? []; // 가까운 회차 먼저
  const current = seasons.find((x) => x.number === season);
  // 회차를 누르면 이동할 곳: 구독 OTT → 첫 시청처 → 방송사 홈페이지
  const target = watch?.url ?? homepage;
  const targetName = watch ? watch.name : homepage ? "방송사 홈페이지" : null;

  const renderEp = (e: Episode, future: boolean) => {
    const hasTitle = e.name && !/^(에피소드|Episode) \d+$/.test(e.name) && e.name.length <= 40;
    const body = (
      <>
        <div className={s.epStill}>
          {e.still ? <img src={e.still} alt="" loading="lazy" /> : <span className={s.epNum}>{e.number}</span>}
        </div>
        <div className={s.epBody}>
          <div className={s.epTitle}>
            {e.number}회{hasTitle ? ` · ${e.name}` : ""}
            {future && <span className={s.upcomingTag}>방영예정</span>}
          </div>
          <div className={s.epMeta}>{[e.airDate, e.runtime ? `${e.runtime}분` : null].filter(Boolean).join(" · ")}</div>
          {e.overview ? (
            <p className={s.epOverview}>{e.overview}</p>
          ) : (
            !hasTitle && !future && <p className={s.epOverview}>줄거리 미등록</p>
          )}
        </div>
      </>
    );
    return (
      <li key={e.number}>
        {target && !future ? (
          <a className={s.ep} href={target} target="_blank" rel="noopener noreferrer" title={`${targetName}에서 보기`}>
            {body}
            <span className={s.epGo}>›</span>
          </a>
        ) : (
          <div className={s.ep}>{body}</div>
        )}
      </li>
    );
  };

  return (
    <div className={s.episodes}>
      <button type="button" className={s.epToggle} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className={s.h3inline}>회차 정보</span>
        <span className={s.count}>
          {episodes ? `${aired.length}회 방영${upcoming.length ? ` · 총 ${episodes.length}회` : ""}` : current ? `총 ${current.episodeCount}회` : ""}
        </span>
        <span className={s.epArrow}>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <>
          {seasons.length > 1 && (
            <select className={s.seasonSelect} value={season} onChange={(e) => setSeason(Number(e.target.value))}>
              {seasons.map((x) => (
                <option key={x.number} value={x.number}>
                  {x.name} ({x.episodeCount}회)
                </option>
              ))}
            </select>
          )}
          {targetName && episodes && aired.length > 0 && <p className={s.hint}>회차를 누르면 {targetName}(으)로 이동해요.</p>}
          {err && <p className={s.muted}>회차 정보를 불러오지 못했습니다.</p>}
          {!episodes && !err && <p className={s.muted}>불러오는 중…</p>}
          {episodes && aired.length === 0 && <p className={s.muted}>아직 방송된 회차가 없습니다.</p>}
          {episodes && (
            <ul className={s.epList}>
              {aired.slice(0, limit).map((e) => renderEp(e, false))}
            </ul>
          )}
          {aired.length > limit && (
            <button type="button" className={s.more} onClick={() => setLimit((v) => v + EP_PAGE * 3)}>
              이전 회차 더 보기 ({aired.length - limit}회 남음)
            </button>
          )}
          {upcoming.length > 0 && (
            <>
              <button type="button" className={s.more} onClick={() => setShowUpcoming((v) => !v)}>
                방영 예정 {upcoming.length}회 {showUpcoming ? "접기" : "보기"}
              </button>
              {showUpcoming && <ul className={s.epList}>{upcoming.slice(0, 5).map((e) => renderEp(e, true))}</ul>}
            </>
          )}
        </>
      )}
    </div>
  );
}

// 가로로 넘겨 보는 포스터 목록
function Row({ items, onOpen }: { items: ShowSummary[]; onOpen: (id: number) => void }) {
  return (
    <ul className={s.row}>
      {items.map((r) => (
        <li key={r.id} className={s.rowItem}>
          <a
            className={s.card}
            href={`/tv?id=${r.id}`}
            onClick={(e) => {
              e.preventDefault();
              onOpen(r.id);
            }}
          >
            <div className={s.posterBox}>
              {r.poster ? <img src={r.poster} alt="" className={s.poster} loading="lazy" /> : <div className={s.noPoster}>No Image</div>}
            </div>
            <span className={s.cardTitle}>{r.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Grid({
  items,
  activeId,
  q,
  onOpen,
}: {
  items: (ShowSummary | Credit)[];
  activeId: string | null;
  q: string;
  onOpen: (id: number) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ul className={s.grid}>
      {items.map((r) => {
        const credit = "guest" in r ? r : null;
        return (
          <li key={r.id}>
            <a
              className={`${s.card} ${String(r.id) === activeId ? s.active : ""}`}
              href={`/tv?q=${encodeURIComponent(q)}&id=${r.id}`}
              onClick={(e) => {
                e.preventDefault();
                onOpen(r.id);
              }}
            >
              <div className={s.posterBox}>
                {r.poster ? <img src={r.poster} alt="" className={s.poster} loading="lazy" /> : <div className={s.noPoster}>No Image</div>}
                {credit?.guest && <span className={s.guest}>게스트</span>}
              </div>
              <span className={s.cardTitle}>{r.name}</span>
              <span className={s.cardYear}>
                {[
                  r.firstAirDate && r.firstAirDate > today ? "방영예정" : r.firstAirDate?.slice(0, 4),
                  credit && credit.episodes > 0 ? `${credit.episodes}회 출연` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
