"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  KIND_LABELS,
  KINDS,
  type Kind,
  type OrderPlanItem,
  type OrderPlanResponse,
} from "@/lib/orderPlan";

const DATASET_URL = "https://www.data.go.kr/data/15129462/openapi.do";
const G2B_URL = "https://www.g2b.go.kr";
const DISCLAIMER =
  "발주계획은 사전계획이며 실제 사전규격공개·입찰공고·계약과 1:1로 보장되지 않습니다.";

// 검색 폼 상태 (URL 쿼리스트링과 1:1)
interface FormState {
  kind: Kind;
  keyword: string;
  orderFrom: string;
  orderTo: string;
  postedFrom: string;
  postedTo: string;
  institution: string;
  institutionCode: string;
  region: string;
  procurementMethod: string;
  productCode: string;
  businessType: string;
  constructionType: string;
  limit: string;
}

const EMPTY_FORM: FormState = {
  kind: "goods",
  keyword: "",
  orderFrom: "",
  orderTo: "",
  postedFrom: "",
  postedTo: "",
  institution: "",
  institutionCode: "",
  region: "",
  procurementMethod: "",
  productCode: "",
  businessType: "",
  constructionType: "",
  limit: "20",
};

function formFromParams(params: URLSearchParams): FormState {
  const form = { ...EMPTY_FORM };
  for (const key of Object.keys(EMPTY_FORM) as (keyof FormState)[]) {
    const value = params.get(key);
    if (value) {
      if (key === "kind") {
        if (KINDS.includes(value as Kind)) form.kind = value as Kind;
      } else {
        form[key] = value;
      }
    }
  }
  return form;
}

function bidNoticeCount(item: OrderPlanItem): number {
  const list = item.bidNtceNoList;
  if (!list) return 0;
  if (Array.isArray(list)) return list.filter(Boolean).length;
  return String(list).trim() ? String(list).split(",").filter(Boolean).length : 0;
}

function formatAmount(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toLocaleString("ko-KR");
}

type Status =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "done"; data: OrderPlanResponse };

export default function SearchScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [form, setForm] = useState<FormState>(() =>
    formFromParams(new URLSearchParams(searchParams)),
  );
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const [selected, setSelected] = useState<OrderPlanItem | null>(null);

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const hasQuery = searchParams.toString().length > 0;

  // URL 쿼리스트링이 진실의 원천 — 진입/새로고침/공유 시 그대로 재검색된다.
  useEffect(() => {
    if (!hasQuery) {
      setStatus({ state: "idle" });
      return;
    }
    const controller = new AbortController();
    setStatus({ state: "loading" });
    fetch(`/api/order-plans?${searchParams.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body?.message ?? "조회 중 오류가 발생했습니다.");
        }
        setStatus({ state: "done", data: body as OrderPlanResponse });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setStatus({
          state: "error",
          message:
            error instanceof Error
              ? error.message
              : "조회 중 오류가 발생했습니다.",
        });
      });
    return () => controller.abort();
  }, [searchParams, hasQuery]);

  const applySearch = useCallback(
    (nextForm: FormState, nextPage: number) => {
      const params = new URLSearchParams();
      params.set("kind", nextForm.kind);
      for (const [key, value] of Object.entries(nextForm)) {
        if (key === "kind" || key === "limit") continue;
        if (value.trim()) params.set(key, value.trim());
      }
      params.set("page", String(nextPage));
      params.set("limit", nextForm.limit || "20");
      router.push(`${pathname}?${params.toString()}`);
    },
    [router, pathname],
  );

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    applySearch(form, 1);
  };

  const onReset = () => {
    setForm(EMPTY_FORM);
    router.push(pathname);
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const kind = form.kind;
  const totalPages = useMemo(() => {
    if (status.state !== "done") return 0;
    return Math.max(
      1,
      Math.ceil(status.data.total_count / (status.data.page_size || 1)),
    );
  }, [status]);

  return (
    <div className="container">
      <header className="page-header">
        <h1>나라장터 발주계획 검색</h1>
        <p>
          조달청 나라장터 발주계획현황서비스(공공데이터포털 15129462) 기반
          조회 화면입니다.
        </p>
        <nav className="source-links" aria-label="공식 출처">
          <a href={DATASET_URL} target="_blank" rel="noreferrer">
            공공데이터포털 데이터셋
          </a>
          <a href={G2B_URL} target="_blank" rel="noreferrer">
            나라장터(원문 대조)
          </a>
        </nav>
      </header>

      <section className="card" aria-label="검색 조건">
        <form className="search-form" onSubmit={onSubmit}>
          <div className="grid">
            <div className="field">
              <label htmlFor="kind">업무구분</label>
              <select
                id="kind"
                value={kind}
                onChange={(e) => set("kind", e.target.value as Kind)}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="keyword">사업명 키워드</label>
              <input
                id="keyword"
                value={form.keyword}
                onChange={(e) => set("keyword", e.target.value)}
                placeholder="예: 청소, 시스템 구축"
              />
            </div>
            <div className="field">
              <label htmlFor="orderFrom">발주년월 범위</label>
              <div className="range">
                <input
                  id="orderFrom"
                  type="month"
                  value={form.orderFrom}
                  onChange={(e) => set("orderFrom", e.target.value)}
                  aria-label="발주년월 시작"
                />
                <span aria-hidden>~</span>
                <input
                  type="month"
                  value={form.orderTo}
                  onChange={(e) => set("orderTo", e.target.value)}
                  aria-label="발주년월 종료"
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="postedFrom">게시일 범위</label>
              <div className="range">
                <input
                  id="postedFrom"
                  type="date"
                  value={form.postedFrom}
                  onChange={(e) => set("postedFrom", e.target.value)}
                  aria-label="게시일 시작"
                />
                <span aria-hidden>~</span>
                <input
                  type="date"
                  value={form.postedTo}
                  onChange={(e) => set("postedTo", e.target.value)}
                  aria-label="게시일 종료"
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="institution">발주기관명</label>
              <input
                id="institution"
                value={form.institution}
                onChange={(e) => set("institution", e.target.value)}
                placeholder="예: 조달청"
              />
            </div>
            <div className="field">
              <label htmlFor="institutionCode">발주기관코드 (고급)</label>
              <input
                id="institutionCode"
                value={form.institutionCode}
                onChange={(e) => set("institutionCode", e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="region">기관소재지</label>
              <input
                id="region"
                value={form.region}
                onChange={(e) => set("region", e.target.value)}
                placeholder="예: 서울, 대전"
              />
            </div>
            <div className="field">
              <label htmlFor="procurementMethod">조달방식</label>
              <input
                id="procurementMethod"
                value={form.procurementMethod}
                onChange={(e) => set("procurementMethod", e.target.value)}
              />
            </div>
            {kind === "goods" && (
              <div className="field">
                <label htmlFor="productCode">세부품명번호</label>
                <input
                  id="productCode"
                  value={form.productCode}
                  onChange={(e) => set("productCode", e.target.value)}
                />
              </div>
            )}
            {(kind === "construction" ||
              kind === "service" ||
              kind === "foreign") && (
              <div className="field">
                <label htmlFor="businessType">업무유형</label>
                <input
                  id="businessType"
                  value={form.businessType}
                  onChange={(e) => set("businessType", e.target.value)}
                />
              </div>
            )}
            {kind === "construction" && (
              <div className="field">
                <label htmlFor="constructionType">공종구분</label>
                <input
                  id="constructionType"
                  value={form.constructionType}
                  onChange={(e) => set("constructionType", e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="limit">페이지당 건수</label>
              <select
                id="limit"
                value={form.limit}
                onChange={(e) => set("limit", e.target.value)}
              >
                {[10, 20, 50, 100].map((n) => (
                  <option key={n} value={String(n)}>
                    {n}건
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="form-actions">
            <button
              type="submit"
              className="primary"
              disabled={status.state === "loading"}
            >
              검색
            </button>
            <button type="button" onClick={onReset}>
              조건 초기화
            </button>
          </div>
        </form>
      </section>

      {status.state === "loading" && (
        <div className="card loading" role="status">
          <span className="spinner" aria-hidden />
          {searchParams.get("kind") === "all"
            ? "물품·공사·용역·외자 4개 서비스를 순차 조회 중입니다. 다소 시간이 걸릴 수 있습니다…"
            : "발주계획을 조회하고 있습니다…"}
        </div>
      )}

      {status.state === "error" && (
        <div className="error-banner" role="alert">
          <span>{status.message}</span>
          <button onClick={() => applySearch(form, page)}>다시 시도</button>
        </div>
      )}

      {status.state === "done" && (
        <section className="card" aria-label="검색 결과">
          <div className="result-meta">
            <strong>
              총 {status.data.total_count.toLocaleString("ko-KR")}건
            </strong>
            <span>
              페이지 {status.data.page} · 페이지당 {status.data.page_size}건
            </span>
          </div>

          {status.data.total_count === 0 ? (
            <div className="empty-state">
              <p>조건에 맞는 발주계획이 없습니다.</p>
              <p>
                발주년월 범위를 넓히거나 키워드·기관명 조건을 완화해
                다시 검색해보세요.
              </p>
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="results">
                  <caption>나라장터 발주계획 검색 결과 목록</caption>
                  <thead>
                    <tr>
                      <th scope="col">발주기관명</th>
                      <th scope="col">사업명</th>
                      <th scope="col">발주월</th>
                      <th scope="col">발주계획통합번호</th>
                      <th scope="col">발주금액</th>
                      <th scope="col">계약금액</th>
                      <th scope="col">입찰공고</th>
                      {searchParams.get("kind") === "all" && (
                        <th scope="col">구분</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {status.data.items.map((item, index) => {
                      const bidCount = bidNoticeCount(item);
                      return (
                        <tr
                          key={`${item.orderPlanUntyNo ?? index}`}
                          onClick={() => setSelected(item)}
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") setSelected(item);
                          }}
                        >
                          <td>{item.orderInsttNm ?? "-"}</td>
                          <td className="biz-name">{item.bizNm ?? "-"}</td>
                          <td>{item.orderMnth ?? "-"}</td>
                          <td>{item.orderPlanUntyNo ?? "-"}</td>
                          <td>{formatAmount(item.sumOrderAmt)}</td>
                          <td>{formatAmount(item.orderContrctAmt)}</td>
                          <td>
                            {bidCount > 0 ? (
                              <span className="badge">공고 {bidCount}건</span>
                            ) : (
                              "-"
                            )}
                          </td>
                          {searchParams.get("kind") === "all" && (
                            <td>{item._order_plan_kind ?? "-"}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="pagination">
                <button
                  disabled={page <= 1}
                  onClick={() => applySearch(form, page - 1)}
                >
                  이전
                </button>
                <span>
                  {page} / {totalPages}
                </span>
                <button
                  disabled={page >= totalPages}
                  onClick={() => applySearch(form, page + 1)}
                >
                  다음
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <div className="notice" role="note">
        {DISCLAIMER}
      </div>

      <footer className="page-footer">
        출처:{" "}
        <a href={DATASET_URL} target="_blank" rel="noreferrer">
          공공데이터포털 15129462
        </a>{" "}
        ·{" "}
        <a href={G2B_URL} target="_blank" rel="noreferrer">
          나라장터 g2b.go.kr
        </a>
      </footer>

      {selected && (
        <div
          className="detail-overlay"
          onClick={() => setSelected(null)}
          role="dialog"
          aria-modal="true"
          aria-label="발주계획 상세"
        >
          <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
            <button className="detail-close" onClick={() => setSelected(null)}>
              닫기
            </button>
            <h2>{selected.bizNm ?? "발주계획 상세"}</h2>
            <p style={{ color: "var(--text-muted)", margin: 0 }}>
              {selected.orderInsttNm ?? ""}
            </p>
            <dl>
              {Object.entries(selected).map(([key, value]) => (
                <FragmentRow key={key} field={key} value={value} />
              ))}
            </dl>
            <div className="notice" role="note">
              {DISCLAIMER}{" "}
              <a href={G2B_URL} target="_blank" rel="noreferrer">
                나라장터에서 원문 확인
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentRow({ field, value }: { field: string; value: unknown }) {
  const text =
    value === null || value === undefined || value === ""
      ? "-"
      : Array.isArray(value)
        ? value.join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
  return (
    <>
      <dt>{field}</dt>
      <dd>{text}</dd>
    </>
  );
}
