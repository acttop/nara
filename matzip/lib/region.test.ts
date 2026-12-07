import assert from "node:assert/strict";
import { test } from "node:test";
import { refineRegionResults, regionAddressToken } from "./region.ts";
import type { PlaceCandidate } from "./types.ts";

const c = (name: string, address: string, rating: number, ratingCount: number) =>
  ({ name, address, roadAddress: "", info: { rating, ratingCount } }) as unknown as PlaceCandidate;

test("행정구역 이름만 주소 확인 대상", () => {
  assert.equal(regionAddressToken("구리시"), "구리");
  assert.equal(regionAddressToken("서울시"), "서울");
  assert.equal(regionAddressToken("수택동"), "수택동");
  assert.equal(regionAddressToken("구리시 인창동"), "인창동");
  assert.equal(regionAddressToken("강남역"), null);
  assert.equal(regionAddressToken("성수"), null);
});

test("리뷰 10개 미만·평점 미달·다른 지역 제외, 평점순 정렬", () => {
  const out = refineRegionResults(
    [
      c("A칼국수", "대한민국 경기도 구리시 수택동 1", 4.2, 85),
      c("B칼국수", "대한민국 경기도 구리시 인창동 2", 4.6, 320),
      c("리뷰적음", "대한민국 경기도 구리시 교문동 3", 5.0, 3),
      c("평점낮음", "대한민국 경기도 구리시 교문동 4", 3.8, 500),
      c("남양주집", "대한민국 경기도 남양주시 다산동 5", 4.8, 900),
      c("동점리뷰많음", "대한민국 경기도 구리시 갈매동 6", 4.2, 400),
    ],
    { region: "구리시", minRating: 4, minReviews: 10 },
  );
  assert.deepEqual(out.map((x) => x.name), ["B칼국수", "동점리뷰많음", "A칼국수"]);
});
