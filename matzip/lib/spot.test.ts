import { test } from "node:test";
import assert from "node:assert/strict";
import { areaOf, autoSpotKind, guessList, regionOf, spotKindOf } from "./spot.ts";

const c = (categoryPath: string) => ({ categoryPath, category: categoryPath.split(" > ").pop() ?? "" });

test("카카오·Google 분류 → 가볼 곳 종류", () => {
  assert.equal(autoSpotKind(c("여행 > 관광,명소 > 테마거리")), "관광명소");
  assert.equal(autoSpotKind(c("여행 > 관광,명소 > 해수욕장,해변")), "자연·공원");
  assert.equal(autoSpotKind(c("여행 > 공원 > 도시근린공원")), "자연·공원");
  assert.equal(autoSpotKind(c("여행 > 관광,명소 > 산")), "자연·공원");
  assert.equal(autoSpotKind(c("문화,예술 > 문화시설 > 미술관")), "전시·문화");
  assert.equal(autoSpotKind(c("여행 > 숙박 > 호텔")), "숙소");
  assert.equal(autoSpotKind(c("음식점 > 카페 > 커피전문점")), "카페");
  assert.equal(autoSpotKind(c("가정,생활 > 시장 > 전통시장")), "쇼핑");
  assert.equal(autoSpotKind(c("스포츠,레저 > 테마파크 > 놀이공원")), "액티비티");
  assert.equal(autoSpotKind(c("여행 > 관광,명소 > 문화유적 > 궁")), "관광명소");
  // Google 한국어 분류 (한 칸)
  assert.equal(autoSpotKind(c("관광 명소")), "관광명소");
  assert.equal(autoSpotKind(c("박물관")), "전시·문화");
  assert.equal(autoSpotKind(c("국립공원")), "자연·공원");
  assert.equal(autoSpotKind(c("놀이공원")), "액티비티");
  assert.equal(autoSpotKind(c("라멘 전문점")), "기타");
  // 지명에 '산'이 들어가도 산으로 보지 않음
  assert.equal(autoSpotKind(c("부산은행")), "기타");
});

test("직접 고른 종류가 우선", () => {
  assert.equal(spotKindOf({ kind: "야경", ...c("여행 > 관광,명소 > 전망대") }), "야경");
  assert.equal(spotKindOf({ kind: undefined, ...c("여행 > 관광,명소 > 전망대") }), "관광명소");
});

test("단축어 저장 시 맛집/가볼 곳 자동 구분", () => {
  assert.equal(guessList(c("음식점 > 한식 > 국밥")), "food");
  assert.equal(guessList(c("음식점 > 카페 > 커피전문점")), "food");
  assert.equal(guessList(c("여행 > 관광,명소 > 궁")), "spot");
  assert.equal(guessList(c("박물관")), "spot");
  assert.equal(guessList(c("라멘 전문점")), "food");
  assert.equal(guessList(c("")), "food");
});

test("국내/해외와 지역 묶음", () => {
  const seoul = { lat: 37.5796, lng: 126.977, address: "서울 종로구 세종로 1-91", roadAddress: "서울 종로구 사직로 161" };
  assert.equal(regionOf(seoul), "domestic");
  assert.equal(areaOf(seoul), "서울");
  assert.equal(areaOf({ lat: 37.6, lng: 127.13, address: "대한민국 경기도 구리시 인창동 2", roadAddress: "" }), "경기");
  assert.equal(areaOf({ lat: 33.46, lng: 126.94, address: "제주특별자치도 서귀포시 성산읍", roadAddress: "" }), "제주");
  assert.equal(areaOf({ lat: 35.1, lng: 128.9, address: "경상남도 김해시", roadAddress: "" }), "경남");
  const osaka = { lat: 34.6873, lng: 135.5262, address: "일본 〒540-0002 오사카부 오사카시 주오구 오사카조 1-1", roadAddress: "" };
  assert.equal(regionOf(osaka), "overseas");
  assert.equal(areaOf(osaka), "일본");
  assert.equal(areaOf({ lat: 48.858, lng: 2.294, address: "Av. Gustave Eiffel, 75007 Paris, 프랑스", roadAddress: "" }), "프랑스");
  assert.equal(areaOf({ lat: -6.2, lng: 106.8, address: "Jl. Medan Merdeka, 자카르타, 인도네시아", roadAddress: "" }), "인도네시아");
  assert.equal(areaOf({ lat: 41.0, lng: 28.9, address: "Sultan Ahmet, 34122 Fatih/İstanbul, 튀르키예", roadAddress: "" }), "튀르키예");
  assert.equal(areaOf({ lat: 1, lng: 1, address: "somewhere", roadAddress: "" }), "해외");
});

test("남이섬(카카오 '여행 > 관광,명소 > 섬')은 맛집 저장 단축어로도 가볼 곳", () => {
  assert.equal(guessList(c("여행 > 관광,명소 > 섬")), "spot");
  assert.equal(guessList(c("섬")), "spot");
  assert.equal(guessList(c("여행 > 관광,명소 > 유원지")), "spot");
});

test("카카오 분류가 음식점이 아니면 모두 가볼 곳: 용인대학교 (2026-12-12 아이폰 단축어 사례)", () => {
  assert.equal(guessList(c("교육,학문 > 학교 > 대학교")), "spot");
  assert.equal(guessList(c("교통,수송 > 기차,철도 > 기차역")), "spot");
  assert.equal(guessList(c("음식점 > 술집 > 호프,요리주점")), "food");
  // Google 한 줄 분류
  assert.equal(guessList(c("대학교")), "spot");
  assert.equal(guessList(c("기차역")), "spot");
  assert.equal(guessList(c("한식당")), "food");
  assert.equal(guessList(c("베이커리")), "food");
});
