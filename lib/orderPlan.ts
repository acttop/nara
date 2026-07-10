// g2b-order-plan-search 스킬(k-skill-proxy GET /v1/g2b/order-plans)과 동일한 파라미터 계약

export const KINDS = ["goods", "construction", "service", "foreign", "all"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABELS: Record<Kind, string> = {
  goods: "물품",
  construction: "공사",
  service: "용역",
  foreign: "외자",
  all: "전체",
};

export const MAX_LIMIT = 100;

// 프록시로 그대로 전달되는 쿼리 파라미터 목록 (kind/page/limit 제외 선택 항목)
export const OPTIONAL_PARAMS = [
  "keyword",
  "orderFrom",
  "orderTo",
  "postedFrom",
  "postedTo",
  "institution",
  "institutionCode",
  "region",
  "procurementMethod",
  "productCode",
  "businessType",
  "constructionType",
] as const;
export type OptionalParam = (typeof OPTIONAL_PARAMS)[number];

export interface OrderPlanItem {
  orderPlanUntyNo?: string;
  bizNm?: string;
  orderInsttNm?: string;
  orderMnth?: string;
  orderYear?: string;
  sumOrderAmt?: string;
  orderContrctAmt?: string;
  bidNtceNoList?: string | string[];
  _order_plan_kind?: string;
  [key: string]: unknown;
}

export interface OrderPlanResponse {
  query?: Record<string, unknown>;
  total_count: number;
  page: number;
  page_size: number;
  items: OrderPlanItem[];
  source?: {
    data_go_kr_dataset?: string;
    upstream?: string;
  };
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

/** YYYY-MM 또는 YYYYMM → YYYYMM. 형식이 틀리면 null. */
export function normalizeMonth(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 6) return null;
  const month = Number(digits.slice(4, 6));
  if (month < 1 || month > 12) return null;
  return digits;
}

/** YYYY-MM-DD, YYYYMMDD, YYYYMMDDHHMM → 숫자 문자열. 형식이 틀리면 null. */
export function normalizeDate(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 8 && digits.length !== 12) return null;
  return digits;
}
