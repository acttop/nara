import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanPageTitle,
  extractShareText,
  ftidToPlaceId,
  isCountryOnly,
  namesMatch,
  parseGoogleMapsUrl,
  roadKey,
  splitAddressName,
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

test("구글 지도 앱 공유 링크(?q=이름, 주소)에서 이름 추출", () => {
  const r = parseGoogleMapsUrl(
    "https://maps.google.com/maps?q=%EB%B0%A9%EB%A6%BC%EB%A9%94%EB%B0%80%EB%A7%89%EA%B5%AD%EC%88%98+%EB%B6%84%EC%A0%90,+%EA%B0%95%EC%9B%90%ED%8A%B9%EB%B3%84%EC%9E%90%EC%B9%98%EB%8F%84+%ED%8F%89%EC%B0%BD%EA%B5%B0&ftid=0x3561:0x9f&entry=gps&g_st=ic",
  );
  assert.equal(r.name, "방림메밀막국수 분점");
});

test("구글 지도 search 경로·좌표만 있는 q·place_id", () => {
  assert.equal(parseGoogleMapsUrl("https://www.google.com/maps/search/%EC%9A%B0%EB%9E%98%EC%98%A5/@37.5,127.0,17z").name, "우래옥");
  const ll = parseGoogleMapsUrl("https://maps.google.com/?q=37.6705,128.7068");
  assert.equal(ll.name, undefined);
  assert.deepEqual(ll.coords, { lat: 37.6705, lng: 128.7068 });
  assert.equal(parseGoogleMapsUrl("https://www.google.com/maps/search/?api=1&query=place_id:ChIJ123").name, undefined);
});

test("구글 지도 페이지 제목 '이름 · 주소'에서 이름만", () => {
  assert.equal(cleanPageTitle("방림메밀막국수 분점 · 강원특별자치도 평창군 봉평면"), "방림메밀막국수 분점");
  assert.equal(cleanPageTitle("우래옥 - Google 지도"), "우래옥");
});

test("구글 지도 HTML: ftid 뒤 이름, 지도 이미지 좌표", async () => {
  const { parseGoogleMapsHtml } = await import("./link.ts");
  const ftid = "0x35618b0028cb8f6b:0xa42827fe30712032";
  const html =
    `<meta content="Google 지도" property="og:title"><meta content="https://maps.google.com/maps/api/staticmap?center=37.6842%2C128.7186&amp;zoom=17" property="og:image">` +
    `<script>window.APP_INITIALIZATION_STATE=[[\\"${ftid}\\",\\"\\u003d\\",\\"난다나 카페\\",[1,2]]]</script>`;
  const r = parseGoogleMapsHtml(html, ftid);
  assert.equal(r.name, "난다나 카페");
  assert.deepEqual(r.coords, { lat: 37.6842, lng: 128.7186 });
});

test("구글 지도 HTML: itemprop name 우선", async () => {
  const { parseGoogleMapsHtml } = await import("./link.ts");
  assert.equal(parseGoogleMapsHtml(`<meta content="방림메밀막국수 분점 · 강원 평창군" itemprop="name">`).name, "방림메밀막국수 분점");
});

test("검색어에서 앞/뒤 주소를 떼어 이름만 남김", () => {
  assert.deepEqual(splitAddressName("경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기"), {
    name: "청담동꿀꽈배기",
    address: "경기도 구리시 동구릉로85번길 11",
  });
  assert.deepEqual(splitAddressName("만선호프 서울 중구 을지로13길 19"), { name: "만선호프", address: "서울 중구 을지로13길 19" });
  assert.deepEqual(splitAddressName("을지로 노가리골목 만선호프"), { name: "을지로 노가리골목 만선호프", address: "" });
  assert.deepEqual(splitAddressName("서울 갈비"), { name: "서울 갈비", address: "" });
  assert.equal(roadKey("경기도 구리시 동구릉로85번길 11"), "동구릉로85번길11");
});

test("시·도 이름으로 시작하는 가게 이름은 주소로 오인하지 않음", () => {
  assert.deepEqual(splitAddressName("경기떡볶이 1호점"), { name: "경기떡볶이 1호점", address: "" });
});

test("splitRegionName: 지역 뒤 도로·동도 떼기", async () => {
  const { splitRegionName } = await import("./link.ts");
  assert.deepEqual(splitRegionName("서울특별시 종로구 계동길 북촌 한옥마을"), { name: "북촌 한옥마을", region: "종로" });
  assert.deepEqual(splitRegionName("춘천시 남이섬"), { name: "남이섬", region: "춘천" });
  // 지역이 없으면 '을지로' 같은 말도 그대로 (가게 이름일 수 있음)
  assert.deepEqual(splitRegionName("을지로 만선호프"), { name: "을지로 만선호프", region: "" });
});

test("단축어가 붙인 g_st 꼬리 떼기 (구글 링크가 '(null'에서 잘리던 문제)", async () => {
  const { extractShareText } = await import("./link.ts");
  assert.equal(
    extractShareText("https://maps.app.goo.gl/CyASxVvH4xynxpQR7?g_st=com.apple.shortcuts.Run-Workflow.(null)").url,
    "https://maps.app.goo.gl/CyASxVvH4xynxpQR7",
  );
  assert.equal(extractShareText("https://maps.app.goo.gl/abc?x=1&g_st=ic").url, "https://maps.app.goo.gl/abc?x=1");
});

test("주소처럼 보이는 제목은 뒤로: '베트남 Đà Nẵng' 대신 'Hội An Spa'", async () => {
  const { nameCandidates } = await import("./link.ts");
  assert.deepEqual(nameCandidates("베트남 Đà Nẵng", ["Hội An Spa"]), ["Hội An Spa", "베트남 Đà Nẵng"]);
  assert.deepEqual(nameCandidates("United States", []), []); // 나라 이름만 있으면 이름 아님
  assert.deepEqual(nameCandidates("만선호프", ["만선호프", "서울 중구 을지로13길 19"]), ["만선호프", "서울 중구 을지로13길 19"]);
});

test("구글 ?q=가 해외 주소부터 오면 전체를 검색어로", async () => {
  const { parseGoogleMapsUrl } = await import("./link.ts");
  const u = "https://maps.google.com/maps?q=" + encodeURIComponent("베트남 Đà Nẵng, Ngũ Hành Sơn, Hội An Spa") + "&ftid=0x1:0x2";
  assert.equal(parseGoogleMapsUrl(u).name, "베트남 Đà Nẵng, Ngũ Hành Sơn, Hội An Spa");
  const k = "https://maps.google.com/maps?q=" + encodeURIComponent("만선호프, 서울 중구 을지로13길 19");
  assert.equal(parseGoogleMapsUrl(k).name, "만선호프");
});

test("구글 ftid → 장소 ID (ChIJ…)", () => {
  assert.equal(ftidToPlaceId("0x89c25855c6480299:0x55194ec5a1ae072e"), "ChIJmQJIxlVYwokRLgeuocVOGVU");
  assert.equal(ftidToPlaceId("0x357b594dc7c7cec5:0x939f97ac3e14a35f"), "ChIJxc7Hx01ZezURX6MUPqyXn5M");
  assert.equal(ftidToPlaceId("abc"), null);
});

test("나라 이름만 있는 제목은 이름 후보에서 뺌", () => {
  assert.equal(isCountryOnly("United States"), true);
  assert.equal(isCountryOnly("미국"), true);
  assert.equal(isCountryOnly("베트남 Đà Nẵng"), false);
  assert.equal(isCountryOnly("고기리막국수"), false);
});

test("주소만 있는 검색어 판별", async () => {
  const { isAddressOnly } = await import("./link.ts");
  assert.equal(isAddressOnly("경기도 용인시 동천동 동천로448번길 37"), true);
  assert.equal(isAddressOnly("경기도 용인시 동천동 동천로448번길 37 예송원 간장게장"), false);
  assert.equal(isAddressOnly("춘천시 남이섬"), false);
});
