import { test } from "node:test";
import assert from "node:assert/strict";
import { kakaoMenuUrl, naverMenuUrl } from "./menuLinks.ts";

test("카카오 메뉴 링크", () => {
  assert.equal(kakaoMenuUrl({ kakaoId: "8212345", kakaoUrl: "http://place.map.kakao.com/8212345" }), "https://place.map.kakao.com/8212345#menuInfo");
  assert.equal(kakaoMenuUrl({ kakaoId: "mock-1", kakaoUrl: "http://place.map.kakao.com/" }), "https://place.map.kakao.com/");
});

test("네이버 메뉴 검색 링크", () => {
  const url = naverMenuUrl({ name: "만선호프", roadAddress: "서울 중구 을지로13길 19", address: "" });
  assert.equal(decodeURIComponent(url), "https://map.naver.com/p/search/만선호프 서울 중구 을지로13길");
});
