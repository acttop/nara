import { test } from "node:test";
import assert from "node:assert/strict";
import { findDuplicates, findSame, isSamePlace, mergePlaces, newSavedPlace } from "./place.ts";
import type { PlaceCandidate, SavedPlace } from "./types.ts";

const cand = (kakaoId: string, name: string, lat: number, lng: number, gid?: string): PlaceCandidate => ({
  kakaoId, name, lat, lng, category: "", categoryPath: "", address: "", roadAddress: "", phone: "", kakaoUrl: "",
  info: gid ? ({ googlePlaceId: gid, googleName: name, weekdayText: [], periods: [], fetchedAt: "" }) : null,
});

test("카카오·Google로 각각 찾은 같은 가게는 같은 곳", () => {
  const kakao = cand("123", "고기리막국수", 37.3601, 127.0702);
  const google = cand("g:ChIJabc", "고기리 막국수", 37.3602, 127.0703);
  assert.equal(isSamePlace(kakao, google), true);
  // Google 장소 id가 같으면 이름이 달라도 같은 곳
  assert.equal(isSamePlace(cand("1", "예송원 카페", 37, 127, "ChIJx"), cand("g:ChIJx", "예송원 간장게장", 37.01, 127)), true);
  // 이름이 같아도 멀면 다른 곳 (체인점)
  assert.equal(isSamePlace(cand("1", "스타벅스", 37.36, 127.07), cand("2", "스타벅스", 37.37, 127.07)), false);
});

test("저장 목록에서 같은 곳 찾기 → 중복 저장 방지", () => {
  const saved = [newSavedPlace(cand("g:ChIJabc", "고기리막국수", 37.3602, 127.0703))];
  assert.equal(findSame(saved, cand("123", "고기리막국수", 37.3601, 127.0702))?.id, saved[0].id);
  assert.equal(findSame(saved, cand("999", "능라도 본점", 37.36, 127.07)), undefined);
});

test("중복 합치기: 내 정보가 많은 기록을 남기고 빈 칸은 채움", () => {
  const a: SavedPlace = { ...newSavedPlace(cand("1", "고기리금잔디", 37.36, 127.07)), myRating: 4, createdAt: "2026-12-01" };
  const b: SavedPlace = {
    ...newSavedPlace(cand("g:x", "고기리금잔디", 37.3601, 127.0701)),
    kind: "한식", memo: "웨이팅 있음", links: ["https://maps.app.goo.gl/x"], createdAt: "2026-12-12",
  };
  const other = newSavedPlace(cand("9", "능라도 본점", 37.4, 127.1));
  const groups = findDuplicates([a, b, other]);
  assert.equal(groups.length, 1);
  const { keep, remove } = mergePlaces(groups[0]);
  assert.equal(keep.myRating, 4);
  assert.equal(keep.kind, "한식");
  assert.equal(keep.memo, "웨이팅 있음");
  assert.deepEqual(keep.links, ["https://maps.app.goo.gl/x"]);
  assert.equal(keep.createdAt, "2026-12-01");
  assert.equal(remove.length, 1);
});
