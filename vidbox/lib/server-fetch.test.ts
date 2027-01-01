import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOgTags } from "./server-fetch.ts";
import { isPlaceholderTitle } from "./library.ts";

test("페이지 og 태그 → 원래 주소·제목·썸네일 (Facebook 릴스 미리보기)", () => {
  const html = `<html><head>
<meta property="og:url" content="https://www.facebook.com/reel/1234567890123456/" />
<meta property="og:title" content="오늘의 요리 &amp; 레시피 | Facebook" />
<meta content="https://scontent-ssn1-1.xx.fbcdn.net/v/t15.jpg?a=1&amp;b=2" property="og:image" />
</head>`;
  assert.deepEqual(parseOgTags(html), {
    url: "https://www.facebook.com/reel/1234567890123456/",
    title: "오늘의 요리 & 레시피 | Facebook",
    desc: null,
    thumb: "https://scontent-ssn1-1.xx.fbcdn.net/v/t15.jpg?a=1&b=2",
  });
  // https가 아닌 값·태그 없음은 버림
  assert.deepEqual(parseOgTags(`<meta property="og:image" content="javascript:alert(1)">`), { url: null, title: null, desc: null, thumb: null });
});

test("임시 제목은 진짜 제목으로 바뀔 수 있음", () => {
  assert.equal(isPlaceholderTitle("Facebook 릴스"), true);
  assert.equal(isPlaceholderTitle("Instagram 릴스 DAbC123"), true);
  assert.equal(isPlaceholderTitle("Threads 게시물"), true);
  assert.equal(isPlaceholderTitle("오늘의 요리"), false);
});

import { parsePageMeta, isPrivateIp, isPublicWebUrl } from "./server-fetch.ts";

test("웹 글 메타데이터: og → twitter → title/meta description 순", () => {
  const html = `<html><head><title>문서 제목 | 사이트</title>
<meta name="description" content="메타 설명">
<meta property="og:title" content="에이전트가 코드를 리뷰하면, 동료는 무엇을 리뷰할까?">
<meta property="og:description" content="AI 에이전트 시대의 코드 리뷰 이야기">
<meta property="og:image" content="https://example.com/a.png"></head>`;
  const m = parsePageMeta(html);
  assert.equal(m.title, "에이전트가 코드를 리뷰하면, 동료는 무엇을 리뷰할까?");
  assert.equal(m.desc, "AI 에이전트 시대의 코드 리뷰 이야기");
  assert.equal(m.thumb, "https://example.com/a.png");
  const m2 = parsePageMeta(`<title>제목만 있음</title><meta name="twitter:description" content="트위터 설명">`);
  assert.equal(m2.title, "제목만 있음");
  assert.equal(m2.desc, "트위터 설명");
});

test("SSRF 방어: 사설·로컬 주소 차단", async () => {
  assert.equal(isPrivateIp("127.0.0.1"), true);
  assert.equal(isPrivateIp("192.168.0.1"), true);
  assert.equal(isPrivateIp("10.0.0.5"), true);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(await isPublicWebUrl("http://localhost/admin"), false);
  assert.equal(await isPublicWebUrl("http://192.168.1.1/"), false);
  assert.equal(await isPublicWebUrl("https://user:pass@example.com/"), false);
  assert.equal(await isPublicWebUrl("https://example.com:8080/"), false);
  assert.equal(await isPublicWebUrl("file:///etc/passwd"), false);
});
