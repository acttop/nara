import { test } from "node:test";
import assert from "node:assert/strict";
import { canCheckAvailability, judgeHttpStatus, judgeOembedStatus, unknownAvailability } from "./availability.ts";

test("oEmbed 판별: 404 삭제, 401/403 비공개·외부 재생 차단만 이용 불가", () => {
  assert.equal(judgeOembedStatus(200).state, "ok");
  assert.equal(judgeOembedStatus(404).state, "unavailable");
  assert.equal(judgeOembedStatus(401).state, "unavailable");
  assert.equal(judgeOembedStatus(403).state, "unavailable");
  // 애매한 응답은 오판하지 않음
  assert.equal(judgeOembedStatus(500).state, "unknown");
  assert.equal(judgeOembedStatus(429).state, "unknown");
  assert.equal(judgeOembedStatus(null).state, "unknown");
});

test("웹 링크 판별: 404/410만 이용 불가, 봇 차단 403은 확인 불가", () => {
  assert.equal(judgeHttpStatus(200).state, "ok");
  assert.equal(judgeHttpStatus(301).state, "ok");
  assert.equal(judgeHttpStatus(404).state, "unavailable");
  assert.equal(judgeHttpStatus(410).state, "unavailable");
  assert.equal(judgeHttpStatus(403).state, "unknown");
  assert.equal(judgeHttpStatus(503).state, "unknown");
  assert.equal(judgeHttpStatus(null).state, "unknown");
});

test("확인 가능한 플랫폼: oEmbed 3곳 + 웹·파일만. Facebook 등은 확인 불가", () => {
  assert.equal(canCheckAvailability("youtube"), true);
  assert.equal(canCheckAvailability("vimeo"), true);
  assert.equal(canCheckAvailability("dailymotion"), true);
  assert.equal(canCheckAvailability("web"), true);
  assert.equal(canCheckAvailability("file"), true);
  for (const p of ["facebook", "instagram", "threads", "tiktok", "twitch", "navertv", "bilibili", "soop"] as const) {
    assert.equal(canCheckAvailability(p), false, p);
    assert.equal(unknownAvailability(p).state, "unknown", p);
  }
});
