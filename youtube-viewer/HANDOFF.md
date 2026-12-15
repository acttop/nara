# MyTube 인수인계 (Handoff)

- 작성일: 2026-12-03 / 최종 갱신: 2026-12-05 (댓글 추가)
- 브랜치: `claude/exciting-mendel-vj5gau` → PR #2 (https://github.com/acttop/nara/pull/2, `main` 미병합)
- 운영: https://mytube-sage.vercel.app (Vercel 프로젝트 `mytube`, 팀 `acttop`)

## 1. 한 줄 요약

즐겨찾는 YouTube 채널을 모아 보고, 광고가 적은 임베드 플레이어(youtube-nocookie)로 시청하는 **개인용 웹앱**.
아이폰·아이패드·PC에서 쓰며, 즐겨찾기·시청 위치 등은 서버에 동기화된다. 나라장터 앱(저장소 루트)과는 완전히 분리된 별도 Next.js 앱(`youtube-viewer/`).

## 2. 현재 상태

| 구분 | 상태 |
| --- | --- |
| 배포 | 최신 커밋(`d529ec7`)까지 Vercel 운영 반영 완료 (READY, 2026-12-04 확인) |
| PR | #2 열림, `main` 미병합. PR 본문은 초기 내용 기준(이후 기능은 커밋 목록 참고) |
| 실사용 확인(사용자) | 댓글 보기·회전 후 글자 크기 정상(12-05 운영 확인) / 아이폰: 검색·재생·PiP·Brave 백그라운드 재생 / 아이패드: 목록 스크롤, 전체화면→홈 자동 PiP 백그라운드 재생 / 동기화 동작 |
| 테스트 방식 | 개발 환경에서 YouTube·vercel.app이 차단되어, Playwright + 모의 응답(가짜 YouTube 플레이어·API)으로 검증 |

## 3. 기능 목록

| 영역 | 기능 |
| --- | --- |
| 피드 | 즐겨찾기 채널 RSS 병합(키 불필요), 그룹·채널 필터, Shorts 숨기기, 나중에 볼 영상 줄, 이어보기 줄(✕·모두 지우기), 최근 시청 |
| 검색 | Data API v3 영상/채널 검색, ★ 즐겨찾기, 영상 URL 붙여넣기 재생 |
| 채널 관리 | ＋채널 추가(펼침), 그룹 칩 필터·추가·삭제, 순서 변경, 채널별 영상 보기 + 더 보기(50개씩), 가져오기·백업(접힘: Takeout CSV, JSON) |
| 플레이어 | IFrame API, 자동 다음, 시청 위치 저장·복원, 화면 꺼짐 방지(Wake Lock), 아래로 끌어내려 닫기, 전체화면 종료 시 자동 재생 유지, 링크(?v=&t=) 열기, 다음 영상 목록, TV 보기·백그라운드 안내, Brave로 이어 듣기, 💬 댓글(읽기 전용), 누르면 맨 위에서 바로 재생(막히면 음소거 재생 + '소리 켜기'), 📥 VidBox에 저장 |
| 동기화 | 즐겨찾기·그룹·Shorts 설정·시청 기록·이어보기 위치·나중에 볼 영상 → Vercel Blob(비공개) |
| 기타 | 비밀번호 로그인, 맨 위로 버튼, 휴대폰 썸네일 320×180(데이터 절약), PWA 아이콘·매니페스트 |

## 4. 구조

```
youtube-viewer/
  middleware.ts            APP_PASSWORD 로그인 보호 (로그인 후 ?next= 경로로 복귀, 외부 주소 차단)
  app/viewer.tsx           화면 전체(피드/검색/채널 관리/플레이어) — 클라이언트 컴포넌트, 약 2,000줄
  app/globals.css          스타일 (다크 테마, 모바일 우선)
  app/login/, app/api/login|logout
  app/api/feed             채널 RSS 병합 (서버 캐시 TTL)
  app/api/channel          URL/@핸들 → channelId (API 키 있으면 프로필 보강)
  app/api/channel-videos   업로드 재생목록 50개씩 (playlistItems + videos, 10분 캐시)
  app/api/search           Data API search (100 units/회)
  app/api/vidbox           📥 VidBox 저장: VidBox `/api/save`로 YouTube 주소(+지금 위치 t=, 폴더 "MyTube") 전달. 키는 서버 환경변수 VIDBOX_KEY에만 둠. 키가 없으면 앱이 VidBox `/?url=`을 새 탭으로 엶
  app/api/comments         댓글 commentThreads 20개(인기/최신) · 답글 comments 50개, 각 1 unit, 10분 캐시
  app/api/sync             동기화: 기기 상태 ↔ Blob 파일 병합 후 변경 시에만 저장
  lib/sync.ts              병합 규칙(순수 함수) — 서버·클라이언트 공용
  lib/youtube.ts           RSS/채널 페이지/CSV 파서, 영상 ID·길이 파싱
  lib/auth.ts, lib/server.ts
```

### 데이터 저장 위치

| 데이터 | 기기(localStorage) | 서버(Blob `mytube/state.json`) |
| --- | --- | --- |
| 즐겨찾기·그룹·Shorts 설정 | `mytube:v1` | ✅ |
| 시청 기록(50), 나중에 볼 영상(200), 삭제 기록(90일) | `mytube:v1` | ✅ |
| 이어보기 위치(300) | `mytube:progress` | ✅ |
| 자동 다음 ON/OFF | `mytube:autoNext` | ❌ (기기별) |

### 동기화 병합 규칙 (`lib/sync.ts`)
- 즐겨찾기·나중에 볼 영상: 최근 변경 기기의 순서를 기준으로 합치고, 삭제 기록(tombs)이 추가 시각보다 나중이면 제거
- 시청 기록: 합집합(최근 쪽 우선) / 이어보기: 영상별 최신 저장값
- 이어보기 지우기(✕·모두 지우기)는 기록 삭제가 아니라 "더 최근 시각의 0초 기록"으로 덮어씀 → 다른 기기의 옛 위치가 되살아나지 않음
- 받기: 앱 열기·화면 복귀 / 올리기: 변경 3초 후·화면 이탈 / 재생 위치: 일시정지·닫기·전환 때만(Blob 쓰기 횟수 절약) / 실패 시 30초 후 재시도

## 5. 운영 정보

| 항목 | 값 / 위치 |
| --- | --- |
| Vercel 프로젝트 | `mytube` (prj_zOtMBTfqqpSfHicTtew576igYAV5) |
| Blob 저장소 | `mytube-sync` (store_W19IavRMeoWmKJa4, 비공개, 서울 icn1) |
| 환경변수 | `APP_PASSWORD`, `YOUTUBE_API_KEY`(production), `VIDBOX_KEY`(= VidBox의 APP_PASSWORD, 📥 VidBox 저장용), `VIDBOX_URL`(선택, 기본 https://vidbox-beta.vercel.app), `BLOB_READ_WRITE_TOKEN`(저장소 연결 시 자동), `FEED_CACHE_TTL_SECONDS` |
| 값 관리 | Vercel → mytube → Settings → Environment Variables (**값은 문서·저장소에 남기지 않음**), 변경 후 Redeploy |
| 배포 | `cd youtube-viewer && npx vercel deploy --prod` (`.vercel/project.json`은 git 제외). 이 세션은 프록시 주입 토큰(`--token` 더미값)으로 배포했으나 **2026-12-05부터 api.vercel.com 직접 호출이 권한 오류(scope acttop 재인증 필요)** → 다음 배포는 Vercel MCP 도구(create_deployment 등) 또는 `vercel login` 후 CLI 사용 |
| 배포 확인 | Vercel MCP `list_deployments`(projectId·teamId 위 값)로 상태·커밋 SHA 확인 가능 |
| 로컬 실행 | `npm install && npm run dev` → http://localhost:3100 (APP_PASSWORD 미설정 시 로그인 없음) |
| API 할당량 | YouTube Data API 일 10,000 units: 검색 100 / 더 보기 약 2 / 채널 보강 1 / 댓글·답글 1 |

## 6. 알려진 제약 (조사·실기기 확인 결과)

| 항목 | 내용 |
| --- | --- |
| 광고 | 임베드도 영상에 따라 광고 가능(100% 무광고 아님) |
| 아이폰 잠금 화면 재생 | Safari 불가. **Brave(설정→미디어→백그라운드 오디오)에서 동작 확인**. YouTube 정책으로 언제든 막힐 수 있음. 무음 오디오+Media Session 방식은 시도 후 효과 없어 제거 |
| PiP | Safari 전체화면 → 왼쪽 위 PiP 버튼으로 동작(아이폰 17 확인). 전체화면 재생 중 홈으로 나가면 iOS 자동 PiP로 계속 재생(아이패드 확인, 설정 "자동으로 PIP 시작"). 앱에서 PiP를 직접 시작하는 버튼은 불가(iframe 교차 출처) |
| 화질 | 앱에서 강제 불가(YouTube가 setPlaybackQuality 무력화), 셀룰러/와이파이 구분 불가(iOS Safari 미제공). 시도 후 제거한 방법: ① 작은 플레이어(320×180) 확대 — 아이폰 720p 유지 + 설정 메뉴 확대 부작용, ② vq/suggestedQuality/setPlaybackQuality 요청 — 실기기에서 720p 유지(무시됨). 앱에서 화질 제어는 불가로 결론. 사용자가 플레이어 ⚙ → 화질에서 직접 선택 |
| 크롬캐스트 | 아이폰 웹에서 불가(애플 정책). 화면 미러링 안내 또는 YouTube 앱 전송(광고 있음) |
| 전체화면 → 일반 화면 | 아이폰 기본 플레이어라 종료 신호 없음. 직전 2초 내 화면 크기·회전·fullscreenchange 후 멈춤이면 자동 재생(추정 방식, 세로 전체화면 종료처럼 화면 변화가 없으면 감지 못할 수 있음) |
| 영상 위 터치 | iframe이 받으므로 끌어내려 닫기는 상단바·영상 아래 영역만 |
| 회전 시 글자 확대 | iOS Safari가 가로↔세로 회전 때 글자를 자동 확대(특히 댓글 본문) → `-webkit-text-size-adjust: 100%`로 차단. **globals.css에 쓰면 Next 빌드(CSS 최적화)가 `-webkit-` 접두사를 지워 아이폰에 적용 안 됨** → `app/layout.tsx`의 `<style>`에 직접 넣음(12-05). 지우지 말 것 |
| 자동 재생 | 아이폰은 소리 있는 자동 재생을 막을 수 있음 → YouTube의 `onAutoplayBlocked` 신호가 올 때만 **음소거로 재생 + '🔇 눌러서 소리 켜기' 버튼**. 시간으로 '막힘'을 추측하면 느린 로딩 때 소리가 꺼지므로 그렇게 하지 말 것(12-09 실사용에서 발생 → 수정). 열고 0.9초 뒤 시작 전 상태면 재생 요청만 재전송. 플레이어 스크립트는 앱 시작 1.5초 후 미리 받음 |
| 휴대폰 가로 | `(orientation: landscape) and (max-height: 500px)`에서 영상만 화면 전체(상단바·정보·댓글 숨김), 세로로 돌리면 원래 화면. 아이패드는 해당 없음 |
| `viewport-fit=cover` | 넣으면 iOS 26 홈 화면 앱에서 상단 메뉴가 흐려짐 → 제거함. 다시 넣지 말 것 |
| 약관 | 영상/오디오 스트림 추출·다운로드는 YouTube 약관 위반이라 구현하지 않음(의도된 결정) |

## 7. 최근 변경 (2026-12-03 이후)

| 커밋 | 내용 |
| --- | --- |
| d0f5ff3 → 7003b52 → ecfa51a | 데이터 절약 모드 시도 2회 후 **제거**(실기기 720p 유지) |
| d317687 | 이어보기 지우기(카드 ✕, 모두 지우기, 동기화) |
| 40c6d35 | 전체화면 → 일반 화면 전환 직후 자동 일시정지 시 다시 재생 |
| d529ec7 | 백그라운드 안내에 자동 PiP(전체화면 재생 중 홈으로) 추가 |
| (12-05) | 💬 댓글: 플레이어 아래 접힌 영역, 펼칠 때만 조회, 인기순/최신순, 답글 펼치기, 댓글 속 `3:15` 누르면 해당 위치로 이동, 댓글 꺼짐·할당량 안내 |

## 8. 사용자 확인 대기 항목

| 항목 | 확인할 내용 | 결과에 따른 조치 |
| --- | --- | --- |
| 아이패드 자동 PiP + 화면 잠금 | 작은 창 상태에서 잠가도 소리가 계속 나는지 | 되면 Safari 안내를 주력, Brave는 보조로 |
| 세로 전체화면 종료 | 화면 회전 없이 전체화면을 나올 때도 재생 유지되는지 | 멈추면 다른 감지 신호 보완 |
| Brave 열기 버튼 | Safari → `brave://open-url` 이동이 실제로 되는지 | 안 되면 버튼 문구를 "주소 복사"로 변경 |

## 9. 사용자 피드백 반영 패턴 (PM 선호)
- 존칭("PM님"), 결론 먼저 + 개조식 표, 구체적 예시 포함
- 휴대폰(아이폰) 사용 비중이 높음 → 변경 시 **아이폰 13/18 Pro 크기와 아이패드 가로** 모두 확인
- 기능은 "많이 안 쓰는 건 접거나 간소화" 선호

## 10. 다음 작업 후보

| 우선 | 작업 | 비고 |
| --- | --- | --- |
| 높음 | PR #2 본문 최신화 후 `main` 병합 여부 결정 | 커밋 34개 (본문은 초기 내용) |
| 높음 | `app/viewer.tsx`(약 2,000줄) 파일 분리 | 피드/검색/채널 관리/플레이어/동기화 훅 단위 |
| 중간 | 자동 테스트 정리 | 현재 Playwright 스크립트는 임시(scratchpad)라 저장소에 없음 → `tests/`로 정식화 |
| 중간 | 새 영상 알림/안 본 영상 배지 | 채널별 마지막 확인 시각 기준 |
| 낮음 | Brave 백그라운드 재생이 막힐 경우 대안 모니터링 | YouTube 정책 변화 |
