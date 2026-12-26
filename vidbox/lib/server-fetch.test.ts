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
