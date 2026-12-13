# 나의 맛집 (matzip) 인수인계

> 기준일 2026-12-13 · main `b2986ef` 이후(설정 탭 개선 진행 중, 7번 참고). 처음 보는 분은 이 문서 → `README.md`(API·환경변수·단축어) 순서로 읽으면 됩니다.

## 1. 한눈에 보기

| 항목 | 값 |
| --- | --- |
| 운영 주소 | https://matzip-wheat.vercel.app (아이폰 홈 화면 PWA) |
| 코드 | `acttop/nara` 저장소의 `matzip/` (Next.js 15, React 19) |
| 호스팅 | Vercel 프로젝트 `matzip` (Root Directory `matzip`, framework nextjs) |
| 데이터 | 기기 localStorage `matzip.places.v1` + 사진 IndexedDB + Supabase 클라우드 백업(선택) |
| 외부 API | 카카오 로컬(검색, 무료) · Google Places New(영업시간·평점·지역 검색, 하루 100회 기본 한도) · OpenFreeMap(지도) |

## 2. 화면(하단 탭 5개)

| 탭 | 파일 | 내용 |
| --- | --- | --- |
| ⭐ 내 맛집 | `components/MyListTab.tsx` | 저장 목록·지도, 음식 종류 필터(`lib/kind.ts`의 `kindOf`, 정확히 일치), 정렬 |
| 📍 가볼 곳 | `components/SpotsTab.tsx` (+ `AddLinkTab`을 `list="spot"`으로 넣어 씀) | 맛집이 아닌 가고 싶은 장소. 🇰🇷국내/✈️해외 전환, 지역 칩(국내 시·도, 해외 나라), 종류 칩(기본 8가지+직접 만든 종류), 목록·지도. 해외 이름 검색은 Google(`/api/search?src=google`) |
| 📒 방문기록 | `components/VisitsTab.tsx`, `VisitSheet.tsx` | 방문 단위 카드, 연·월 접기, 큰 사진(`PhotoGallery`) → 전체화면 넘겨보기(`PhotoViewer`), 방문 수정·삭제 |
| 🔍 찾기 | `components/NearbyTab.tsx` (+ `AddLinkTab.tsx`를 안에 넣어 씀) | 범위 3개: 📍내 주변(반경) / 🗺️지역(예: 구리시+칼국수, ★4.0↑·리뷰 10개↑) / 🔎이름·링크(가게 이름 검색, 지도 앱 링크 분석) |
| ⚙️ 설정 | `components/SettingsTab.tsx` | 접근 토큰(맨 위, 쓰임새 3가지: 백업·단축어·트립로그), 클라우드 백업, iOS 단축어 안내, 백업 파일, Google 한도, 데이터 출처, 홈 화면 추가 |

- 맛집 상세: `components/PlaceSheet.tsx` (종류 변경 `KindPicker`, 방문 기록 입력·수정, 미니 지도, 길찾기)
- 지도: `components/MapView.tsx` (Leaflet + MapLibre, OpenFreeMap bright 스타일, 한글 이름만, 도로 방패 숨김, ◎ 내 위치 버튼)
- 가볼 곳 규칙(`lib/spot.ts`, 테스트 `lib/spot.test.ts`): `SavedPlace.list === "spot"`이면 가볼 곳, 없으면 맛집(기존 기록 전부). 국내/해외는 좌표(`isInKorea`)로 자동. 종류는 `kind`를 같이 쓰되 가볼 곳은 `spotKindOf`(관광명소·자연·공원·카페·전시·문화·쇼핑·숙소·액티비티·기타). 상세 화면 [저장 목록]에서 맛집↔가볼 곳 이동, 방문기록 탭에는 📍가 붙어 함께 나옴
- 2026-12-12에 예전 [추가] 탭을 [찾기 → 이름·링크]로 합쳤습니다. `?add=<공유 텍스트>`로 열면 이 화면에서 자동 분석합니다.

## 3. iOS 단축어 "맛집 저장" (앱을 열지 않고 저장)

- 흐름: 지도 앱 공유 → 단축어 → `POST /api/quick-add` (`app/api/quick-add/route.ts`) → 확실한 1곳이면 Supabase에 바로 저장 → 앱을 열면 동기화
- "확실한 1곳" 판단: `lib/autopick.ts`의 `explainPick` (테스트 `lib/autopick.test.ts`)
  - 카카오 장소 id 일치 → 도로명 주소+이름 일치 → 이름 완전 일치 1곳 → 같은 이름 여러 곳이면 링크 좌표 500m 안 → 후보 1곳·이름 일부 일치면 1km 안
  - 검색어 앞뒤 주소는 `lib/link.ts`의 `splitAddressName`으로 뗌. 예) `경기도 구리시 동구릉로85번길 11 청담동꿀꽈배기` → `청담동꿀꽈배기`
  - 저장 목록: 본문 `list`(spot/food)가 있으면 그대로, 없으면 `guessList`로 자동(음식점→맛집, 관광명소·공원·숙소 등→가볼 곳). 알림 예) `✅ 경복궁 → [가볼 곳] 저장됨`
  - 저장하지 않으면 알림에 이유가 나옴. 예) `❓ 저장하지 않았습니다: 같은 이름이 3곳이라 어느 지점인지 모릅니다.` 서버 로그 `[quick-add] not saved`에 검색어·후보가 남음
- 안내: 그림 `docs/shortcut-guide.png`(원본 소스 없음, 아래 "알아 두기" 칸만 2026-12-12에 새로 그려 붙임) · 설정 탭 · README

## 4. 데이터·동기화 주의점

- 저장 형식: `lib/types.ts`의 `SavedPlace` (`kind?` 직접 지정 종류, `visits[]`, `info` Google 정보, `needsInfo`)
- 동기화: `lib/sync.ts` — Supabase `places(id, data jsonb, updated_at, deleted)`, last-write-wins + dirty 표시
- **Google 정보 갱신은 `patchInfo`(lib/store.ts)로** 하세요. updatedAt을 올리지 않아, 오래된 기기가 다른 기기의 새 방문기록을 덮어쓰지 않게 합니다.
- 사진: IndexedDB(원본 최대 1600px, 썸네일 360px). 앱 시작 시 어디에도 연결 안 된 사진을 정리(`gcPhotos`)
- "한식당" 같은 Google 분류는 `normalizeKind`가 "한식"으로 합칩니다.

## 5. 개발·시험

```bash
cd matzip && npm install
npm test                                   # 단위 테스트 (현재 47개, import는 .ts 확장자 필수)
npm run build
MATZIP_MOCK=1 npx next start -p 3100       # 키 없이 샘플 데이터 서버 (build 후)
node tools/e2e-smoke.cjs                   # iPhone 13 화면 시험: 탭, 찾기 범위 전환, ?add= 진입
node tools/e2e-spots.cjs                   # 가볼 곳: 국내·해외 추가, 지역·종류 칩, 맛집 분리·이동, ?add=&list=spot
```

- **주의**: 시험 서버를 다시 띄우기 전에 `pkill -f next-server; pkill -f "next start"`로 이전 서버를 꼭 끄세요. 남아 있으면 옛 JS 조각을 받아 화면이 동작하지 않는(hydration 실패) 것처럼 보입니다.
- 목(mock) 모드에서는 클라우드가 없어 `/api/quick-add`는 503이 정상입니다.
- 실제 Google 응답·지도 타일·터치 제스처는 샌드박스에서 확인할 수 없어 아이폰에서 최종 확인이 필요합니다.

## 6. 배포

- main에 푸시 후 Vercel MCP `create_deployment`로 운영 배포하고 `get_deployment`로 READY를 확인합니다.
  - gitSource `{type:"github", org:"acttop", repo:"nara", ref:"main", sha:<커밋>}`, projectSettings `{framework:"nextjs", rootDirectory:"matzip"}`, target `production`
- 환경변수(`KAKAO_REST_API_KEY`, `GOOGLE_PLACES_API_KEY`, `APP_ACCESS_TOKEN`, Supabase 값)는 Vercel에 Sensitive로 저장되어 있습니다. 값을 출력하거나 채팅에 적지 마세요.
- 작업 규칙(PM님 지시): 단위 테스트·빌드·iPhone 화면 시험 통과 → 작업 브랜치 푸시 → main 병합(가능하면 fast-forward) → 운영 배포 READY 확인 후 보고. 충돌·실패 시에는 병합하지 말고 먼저 보고.

## 7. 남은 일·검토 중

| 항목 | 상태 |
| --- | --- |
| 단축어 자동 저장 개선(청담동꿀꽈배기 사례) | 배포 완료. 실제 구글 지도 공유로 저장되는지 아이폰 재확인 필요 |
| 예약 기능 | **PM님 검토 중(보류)**. 검토안: A 예약 바로가기(전화·네이버 예약·캐치테이블 검색·구글 "예약 가능" 표시), B(추천) A + 내 예약 기록·캘린더 추가·방문기록 전환. 국내 예약 서비스는 공개 API가 없어 앱 안 직접 예약은 불가. 구글 `reservable` 필드는 이미 쓰는 리뷰 필드와 같은 요금 등급 |
| **설정 탭 개선 4가지 (2026-12-13, 진행 중)** | PM님 승인. 코드 수정·단위 테스트 66개·빌드 통과, **iPhone 화면 확인 → 커밋 → main 병합 → 운영 배포가 남음**. 내용: ① 접근 토큰 카드를 맨 위로(「먼저 설정」 표시) ② 백업 꺼짐 안내를 쉬운 말로(`lib/server.ts` 503 문구: Vercel 환경변수 추가 방법, `lib/sync.ts` 401 문구: "맨 위 「접근 토큰」을 입력하고 [저장]하면 백업이 켜집니다") ③ 토큰 카드에 트립로그 [장소 → 나의 맛집에서] 연결 안내 ④ 데이터 출처·Google 한도 설명의 "식당" → "장소"(가볼 곳 포함). CSS `.token-uses` 추가 |
| `AddLinkTab.tsx` 이름 | 이제 독립 탭이 아니라 [찾기] 안의 화면. 필요하면 `FindByName` 등으로 이름 정리 |

## 8. 최근 변경 이력 (2026-12-12 세션)

- (추가) 📍 가볼 곳 탭: 국내/해외 구분, 시·도/나라 묶음, 종류(기본+직접 만들기), 단축어 자동 구분, `/api/export`에 `list`·`region`·`area` 추가


밝은 지도·가게 이름 핀 → 음식 종류 필터 수정·상세에서 변경 → 한식당→한식 → 지도 내 위치 중심·◎ 버튼 → 지역 검색(리뷰 10개 미만 제외) → 방문기록 저장 누락 수정·방문기록 탭 → 연·월 그룹 → 방문기록 수정·방문 중심 화면 → 큰 사진·전체화면 넘겨보기 → 단축어 자동 저장 개선 → [추가] 탭을 [찾기]로 합침 → 단축어 안내 수정
- 중복 저장 방지: 같은 곳 판정 = 카카오 id 같음 · Google 장소 id 같음 · 이름이 같고 150m 안 (`lib/place.ts` `isSamePlace`/`findSame`). 단축어·찾기·주변 모두 적용. 이미 생긴 중복은 [내 맛집]/[가볼 곳] 상단 `DupBanner`의 [합치기] (`mergePlaces`: 내 입력이 많은 기록을 남기고 빈 칸 채움). 시험 `tools/e2e-dup.cjs`.
- 구글 공유 링크에 이름이 없을 때: ftid → 장소 ID(ChIJ…)로 Google 조회(`ftidToPlaceId`, `googlePlaceById`), 나라 이름만 있는 제목 무시, 주소만 있는 경우 그 주소의 장소가 1곳이면 저장.
