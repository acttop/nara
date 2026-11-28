"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Credit, PersonResult, Provider, ShowDetail, ShowSummary } from "@/lib/tv";
import s from "./tv.module.css";

const TYPE_LABEL: Record<Provider["type"], string> = {
  flatrate: "구독",
  free: "무료",
  ads: "광고형",
  rent: "대여",
  buy: "구매",
};

export default function TvScreen() {
  const router = useRouter();
  const sp = useSearchParams();
  const [input, setInput] = useState(sp.get("q") ?? "");
  const [results, setResults] = useState<ShowSummary[] | null>(null);
  const [person, setPerson] = useState<PersonResult | null>(null);
  const [detail, setDetail] = useState<ShowDetail | null>(null);
  const [loading, setLoading] = useState<"search" | "detail" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = sp.get("q") ?? "";
  const id = sp.get("id");

  const runSearch = useCallback(async (query: string) => {
    setLoading("search");
    setError(null);
    try {
      const res = await fetch(`/api/tv/search?q=${encodeURIComponent(query)}`);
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
    if (q) runSearch(q);
    else {
      setResults(null);
      setPerson(null);
    }
  }, [q, runSearch]);

  useEffect(() => {
    if (id) loadDetail(id);
    else setDetail(null);
  }, [id, loadDetail]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = input.trim();
    if (v) router.push(`/tv?q=${encodeURIComponent(v)}`);
  }

  function open(showId: number) {
    router.push(`/tv?q=${encodeURIComponent(q)}&id=${showId}`);
  }

  return (
    <main className={s.wrap}>
      <header className={s.header}>
        <h1 className={s.title}>TV 다시보기 찾기</h1>
        <p className={s.sub}>프로그램명·출연자로 다시보기를 찾아드려요</p>
      </header>

      <form className={s.search} onSubmit={submit} role="search">
        <input
          className={s.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="프로그램명 또는 출연자 (예: 런닝맨, 유재석)"
          aria-label="프로그램명 또는 출연자"
          autoFocus
        />
        <button className={s.button} type="submit" disabled={!input.trim()}>
          검색
        </button>
      </form>

      {error && <div className={s.error}>{error}</div>}

      {detail && id && (
        <section className={s.detail} aria-live="polite">
          {detail.poster && <img className={s.detailPoster} src={detail.poster} alt="" />}
          <div className={s.detailBody}>
            <h2 className={s.detailTitle}>{detail.name}</h2>
            <p className={s.meta}>
              {[detail.networks.join(", "), detail.firstAirDate?.slice(0, 4), detail.status === "Ended" ? "종영" : "방영중"]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {detail.lastEpisode && (
              <p className={s.episode}>
                최신 회차: <b>{detail.lastEpisode.episode}회</b> ({detail.lastEpisode.airDate})
                {detail.nextEpisode && <> · 다음 방송 {detail.nextEpisode.airDate}</>}
              </p>
            )}

            <h3 className={s.h3}>시청 가능한 곳</h3>
            {detail.providers.length === 0 && !detail.homepage && (
              <p className={s.muted}>현재 한국에서 확인된 시청처가 없습니다.</p>
            )}
            <div className={s.providers}>
              {detail.providers.map((p) => (
                <a key={p.id} className={s.provider} href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.logo && <img src={p.logo} alt="" width={32} height={32} onError={(e) => (e.currentTarget.style.display = "none")} />}
                  <span className={s.pname}>{p.name}</span>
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
            {detail.cast.length > 0 && (
              <>
                <h3 className={s.h3}>출연진</h3>
                <ul className={s.cast}>
                  {detail.cast.map((c) => (
                    <li key={c.id}>
                      <a
                        className={s.castItem}
                        href={`/tv?q=${encodeURIComponent(c.name)}`}
                        onClick={(e) => {
                          e.preventDefault();
                          setInput(c.name);
                          router.push(`/tv?q=${encodeURIComponent(c.name)}`);
                        }}
                        title={`${c.name} 출연작 보기`}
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
            <p className={s.source}>
              시청처 정보: TMDB · JustWatch (한국 기준, 실제와 다를 수 있음)
            </p>
          </div>
        </section>
      )}

      {loading && <p className={s.muted}>{loading === "search" ? "검색 중…" : "불러오는 중…"}</p>}

      {results && results.length === 0 && !person && !loading && <p className={s.muted}>“{q}” 검색 결과가 없습니다.</p>}

      {person && person.credits.length > 0 && (
        <section className={s.section}>
          <h2 className={s.sectionTitle}>
            {person.profile && <img className={s.avatar} src={person.profile} alt="" />}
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
