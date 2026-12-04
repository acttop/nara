import { test } from "node:test";
import assert from "node:assert/strict";
import { openStatus, seoulMinuteOfWeek, todayWeekdayTextIndex } from "./hours.ts";
import type { OpeningPeriod } from "./types.ts";

// 2026-12-08(화) 기준. KST = UTC+9
const kst = (iso: string) => new Date(`${iso}+09:00`);

// 월~토 11:00~15:00, 17:00~21:00 (브레이크타임 있는 가게), 일요일 휴무
const lunchDinner: OpeningPeriod[] = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  { open: { day: d, hour: 11, minute: 0 }, close: { day: d, hour: 15, minute: 0 } },
  { open: { day: d, hour: 17, minute: 0 }, close: { day: d, hour: 21, minute: 0 } },
]);

test("한국 시간 기준 요일/시각 계산", () => {
  assert.equal(seoulMinuteOfWeek(kst("2026-12-08T13:05:00")), 2 * 1440 + 13 * 60 + 5);
  assert.equal(todayWeekdayTextIndex(kst("2026-12-08T13:05:00")), 1); // 화요일
});

test("영업 중", () => {
  const s = openStatus(lunchDinner, kst("2026-12-08T12:00:00"));
  assert.equal(s.state, "open");
  assert.equal(s.detail, "15:00 영업 종료");
});

test("마감 60분 이내면 곧 마감", () => {
  const s = openStatus(lunchDinner, kst("2026-12-08T20:30:00"));
  assert.equal(s.state, "closing");
  assert.equal(s.label, "곧 마감 (30분 남음)");
});

test("브레이크타임", () => {
  const s = openStatus(lunchDinner, kst("2026-12-08T16:00:00"));
  assert.deepEqual(s, { state: "closed", label: "브레이크타임", detail: "17:00 영업 시작" });
});

test("영업 종료 후 다음날 오픈 안내", () => {
  const s = openStatus(lunchDinner, kst("2026-12-08T22:00:00"));
  assert.equal(s.state, "closed");
  assert.equal(s.detail, "내일 11:00 영업 시작");
});

test("일요일 휴무 → 월요일 오픈", () => {
  const s = openStatus(lunchDinner, kst("2026-12-06T22:00:00")); // 토 22시 (12-05가 토)
  assert.equal(s.state, "closed");
  const sun = openStatus(lunchDinner, kst("2026-12-06T12:00:00")); // 일 12시
  assert.equal(sun.detail, "내일 11:00 영업 시작");
});

test("자정 넘는 영업 (18:00~02:00)", () => {
  const late: OpeningPeriod[] = [
    { open: { day: 6, hour: 18, minute: 0 }, close: { day: 0, hour: 2, minute: 0 } },
  ];
  const s = openStatus(late, kst("2026-12-06T00:30:00")); // 일요일 00:30
  assert.equal(s.state, "open");
  assert.equal(s.detail, "02:00 영업 종료");
});

test("24시간 영업과 정보 없음", () => {
  assert.equal(openStatus([{ open: { day: 0, hour: 0, minute: 0 } }]).label, "24시간 영업");
  assert.equal(openStatus([]).state, "unknown");
  assert.equal(openStatus(undefined).state, "unknown");
});

test("해외 식당은 현지 시간 기준 (뉴욕 UTC-5)", () => {
  // 한국 2026-12-08(화) 12:00 = 뉴욕 2026-12-07(월) 22:00 → 월요일 21시 마감 가게는 영업 종료
  const now = kst("2026-12-08T12:00:00");
  const ny = openStatus(lunchDinner, now, -300);
  assert.equal(ny.state, "closed");
  assert.equal(ny.detail, "내일 11:00 영업 시작");
  // 같은 시각, 한국 기준이면 영업 중
  assert.equal(openStatus(lunchDinner, now).state, "open");
  assert.equal(todayWeekdayTextIndex(now, -300), 0); // 뉴욕은 월요일
});

test("도쿄(UTC+9)는 서울과 동일", () => {
  const now = kst("2026-12-08T16:00:00");
  assert.deepEqual(openStatus(lunchDinner, now, 540), openStatus(lunchDinner, now));
});
