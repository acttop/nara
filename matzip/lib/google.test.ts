import { test } from "node:test";
import assert from "node:assert/strict";
import { googleErrorHint } from "./googleError.ts";

const body = (status: string, message: string) => JSON.stringify({ error: { status, message } });

test("Google 오류 → 한국어 조치 안내", () => {
  assert.match(
    googleErrorHint(403, body("PERMISSION_DENIED", "Places API (New) has not been used in project 123 before or it is disabled.")),
    /^Places API \(New\)가 사용 설정되지 않았습니다.*\[403 PERMISSION_DENIED\]/,
  );
  assert.match(googleErrorHint(400, body("INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.")), /^API 키가 올바르지 않습니다/);
  assert.match(
    googleErrorHint(403, body("PERMISSION_DENIED", "Requests to this API places.googleapis.com method google.maps.places.v1.Places.SearchText are blocked.")),
    /^API 키 제한에/,
  );
  assert.match(googleErrorHint(403, body("PERMISSION_DENIED", "This API method requires billing to be enabled.")), /결제 계정/);
  assert.ok(!googleErrorHint(400, "key=AIzaSyA1234567890abcdefghijk").includes("1234567890"));
});
