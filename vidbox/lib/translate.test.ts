import { test } from "node:test";
import assert from "node:assert/strict";
import { needsTranslation, parseTranslateResponse, translateToKorean } from "./translate.ts";

test("한국어면 번역 불필요, 외국어면 필요", () => {
  assert.equal(needsTranslation("양배추 토스트를 더 빠르게 만드는 꿀팁"), false);
  assert.equal(needsTranslation("Áo hai dây nữ kiểu có nút xinh xỉu"), true);
  assert.equal(needsTranslation("青花仕女 陶瓷 陶藝 雕塑"), true);
  assert.equal(needsTranslation("Simple Household Hacks"), true);
  assert.equal(needsTranslation("12345 !!!"), false);
  assert.equal(needsTranslation(""), false);
});

test("gtx 응답 파싱", () => {
  const json = [[["단추가 예쁜 여성용 셔츠", "Áo hai dây", null, null, 3]], null, "vi"];
  assert.deepEqual(parseTranslateResponse(json), { text: "단추가 예쁜 여성용 셔츠", lang: "vi" });
  assert.equal(parseTranslateResponse(null), null);
  assert.equal(parseTranslateResponse([[]]), null);
});

test("번역 성공/실패 시 원문 유지", async () => {
  const okFetch = async () =>
    new Response(JSON.stringify([[["번역된 제목", "orig"]], null, "en"]), { status: 200 });
  const ok = await translateToKorean("Original title here", okFetch as typeof fetch);
  assert.deepEqual(ok, { text: "번역된 제목", translated: true, lang: "en" });

  const failFetch = async () => new Response("no", { status: 429 });
  const fail = await translateToKorean("Original title here", failFetch as typeof fetch);
  assert.deepEqual(fail, { text: "Original title here", translated: false, lang: null });

  const ko = await translateToKorean("이미 한국어 제목", failFetch as typeof fetch);
  assert.deepEqual(ko, { text: "이미 한국어 제목", translated: false, lang: null });
});
