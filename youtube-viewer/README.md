# MyTube — 즐겨찾기 채널 YouTube 뷰어

즐겨찾는/구독 채널의 새 영상을 한 화면에 모아 보고, 검색하고,
**youtube-nocookie 임베드 플레이어**로 광고를 최소화해 크롬에서 시청하는 개인용 웹앱.

## 실행

```bash
cd youtube-viewer
npm install
cp .env.example .env.local   # 검색 기능을 쓰려면 YOUTUBE_API_KEY 입력
npm run dev                  # http://localhost:3100
```

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `YOUTUBE_API_KEY` | 검색 시 | YouTube Data API v3 키. 피드/채널 추가는 키 없이 동작 |
| `FEED_CACHE_TTL_SECONDS` | - | 채널 RSS 서버 캐시(기본 300초) |
| `APP_PASSWORD` | 배포 시 | 접속 비밀번호. 설정하면 로그인 화면 활성화(쿠키 90일 유지) |
| `BLOB_READ_WRITE_TOKEN` | 동기화 시 | Vercel Blob(비공개) 저장소 토큰. 프로젝트에 저장소를 연결하면 자동 설정 |

## 배포 (Vercel)

- 프로젝트: `mytube` → https://mytube-sage.vercel.app
- 환경변수 `APP_PASSWORD`, `YOUTUBE_API_KEY`는 Vercel 프로젝트 Settings → Environment Variables에서 관리 (변경 후 Redeploy)
- Vercel Authentication(Deployment Protection)은 꺼야 모바일에서 앱 로그인 화면이 보임

## 기능

| 탭 | 기능 |
| --- | --- |
| 피드 | 즐겨찾기 채널 새 영상 최신순 병합, 그룹/채널별 필터, Shorts 숨기기, 최근 시청 50개 |
| 검색 | 영상/채널 검색(관련성·최신·조회수순), 결과에서 ★로 채널 즐겨찾기, 영상 URL 붙여넣으면 바로 재생 |
| 채널 관리 | URL·@핸들·채널ID로 추가, 그룹 지정/추가/삭제, 순서 변경, 채널별 영상 펼쳐보기, Google Takeout 구독목록 CSV 가져오기, JSON 백업/복원 |
| 플레이어 | nocookie 임베드, 이전/다음(Shift+←/→), Esc 닫기, 플레이어에서 채널 즐겨찾기 |

## 기기 간 동기화

- 즐겨찾기·그룹·Shorts 설정, 시청 기록, 이어보기 위치를 Vercel Blob 비공개 파일(`mytube/state.json`) 하나에 저장
- `POST /api/sync`: 기기 상태를 받아 서버 상태와 병합(`lib/sync.ts`) 후 변경 시에만 저장
- 병합 규칙: 즐겨찾기는 최근 변경 기기 기준 + 다른 기기에만 있는 채널 추가, 삭제 기록(90일)으로 되살아남 방지 / 기록은 합집합 / 이어보기는 영상별 최신
- 동기화 시점: 앱 열기·화면 복귀(받기), 변경 3초 후·화면 이탈 시(올리기), 재생 위치는 일시정지·닫기·전환 때만(저장 횟수 절약)

## 구조

```
[브라우저 (localStorage: 즐겨찾기·그룹·시청기록)]
   ├─ /api/feed?ids=UC..     → youtube.com/feeds/videos.xml (RSS, API 키·할당량 불필요)
   ├─ /api/channel?q=@handle → 채널 페이지/RSS 파싱으로 channelId 해석
   ├─ /api/channel-videos?id=UC.. → Data API playlistItems + videos (50개씩, 10분 캐시)
   └─ /api/search?q=         → YouTube Data API v3 search (100 units/회)
재생: https://www.youtube-nocookie.com/embed/{videoId}
```

## 유의사항

- 임베드 플레이어는 일반 시청 페이지보다 광고가 크게 적지만, 업로더/YouTube 정책에 따라 광고가 나올 수 있어 **100% 무광고는 보장되지 않습니다.**
- 일부 영상은 업로더가 외부 임베드를 막아 재생 불가 → "YouTube에서 열기" 사용.
- 피드는 RSS 기준 채널당 최근 15개. 채널을 선택하면 [이전 영상 더 보기]로 Data API(업로드 재생목록, 호출당 약 2 units)에서 50개씩 추가
- 구독 목록 자동 동기화(Google OAuth)는 미포함 — Takeout CSV 가져오기로 대체.
- 데이터는 브라우저 localStorage에만 저장되므로 JSON 내보내기로 백업하세요.
