import { test } from "node:test";
import assert from "node:assert/strict";
import { explainPick, pickConfident } from "./autopick.ts";
import type { PlaceCandidate } from "./types.ts";

const c = (kakaoId: string, name: string, lat = 37.56, lng = 126.99) =>
  ({ kakaoId, name, lat, lng, category: "", categoryPath: "", address: "", roadAddress: "", phone: "", kakaoUrl: "" }) as PlaceCandidate;

test("카카오 링크의 장소 id가 후보에 있으면 그곳", () => {
  const r = pickConfident({ query: "아무거나", matchedId: "2", candidates: [c("1", "A"), c("2", "B")] });
  assert.equal(r?.kakaoId, "2");
});

test("이름이 똑같은 후보가 1곳이면 그곳 (띄어쓰기·기호 무시)", () => {
  const r = pickConfident({ query: "만선 호프", candidates: [c("1", "만선호프"), c("2", "만선호프 2호점")] });
  assert.equal(r?.kakaoId, "1");
});

test("같은 이름 여러 곳 + 좌표 없음 → 고르지 않음", () => {
  const r = pickConfident({ query: "스타벅스", candidates: [c("1", "스타벅스"), c("2", "스타벅스")] });
  assert.equal(r, null);
});

test("같은 이름 여러 곳 + 링크 좌표 → 500m 안 가장 가까운 곳", () => {
  const r = pickConfident({
    query: "스타벅스",
    coords: { lat: 37.5, lng: 127.0 },
    candidates: [c("1", "스타벅스", 37.56, 126.99), c("2", "스타벅스", 37.5005, 127.0)],
  });
  assert.equal(r?.kakaoId, "2");
});

test("이름이 일부만 맞고 후보가 여러 곳이면 고르지 않음", () => {
  const r = pickConfident({ query: "만선", candidates: [c("1", "만선호프"), c("2", "만선횟집")] });
  assert.equal(r, null);
});

test("후보가 없거나 검색어가 없으면 null", () => {
  assert.equal(pickConfident({ query: "만선호프", candidates: [] }), null);
  assert.equal(pickConfident({ query: "", candidates: [c("1", "만선호프")] }), null);
});

test("구글 공유: 주소가 앞에 붙은 검색어 + 후보 1곳 → 주소를 떼고 이름으로 저장", () => {
  const cand = { ...c("1", "청담동꿀꽈배기 구리점", 37.6, 127.13), roadAddress: "경기 구리시 동구릉로85번길 11" };
  const r = pickConfident({ query: "경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기", candidates: [cand] });
  assert.equal(r?.kakaoId, "1");
});

test("후보 1곳 + 이름 일치 + 링크 좌표가 200m~1km 사이여도 저장", () => {
  const r = pickConfident({
    query: "청담동꿀꽈배기",
    coords: { lat: 37.6, lng: 127.135 }, // 약 440m
    candidates: [c("1", "청담동꿀꽈배기", 37.6, 127.13)],
  });
  assert.equal(r?.kakaoId, "1");
});

test("후보 1곳이라도 링크 위치와 1km 넘게 떨어지면 이유와 함께 고르지 않음", () => {
  const out = explainPick({
    query: "청담동꿀꽈배기 구리",
    coords: { lat: 37.6, lng: 127.13 },
    candidates: [c("1", "청담동꿀꽈배기", 37.5, 127.0)],
  });
  assert.equal(out.pick, null);
  assert.match(out.reason, /km 떨어져/);
});

test("도로명 주소가 같은 후보가 있으면 여러 지점 중에서도 그곳", () => {
  const a = { ...c("1", "청담동꿀꽈배기 구리점"), roadAddress: "경기 구리시 동구릉로85번길 11" };
  const b = { ...c("2", "청담동꿀꽈배기 남양주점"), roadAddress: "경기 남양주시 경춘로 1" };
  const r = pickConfident({ query: "경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기", candidates: [b, a] });
  assert.equal(r?.kakaoId, "1");
});

test("이름이 전혀 다른 후보 1곳 → 고르지 않고 후보 이름을 이유로 알려 줌", () => {
  const out = explainPick({ query: "청담동꿀꽈배기", candidates: [c("1", "구리 꽈배기나라")] });
  assert.equal(out.pick, null);
  assert.match(out.reason, /구리 꽈배기나라/);
});

test("지역이 앞에 붙은 검색어: '춘천시 남이섬' → 남이섬 (2026-12-12 아이폰 단축어 사례)", () => {
  const nami = { ...c("1", "남이섬"), address: "강원특별자치도 춘천시 남산면 방하리 198", categoryPath: "여행 > 관광,명소 > 섬" };
  const r = explainPick({
    query: "춘천시 남이섬",
    candidates: [nami, c("2", "남이섬선착장"), c("3", "남이섬 관광안내소")],
  });
  assert.equal(r.pick?.kakaoId, "1");
});

test("같은 이름이 여러 지역에 있으면 검색어의 지역으로 고름", () => {
  const a = { ...c("1", "중앙시장"), address: "강원특별자치도 춘천시 중앙로 1" };
  const b = { ...c("2", "중앙시장"), address: "경기도 안성시 중앙로 2" };
  assert.equal(pickConfident({ query: "안성시 중앙시장", candidates: [a, b] })?.kakaoId, "2");
});

test("한 단어 이름의 '구·시'는 지역으로 떼지 않음", () => {
  assert.equal(pickConfident({ query: "강남구청", candidates: [c("1", "강남구청"), c("2", "강남구청역")] })?.kakaoId, "1");
});

test("지역·도로가 앞에 붙은 검색어: '서울특별시 종로구 계동길 북촌 한옥마을' → 북촌한옥마을 (2026-12-12 사례)", () => {
  const hanok = { ...c("1", "북촌한옥마을"), address: "서울 종로구 계동 105" };
  const r = explainPick({
    query: "서울특별시 종로구 계동길 북촌 한옥마을",
    candidates: [hanok, c("2", "북촌문화센터"), c("3", "차차티클럽 북촌라운지")],
  });
  assert.equal(r.pick?.kakaoId, "1");
});

test("해외 주소+이름 검색어: 이름이 통째로 들어 있는 후보 1곳 (Hội An Spa 사례)", () => {
  const r = explainPick({
    query: "베트남 Đà Nẵng, Ngũ Hành Sơn, 1 Lê Văn Hiến Hội An Spa",
    candidates: [c("g:1", "Hội An Spa"), c("g:2", "Hoi An Massage"), c("g:3", "Da Nang Spa Center")],
  });
  assert.equal(r.pick?.kakaoId, "g:1");
});

test("주소가 같고 이름 첫 단어가 같으면 저장: '예송원 간장게장' ↔ '예송원 카페'", () => {
  const cand = { ...c("1", "예송원 카페", 37.36, 127.08), roadAddress: "경기 용인시 수지구 동천로448번길 37" };
  const other = { ...c("2", "예송원 한정식", 37.5, 127.0), roadAddress: "서울 강남구 테헤란로 1" };
  const r = explainPick({ query: "경기도 용인시 동천동 동천로448번길 37 예송원 간장게장", candidates: [cand, other] });
  assert.equal(r.pick?.kakaoId, "1");
});

test("주소만 있는 검색어: 그 주소의 장소가 1곳이면 저장, 여러 곳이면 보류", () => {
  const a = { ...c("1", "예송원 카페", 37.36, 127.08), roadAddress: "경기 용인시 수지구 동천로448번길 37" };
  const b = { ...c("2", "옆집 분식", 37.36, 127.08), roadAddress: "경기 용인시 수지구 동천로448번길 37" };
  const q = "경기도 용인시 동천동 동천로448번길 37";
  assert.equal(explainPick({ query: q, candidates: [a] }).pick?.kakaoId, "1");
  assert.equal(explainPick({ query: q, candidates: [a, b] }).pick, null);
});
