# nara — 나라장터 발주계획 검색 화면

조달청 나라장터(g2b.go.kr)에 등록된 **발주계획**을 조건별로 검색·조회하는 화면.
백엔드 API를 새로 만들지 않고, [NomaDamas/k-skill](https://github.com/NomaDamas/k-skill)의
`g2b-order-plan-search` 스킬이 사용하는 `k-skill-proxy` 라우트(`GET /v1/g2b/order-plans`)를
그대로 계약으로 채택한다. (PRD v1.0 기준)

## 아키텍처

```
[Next.js 화면] → [Next.js API Route /api/order-plans (BFF)] → [k-skill-proxy GET /v1/g2b/order-plans]
                                                                  → [공공데이터포털 OrderPlanSttusService (15129462)]
```

- data.go.kr API 키는 `k-skill-proxy` 서버에만 존재하며 이 앱은 다루지 않는다.
- BFF는 입력 검증, 짧은 TTL 인메모리 캐시(기본 120초), 오류 메시지 일반화를 담당한다.

## 실행

```bash
npm install
cp .env.example .env.local   # 필요 시 프록시 URL 변경
npm run dev                  # http://localhost:3000
```

환경변수:

| 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `KSKILL_PROXY_BASE_URL` | `https://k-skill-proxy.nomadamas.org` | k-skill-proxy base URL (self-host 시 변경) |
| `ORDER_PLAN_CACHE_TTL_SECONDS` | `120` | 동일 조건 서버 캐시 TTL(초), 0이면 비활성화 |

## 주요 기능

- 업무구분(물품/공사/용역/외자/전체), 사업명 키워드, 발주년월·게시일 범위, 발주기관, 지역 등 조건 검색
- kind에 따라 조건 필드 노출 전환(세부품명번호=물품, 업무유형=공사·용역·외자, 공종구분=공사)
- 검색 조건이 URL 쿼리스트링에 유지되어 새로고침/공유 가능
- 결과 테이블 + 행 클릭 시 upstream 원문 필드 전체를 보여주는 상세 패널
- 0건/오류/로딩 상태 분기, `kind=all` 순차 조회 시 별도 로딩 안내
- 공식 출처(data.go.kr 15129462, g2b.go.kr) 상시 노출 및
  "발주계획은 사전계획이며 실제 사전규격공개·입찰공고·계약과 1:1로 보장되지 않습니다" 고지

## 비범위 (PRD 4장)

- 나라장터 로그인/인증서/입찰 참가/제출/결제/계약 처리 없음
- CSV/Excel 내보내기는 v1.1 후보

---

## 음악 찾기 (`/music`) — Apple Music 검색 도우미

Apple 공개 검색 API(iTunes Search API, 인증 키 불필요)로 Apple Music 카탈로그를 검색하는 화면.

- 곡/앨범/아티스트/뮤직비디오 검색, 검색 범위(곡명·아티스트명·앨범명) 지정, 스토어 국가(한국·미국·일본·영국)
- 결과 내 필터: 장르 칩, 발매연도 범위, 결과 내 키워드, 19금 제외, 정렬(최신·오래된·길이·제목)
- 아티스트명 클릭 → 인기곡, 앨범명 클릭 → 수록곡
- 30초 미리듣기, Apple Music 바로가기, Apple Music 웹 검색(공식 플레이리스트) 링크
- 내 플레이리스트: 여러 개 생성·이름/메모·순서 변경·검색, 목록 복사, JSON 내보내기/가져오기 (브라우저 localStorage 저장)

BFF: `GET /api/music?mode=search&term=…&entity=song|album|musicArtist|musicVideo&country=kr`,
`GET /api/music?mode=lookup&id=…` (10분 인메모리 캐시).
Apple Music 보관함에 직접 쓰기·공식 플레이리스트 API 검색은 Apple Developer 토큰(MusicKit)이 필요해 v1 범위에서 제외.

운영 메모 (2026-11):
- iTunes Search API는 `country=kr`로 search 시 0건을 반환한다. 한국은 `us` 카탈로그로 검색한 뒤 결과 ID를 `country=kr` lookup으로 다시 조회해 한글 제목·한국 링크로 덮어쓴다. kr lookup에 없는 항목은 "한국 미제공"으로 표시 (`app/api/music/route.ts`).
- iOS Safari에서 브라우저가 itunes.apple.com을 직접 호출하면 차단(Load failed)되므로 서버 중계(`/api/music`)만 사용한다.
- 배포: Vercel 프로젝트 `nara` → https://nara-eight-sand.vercel.app/music
- 재생: ▶는 기본으로 `music.apple.com/kr/...&app=music` 링크로 Apple Music 앱을 연다. "내 플레이리스트 › 재생 앱"에서 YouTube Music·Spotify·멜론·VIBE(앱으로 열림)·지니·FLO·벅스(웹)로 바꿀 수 있으며, 이 앱들은 "제목 + 아티스트" 검색 화면을 연다(`lib/music.ts`의 `PLAYERS`). 앨범 커버의 "30초"는 미리듣기.
- 기기 간 동기화: `/api/sync` + Vercel Blob(`nara-music-playlists`, 환경변수 `BLOB_READ_WRITE_TOKEN`). 로그인 없이 12자리 동기화 코드로 연결하며, 플레이리스트 단위로 최신 수정본을 채택해 병합한다(`lib/playlists.ts`).
- 가사 검색: `/api/lyrics?q=` → Genius 검색 API로 후보 곡을 찾고(0건이면 구절을 앞·뒤·가운데 단어로 줄여 최대 5번 재검색, `lib/lyrics.ts`) Apple 카탈로그에서 같은 곡(아티스트 일치)을 찾아 연결. Vercel 환경변수 `GENIUS_ACCESS_TOKEN`(genius.com/api-clients의 Client Access Token) 필요, 없으면 "설정되지 않음" 안내.
