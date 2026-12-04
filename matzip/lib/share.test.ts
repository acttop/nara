import { test } from "node:test";
import assert from "node:assert/strict";
import { buildShareText } from "./share.ts";

const a = { name: "만선호프", category: "호프", roadAddress: "서울 중구 을지로13길 19", address: "", kakaoId: "123", kakaoUrl: "" };
const b = { name: "우래옥", category: "냉면", roadAddress: "", address: "서울 중구 주교동 118-1", kakaoId: "mock-2", kakaoUrl: "" };

test("한 곳 공유", () => {
  assert.equal(buildShareText([a]), "만선호프 (호프)\n📍 서울 중구 을지로13길 19\n🗺 https://place.map.kakao.com/123");
});

test("여러 곳 공유: 제목·번호, 지번 주소 대체, ID 없으면 검색 링크", () => {
  const t = buildShareText([a, b]);
  assert.ok(t.startsWith("[나의 맛집] 2곳\n\n1. 만선호프 (호프)"));
  assert.ok(t.includes("2. 우래옥 (냉면)\n📍 서울 중구 주교동 118-1\n🗺 https://map.kakao.com/?q=%EC%9A%B0%EB%9E%98%EC%98%A5"));
});
