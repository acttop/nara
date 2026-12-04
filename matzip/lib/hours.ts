import type { OpeningPeriod } from "./types";

const WEEK = 7 * 24 * 60;
const DAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

const SEOUL_OFFSET = 540;

/**
 * 식당 현지 시간 기준 주중 분(minute-of-week). 일요일 00:00 = 0
 * utcOffsetMinutes: Google Places가 주는 장소별 UTC 시차(분). 예) 서울 540, 뉴욕 -300(겨울)
 */
export function localMinuteOfWeek(now: Date, utcOffsetMinutes: number = SEOUL_OFFSET): number {
  const t = new Date(now.getTime() + utcOffsetMinutes * 60_000);
  return t.getUTCDay() * 1440 + t.getUTCHours() * 60 + t.getUTCMinutes();
}

/** 한국 시간 기준 주중 분(minute-of-week). 일요일 00:00 = 0 */
export function seoulMinuteOfWeek(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = WEEKDAY_INDEX[get("weekday")] ?? 0;
  const hour = Number(get("hour")) % 24;
  return day * 1440 + hour * 60 + Number(get("minute"));
}

export type OpenState = "open" | "closing" | "closed" | "unknown";
export type OpenStatus = { state: OpenState; label: string; detail?: string };

function hhmm(mow: number): string {
  const m = ((mow % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** 기준 시각에서 target(주중 분)까지 날짜 차이를 "오늘/내일/수요일"로 표기 */
function dayLabel(nowMow: number, targetMow: number): string {
  const nowDay = Math.floor(nowMow / 1440);
  const tgt = ((targetMow % WEEK) + WEEK) % WEEK;
  const diff = (Math.floor(tgt / 1440) - nowDay + 7) % 7;
  if (diff === 0 && tgt >= nowMow) return "";
  if (diff === 1) return "내일 ";
  return `${DAY_KO[Math.floor(tgt / 1440)]}요일 `;
}

/**
 * Google 영업시간(periods)으로 지금 영업 여부를 계산한다.
 * 예) 평일 11:00~15:00, 17:00~21:00 가게를 화요일 16:00에 조회
 *     → { state: "closed", label: "브레이크타임", detail: "17:00 영업 시작" }
 */
export function openStatus(
  periods: OpeningPeriod[] | undefined | null,
  now: Date = new Date(),
  utcOffsetMinutes?: number,
): OpenStatus {
  if (!periods || periods.length === 0) {
    return { state: "unknown", label: "영업시간 정보 없음" };
  }
  // 24시간 영업: close 없이 일요일 00:00 open 하나만 존재
  if (periods.length === 1 && !periods[0].close) {
    return { state: "open", label: "24시간 영업" };
  }

  const nowMow = utcOffsetMinutes == null ? seoulMinuteOfWeek(now) : localMinuteOfWeek(now, utcOffsetMinutes);
  const ranges = periods
    .filter((p) => p.close)
    .map((p) => {
      const o = p.open.day * 1440 + p.open.hour * 60 + p.open.minute;
      let c = p.close!.day * 1440 + p.close!.hour * 60 + p.close!.minute;
      if (c <= o) c += WEEK; // 자정·주말을 넘기는 영업
      return { o, c };
    });

  for (const { o, c } of ranges) {
    for (const t of [nowMow, nowMow + WEEK]) {
      if (t >= o && t < c) {
        const left = c - t;
        const closeAt = nowMow + left;
        const detail = `${dayLabel(nowMow, closeAt)}${hhmm(closeAt)} 영업 종료`;
        return left <= 60
          ? { state: "closing", label: `곧 마감 (${left}분 남음)`, detail }
          : { state: "open", label: "영업 중", detail };
      }
    }
  }

  // 다음 영업 시작 시각
  let nextIn = Infinity;
  for (const { o } of ranges) {
    const d = (o - nowMow + WEEK) % WEEK;
    if (d > 0 && d < nextIn) nextIn = d;
  }
  if (!Number.isFinite(nextIn)) return { state: "closed", label: "영업 종료" };
  const openAt = nowMow + nextIn;
  const sameDay = Math.floor(openAt / 1440) === Math.floor(nowMow / 1440);
  const today = Math.floor(nowMow / 1440);
  const closedEarlierToday = ranges.some(
    (r) => Math.floor(r.o / 1440) === today && r.c % WEEK <= nowMow && r.o < nowMow,
  );
  return {
    state: "closed",
    label: sameDay && closedEarlierToday ? "브레이크타임" : "영업 전/종료",
    detail: `${dayLabel(nowMow, openAt)}${hhmm(openAt)} 영업 시작`,
  };
}

/** 오늘 요일(식당 현지 시간, 기본 한국)에 해당하는 weekdayText 인덱스 (Google은 월요일=0) */
export function todayWeekdayTextIndex(now: Date = new Date(), utcOffsetMinutes?: number): number {
  const mow = utcOffsetMinutes == null ? seoulMinuteOfWeek(now) : localMinuteOfWeek(now, utcOffsetMinutes);
  const day = Math.floor(mow / 1440); // 0=일
  return (day + 6) % 7;
}
