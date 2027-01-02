import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyLibrary, addFavorite, removeFavorite, removeFavorites, setFavoritesFolder, updateFavorite, addFolder, removeFolder,
  recordPlay, fillTitle, filterFavorites, normalizeLibrary, mergeLibrary, NO_FOLDER, HISTORY_MAX,
} from "./library.ts";

const yt = { key: "youtube:AAAAAAAAAAA", provider: "youtube" as const, url: "https://www.youtube.com/watch?v=AAAAAAAAAAA", title: "https://www.youtube.com/watch?v=AAAAAAAAAAA", start: 0 };
const vm = { key: "vimeo:1234567", provider: "vimeo" as const, url: "https://vimeo.com/1234567", title: "산책 브이로그", start: 30 };

test("즐겨찾기 추가·중복·삭제", () => {
  let lib = addFavorite(emptyLibrary(), { ...yt, folder: "요리" }, 1000);
  lib = addFavorite(lib, vm, 2000);
  assert.equal(lib.favorites.length, 2);
  assert.deepEqual(lib.folders, ["요리"]);
  // 같은 영상 다시 추가 → 개수 그대로, 주소였던 제목은 실제 제목으로 보강
  lib = addFavorite(lib, { ...yt, title: "김치찌개 끓이는 법" }, 3000);
  assert.equal(lib.favorites.length, 2);
  assert.equal(lib.favorites.find((f) => f.key === yt.key)!.title, "김치찌개 끓이는 법");
  lib = removeFavorite(lib, vm.key);
  assert.equal(lib.favorites.length, 1);
});

test("폴더 삭제는 영상을 지우지 않음", () => {
  let lib = addFavorite(emptyLibrary(), { ...yt, folder: "요리" });
  lib = addFolder(lib, "운동");
  lib = removeFolder(lib, "요리");
  assert.deepEqual(lib.folders, ["운동"]);
  assert.equal(lib.favorites[0].folder, "");
});

test("재생 기록: 맨 앞으로, 최대 개수, 즐겨찾기 재생 횟수", () => {
  let lib = addFavorite(emptyLibrary(), vm, 1);
  for (let i = 0; i < HISTORY_MAX + 5; i++) {
    lib = recordPlay(lib, { key: `web:${i}`, provider: "web", url: `https://a.com/${i}`, title: `${i}` }, 10 + i);
  }
  lib = recordPlay(lib, { key: vm.key, provider: "vimeo", url: vm.url, title: vm.title }, 999);
  assert.equal(lib.history.length, HISTORY_MAX);
  assert.equal(lib.history[0].key, vm.key);
  assert.equal(lib.favorites[0].playCount, 1);
  assert.equal(lib.favorites[0].lastPlayedAt, 999);
});

test("제목 보강은 사용자가 고친 제목을 덮어쓰지 않음", () => {
  let lib = addFavorite(emptyLibrary(), yt);
  lib = fillTitle(lib, yt.key, "원래 제목");
  assert.equal(lib.favorites[0].title, "원래 제목");
  lib = updateFavorite(lib, yt.key, { title: "내가 고친 제목" });
  lib = fillTitle(lib, yt.key, "원래 제목");
  assert.equal(lib.favorites[0].title, "내가 고친 제목");
});

test("폴더·검색·정렬", () => {
  let lib = emptyLibrary();
  lib = addFavorite(lib, { ...yt, title: "김치찌개 레시피", folder: "요리" }, 1);
  lib = addFavorite(lib, { ...vm, title: "아침 스트레칭" }, 2);
  lib = updateFavorite(lib, vm.key, { note: "10분 루틴" });
  assert.deepEqual(filterFavorites(lib.favorites, { folder: "요리" }).map((f) => f.key), [yt.key]);
  assert.deepEqual(filterFavorites(lib.favorites, { folder: NO_FOLDER }).map((f) => f.key), [vm.key]);
  assert.deepEqual(filterFavorites(lib.favorites, { query: "10분" }).map((f) => f.key), [vm.key]);
  assert.deepEqual(filterFavorites(lib.favorites, { sort: "added" }).map((f) => f.key), [vm.key, yt.key]);
  assert.deepEqual(filterFavorites(lib.favorites, { sort: "title" }).map((f) => f.title), ["김치찌개 레시피", "아침 스트레칭"]);
});

test("백업 검사: 위험한 주소·잘못된 값 버림, 합치기", () => {
  const raw = {
    favorites: [
      { key: "a", url: "javascript:alert(1)", title: "x" },
      { key: "b", url: "https://b.com", title: "B", folder: "모음", thumb: "javascript:1", start: "9" },
      { key: "b", url: "https://b.com", title: "중복" },
    ],
    history: [{ key: "h", url: "https://h.com", title: "H", at: 5 }],
  };
  const lib = normalizeLibrary(raw);
  assert.equal(lib.favorites.length, 1);
  assert.equal(lib.favorites[0].thumb, undefined);
  assert.equal(lib.favorites[0].start, 0);
  assert.deepEqual(lib.folders, ["모음"]);
  const merged = mergeLibrary(addFavorite(emptyLibrary(), vm), lib);
  assert.equal(merged.favorites.length, 2);
  assert.equal(normalizeLibrary(null).favorites.length, 0);
});

test("목록 공유 글", async () => {
  const { shareListText } = await import("./library.ts");
  let lib = addFavorite(emptyLibrary(), { ...yt, title: "김치찌개 끓이는 법", folder: "요리" }, 1);
  lib = updateFavorite(lib, yt.key, { start: 90, note: "7분부터 양념 비율" });
  lib = addFavorite(lib, { ...vm, folder: "요리" }, 2);
  const text = shareListText(filterFavorites(lib.favorites, { folder: "요리", sort: "added" }).reverse(), {
    folder: "요리",
    toUrl: (f) => f.url,
    fmtTime: (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`,
  });
  assert.equal(
    text,
    "🎬 다시 볼 영상 · 📁 요리 (2개)\n\n1. 김치찌개 끓이는 법 (1:30부터)\nhttps://www.youtube.com/watch?v=AAAAAAAAAAA\n💬 7분부터 양념 비율\n\n2. 산책 브이로그 (0:30부터)\nhttps://vimeo.com/1234567",
  );
});

test("폴더 잠금: 잠긴 폴더 영상은 열기 전까지 즐겨찾기·최근 본 영상에서 숨김", async () => {
  const { setFolderLock, visibleLibrary } = await import("./library.ts");
  let lib = emptyLibrary();
  lib = addFavorite(lib, { key: "youtube:a", provider: "youtube", url: "https://youtu.be/a", title: "공개", folder: "요리", start: 0 }, 1);
  lib = addFavorite(lib, { key: "youtube:b", provider: "youtube", url: "https://youtu.be/b", title: "비밀 영상", folder: "비밀", start: 0 }, 2);
  lib = recordPlay(lib, { key: "youtube:b", provider: "youtube", url: "https://youtu.be/b", title: "비밀 영상" }, 3);
  lib = setFolderLock(lib, "비밀", true);
  const closed = visibleLibrary(lib, null);
  assert.deepEqual(closed.favorites.map((f) => f.title), ["공개"]);
  assert.equal(closed.history.length, 0);
  assert.equal(closed.hiddenCount, 1);
  assert.equal(visibleLibrary(lib, "비밀").favorites.length, 2); // 그 폴더를 연 동안만 보임
  assert.equal(visibleLibrary(lib, "요리").favorites.length, 1);
  // 저장했다 다시 읽어도 잠금 유지, 폴더를 지우면 잠금도 사라짐
  assert.deepEqual(normalizeLibrary(JSON.parse(JSON.stringify(lib))).locked, ["비밀"]);
  assert.deepEqual(removeFolder(lib, "비밀").locked, []);
  // 없는 폴더는 잠글 수 없음
  assert.equal(setFolderLock(lib, "없는폴더", true).locked?.includes("없는폴더"), false);
});

test("일괄 폴더 지정·삭제", () => {
  let lib = emptyLibrary();
  for (const [key, title] of [["a", "A"], ["b", "B"], ["c", "C"]] as const)
    lib = addFavorite(lib, { key, provider: "youtube", url: `https://youtu.be/${key}`, title, start: 0 });
  lib = setFavoritesFolder(lib, ["a", "b"], "요리");
  assert.deepEqual(lib.favorites.filter((f) => f.folder === "요리").map((f) => f.key).sort(), ["a", "b"]);
  assert.ok(lib.folders.includes("요리"));
  lib = setFavoritesFolder(lib, ["a"], "");
  assert.equal(lib.favorites.find((f) => f.key === "a")?.folder, "");
  lib = removeFavorites(lib, ["b", "c"]);
  assert.deepEqual(lib.favorites.map((f) => f.key), ["a"]);
  assert.equal(removeFavorites(lib, []), lib);
});

test("예전에 web으로 저장된 Threads 링크는 읽을 때 바로잡음", () => {
  const lib = normalizeLibrary({
    favorites: [
      { key: "web:https://www.threads.com/share/D8Kh7_btK", provider: "web", url: "https://www.threads.com/share/D8Kh7_btK", title: "threads.com · D8Kh7_btK" },
      { key: "web:https://example.com/v/1", provider: "web", url: "https://example.com/v/1", title: "예시" },
    ],
    history: [{ key: "web:https://www.threads.com/@a/post/AbCdEfGh", provider: "web", url: "https://www.threads.com/@a/post/AbCdEfGh", title: "x" }],
  });
  assert.equal(lib.favorites[0].provider, "threads");
  assert.equal(lib.favorites[0].key, "threads:share:D8Kh7_btK");
  assert.equal(lib.favorites[1].provider, "web");
  assert.equal(lib.history[0].key, "threads:AbCdEfGh");
});

import { isWeakTitle, proposeCleanup, applyCleanup } from "./library.ts";
import { classifyFolder } from "./classify.ts";

test("빈약한 제목 판별: 도메인·숫자/일반 제목만 교체 대상", () => {
  assert.equal(isWeakTitle("yozm.wishket.com · 4132", "https://yozm.wishket.com/magazine/detail/4132"), true);
  assert.equal(isWeakTitle("Facebook 릴스", "https://www.facebook.com/share/r/19njG25HVH/"), true);
  assert.equal(isWeakTitle("내가 고친 제목", "https://yozm.wishket.com/magazine/detail/4132"), false);
});

test("콘텐츠 정리 제안·적용: 제목/요약/폴더 채우고 사용자 값은 보존", () => {
  let lib = addFavorite(emptyLibrary(), {
    key: "web:https://yozm.wishket.com/magazine/detail/4132",
    provider: "web",
    url: "https://yozm.wishket.com/magazine/detail/4132",
    title: "yozm.wishket.com · 4132",
    start: 0,
  });
  const fav = lib.favorites[0];
  assert.equal(fav.folder, ""); // 단서 없어 분류 안 됨
  const proposal = proposeCleanup(lib, fav, {
    title: "에이전트가 코드를 리뷰하면, 동료는 무엇을 리뷰할까?",
    desc: "AI 에이전트 시대의 코드 리뷰 방식에 대한 글",
    thumb: null,
  });
  assert.ok(proposal);
  assert.equal(proposal.folder, "IT·개발");
  lib = applyCleanup(lib, [proposal]);
  assert.equal(lib.favorites[0].title, "에이전트가 코드를 리뷰하면, 동료는 무엇을 리뷰할까?");
  assert.match(lib.favorites[0].note, /코드 리뷰/);
  assert.equal(lib.favorites[0].folder, "IT·개발");
  // 사용자가 고친 제목·메모는 제안이 와도 덮어쓰지 않음
  const edited = { ...lib.favorites[0], title: "내 제목", note: "내 메모", folder: "" };
  const lib2 = { ...lib, favorites: [edited] };
  const p2 = proposeCleanup(lib2, edited, { title: "다른 제목", desc: "다른 요약", thumb: null });
  assert.equal(p2?.title, undefined);
  assert.equal(p2?.note, undefined);
  assert.equal(classifyFolder({ title: "에이전트가 코드를 리뷰하면" }, [], []), "IT·개발");
});

test("선택 정리: 제안에 든 항목만 바뀌고 선택 안 한 항목은 그대로", () => {
  let lib = addFavorite(emptyLibrary(), {
    key: "web:https://example.com/a",
    provider: "web",
    url: "https://example.com/a",
    title: "example.com · 1",
    start: 0,
  });
  lib = addFavorite(lib, {
    key: "web:https://example.com/b",
    provider: "web",
    url: "https://example.com/b",
    title: "example.com · 2",
    start: 0,
  });
  const picked = lib.favorites.find((f) => f.key.endsWith("/a"))!;
  const proposal = proposeCleanup(lib, picked, { title: "양배추 토스트 레시피", desc: "빠르게 만드는 법", thumb: null });
  assert.ok(proposal);
  const next = applyCleanup(lib, [proposal]);
  const a = next.favorites.find((f) => f.key.endsWith("/a"))!;
  const b = next.favorites.find((f) => f.key.endsWith("/b"))!;
  assert.equal(a.title, "양배추 토스트 레시피");
  assert.equal(b.title, "example.com · 2");
  assert.equal(b.note, "");
  assert.equal(b.folder, "");
});

import { markAvailability } from "./library.ts";

test("이용 불가 표시·해제·백업 유지, 정리 제안 제외", () => {
  let lib = addFavorite(emptyLibrary(), { ...yt, title: "김치찌개", folder: "" }, 1000);
  lib = markAvailability(lib, new Map([[yt.key, { reason: "삭제됐어요", checkedAt: 2000 }]]));
  assert.equal(lib.favorites[0].unavail?.reason, "삭제됐어요");
  // 이용 불가 항목은 콘텐츠 정리 제안 대상이 아님
  assert.equal(proposeCleanup(lib, lib.favorites[0], { title: "새 제목", desc: "요약" }), null);
  // 백업 왕복에서도 표시 유지
  const restored = normalizeLibrary(JSON.parse(JSON.stringify(lib)));
  assert.equal(restored.favorites[0].unavail?.checkedAt, 2000);
  // 다시 살아나면 표시 해제
  lib = markAvailability(lib, new Map([[yt.key, null]]));
  assert.equal(lib.favorites[0].unavail, undefined);
});
