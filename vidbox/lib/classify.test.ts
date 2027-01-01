import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyFolder, planAutoOrganize } from "./classify.ts";
import { addFavorite, emptyLibrary } from "./library.ts";

test("카테고리 키워드로 분류", () => {
  assert.equal(classifyFolder({ title: "김치찌개 끓이는 법 레시피" }), "요리");
  assert.equal(classifyFolder({ title: "아이유 신곡 뮤직비디오" }), "음악");
  assert.equal(classifyFolder({ title: "오늘의 속보 뉴스 브리핑" }), "뉴스·시사");
  assert.equal(classifyFolder({ title: "손흥민 골 장면 축구 하이라이트 경기" }), "스포츠");
  assert.equal(classifyFolder({ title: "오사카 여행 일정표와 숙소 추천" }), "여행");
  assert.equal(classifyFolder({ title: "마인크래프트 보스전 공략" }), "게임");
  assert.equal(classifyFolder({ title: "영화 예고편 trailer" }), "영화·드라마");
});

test("단서 없으면 폴더 없이 둠 (기타 폴더 강제 생성 없음)", () => {
  assert.equal(classifyFolder({ title: "산책 브이로그" }), null);
  assert.equal(classifyFolder({ title: "https://youtu.be/abc" }), null);
  assert.equal(classifyFolder({ title: "" }), null);
});

test("기존 폴더 이름이 제목에 있으면 그 폴더 우선", () => {
  assert.equal(classifyFolder({ title: "주말 캠핑 장비 정리" }, ["캠핑", "요리"]), "캠핑");
  // 카테고리와 같은 뜻의 기존 폴더가 있으면 새 폴더를 만들지 않고 그 이름 사용
  assert.equal(classifyFolder({ title: "파스타 레시피" }, ["레시피"]), "레시피");
});

test("잠긴 폴더에는 자동 분류로 넣지 않음", () => {
  assert.equal(classifyFolder({ title: "캠핑 요리 레시피" }, ["캠핑"], ["캠핑"]), "요리");
});

test("자동 정리 계획: 폴더 없는 항목만, 미리보기 개수", () => {
  const favs = [
    { key: "a", title: "김치찌개 레시피", folder: "" },
    { key: "b", title: "파스타 요리", folder: "" },
    { key: "c", title: "신곡 뮤직비디오", folder: "내 폴더" },
    { key: "d", title: "비밀 영상", folder: "비밀" },
    { key: "e", title: "제목만 있는 영상", folder: "" },
  ];
  const plan = planAutoOrganize(favs, ["내 폴더", "비밀"], ["비밀"]);
  assert.deepEqual([...plan.assignments.entries()], [["a", "요리"], ["b", "요리"]]);
  assert.deepEqual(plan.counts, [{ folder: "요리", count: 2, isNew: true }]);
  assert.equal(plan.unclassified, 1);
});

test("새 저장 시 폴더 없으면 자동 분류, 직접 고른 폴더는 유지", () => {
  const base = { provider: "youtube" as const, start: 0 };
  let lib = addFavorite(emptyLibrary(), { ...base, key: "youtube:1", url: "https://youtu.be/1", title: "된장찌개 레시피" });
  assert.equal(lib.favorites[0].folder, "요리");
  assert.deepEqual(lib.folders, ["요리"]);

  lib = addFavorite(lib, { ...base, key: "youtube:2", url: "https://youtu.be/2", title: "된장찌개 레시피 2", folder: "엄마 요리" });
  assert.equal(lib.favorites[0].folder, "엄마 요리");

  // 단서 없는 제목은 폴더 없이 저장
  lib = addFavorite(lib, { ...base, key: "youtube:3", url: "https://youtu.be/3", title: "그냥 영상" });
  assert.equal(lib.favorites[0].folder, "");
});
