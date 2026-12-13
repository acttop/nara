import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSaveBody, sanitizeInboxItem } from "./inbox.ts";

test("단축어 본문 읽기: JSON·양식·텍스트", () => {
  assert.deepEqual(
    parseSaveBody("application/json", JSON.stringify({ url: "https://youtu.be/dQw4w9WgXcQ", folder: " 요리 ", note: "7분부터" })),
    { text: "https://youtu.be/dQw4w9WgXcQ", folder: "요리", note: "7분부터", key: "" },
  );
  const f = parseSaveBody("application/x-www-form-urlencoded", "url=https%3A%2F%2Fyoutu.be%2Fx&key=abc");
  assert.equal(f.text, "https://youtu.be/x");
  assert.equal(f.key, "abc");
  assert.equal(parseSaveBody("text/plain", "이거 봐 https://youtu.be/x").text, "이거 봐 https://youtu.be/x");
  assert.equal(parseSaveBody("application/json", "{깨진").text, "{깨진");
});

test("보관함 항목 검사", () => {
  assert.equal(sanitizeInboxItem({ key: "k", url: "javascript:1" }), null);
  const it = sanitizeInboxItem({ key: "youtube:x", url: "https://youtu.be/x", thumb: "http://a", start: -3, folder: "요리" })!;
  assert.equal(it.thumb, undefined);
  assert.equal(it.start, 0);
  assert.equal(it.title, "https://youtu.be/x");
});
