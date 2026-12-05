import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf } from "./kind.ts";

const k = (categoryPath: string, kind?: string) => kindOf({ categoryPath, category: categoryPath.split(" > ").pop()!, kind });

test("Google 분류 이름을 카카오식 종류로 합침", () => {
  assert.equal(k("한식당"), "한식");
  assert.equal(k("일식당"), "일식");
  assert.equal(k("초밥 전문점"), "일식");
  assert.equal(k("이탈리아 음식점"), "양식");
  assert.equal(k("커피숍"), "카페");
  assert.equal(k("베이커리"), "간식");
  assert.equal(k("음식점"), "음식점");
});

test("카카오 분류와 직접 고른 종류는 그대로", () => {
  assert.equal(k("음식점 > 한식 > 국밥"), "한식");
  assert.equal(k("음식점 > 치킨 > BBQ"), "치킨");
  assert.equal(k("음식점 > 카페 > 커피전문점"), "카페");
  assert.equal(k("한식당", "국밥"), "국밥");
});

test("카카오 두 번째 칸은 정리하지 않음", () => {
  assert.equal(k("음식점 > 패스트푸드 > 맥도날드"), "패스트푸드");
});
