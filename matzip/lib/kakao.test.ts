import { test } from "node:test";
import assert from "node:assert/strict";
import { kakaoErrorHint } from "./kakaoError.ts";

test("카카오 오류 → 한국어 조치 안내", () => {
  assert.match(
    kakaoErrorHint(403, JSON.stringify({ errorType: "NotAuthorizedError", message: "App(1234567) disabled OPEN_MAP_AND_LOCAL service." })),
    /^카카오맵 사용 설정이 꺼져 있습니다.*\[403 NotAuthorizedError\]/,
  );
  const wrongKey = kakaoErrorHint(401, JSON.stringify({ errorType: "AccessDeniedError", message: "wrong appKey(0123456789abcdef0123456789abcdef) format" }));
  assert.match(wrongKey, /^카카오 REST API 키가 올바르지 않습니다/);
  assert.ok(!wrongKey.includes("0123456789abcdef"));
});
