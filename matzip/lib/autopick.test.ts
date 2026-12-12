import { test } from "node:test";
import assert from "node:assert/strict";
import { pickConfident } from "./autopick.ts";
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
