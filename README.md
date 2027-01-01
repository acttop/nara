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

# /tv — TV 다시보기 찾기

프로그램명을 입력하면 한국에서 **합법적으로** 시청 가능한 OTT(웨이브·티빙·왓챠·넷플릭스 등)와
방송사 공식 페이지를 찾아 연결해 주는 광고 없는 화면.

```
[/tv 화면] → [/api/tv/search, /api/tv/{id} (BFF)] → [TMDB API: search/tv, tv/{id} + watch/providers(KR)]
```

- 환경변수 `TMDB_READ_TOKEN`: TMDB **API Read Access Token(v4)** (themoviedb.org → Settings → API)
- 토큰은 서버(BFF)에서만 사용되며 브라우저로 노출되지 않음, 응답은 10분 인메모리 캐시
- `HTTPS_PROXY`가 설정된 환경(사내망 등)에서는 자동으로 프록시 경유
- 시청처 버튼은 각 서비스의 **검색 결과 페이지**로 연결(TMDB가 서비스별 직접 링크를 제공하지 않음)
- 시청처 데이터 출처: TMDB · JustWatch (실제 서비스 현황과 다를 수 있음)
