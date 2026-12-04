import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanPageTitle,
  extractShareText,
  namesMatch,
  parseGoogleMapsUrl,
  trustedSource,
} from "./link.ts";

test("네이버 지도 공유 텍스트에서 URL·힌트 분리", () => {
  const r = extractShareText(
    "[네이버 지도]\n만선호프\n서울 중구 을지로13길 19\nhttps://naver.me/5abcDEF",
  );
  assert.equal(r.url, "https://naver.me/5abcDEF");
  assert.deepEqual(r.hints, ["만선호프", "서울 중구 을지로13길 19"]);
});

test("신뢰 출처 판별", () => {
  assert.equal(trustedSource("https://naver.me/x"), "네이버 지도");
  assert.equal(trustedSource("https://place.map.kakao.com/12345"), "카카오맵");
  assert.equal(trustedSource("https://maps.app.goo.gl/abc"), "구글 지도");
  assert.equal(trustedSource("https://evil-naver.me.example.com/x"), null);
  assert.equal(trustedSource("http://169.254.169.254/latest"), null);
  assert.equal(trustedSource("file:///etc/passwd"), null);
});

test("구글 지도 URL에서 이름·좌표 추출", () => {
  const r = parseGoogleMapsUrl(
    "https://www.google.com/maps/place/%EB%AA%BD%ED%83%84/@37.5345,126.9727,17z/data=!3d37.53452!4d126.97281",
  );
  assert.equal(r.name, "몽탄");
  assert.deepEqual(r.coords, { lat: 37.53452, lng: 126.97281 });
});

test("페이지 제목 정리와 이름 매칭", () => {
  assert.equal(cleanPageTitle("만선호프 : 네이버"), "만선호프");
  assert.equal(cleanPageTitle("우래옥 | 카카오맵"), "우래옥");
  assert.ok(namesMatch("만선호프 을지로점", "만선 호프"));
  assert.ok(!namesMatch("우래옥", "평양면옥"));
});
