# VidBox 인수인계

- 작성: 2026-12-13
- 위치: `acttop/nara` 저장소 `vidbox/`
- 운영: https://vidbox-beta.vercel.app (Vercel 프로젝트 `vidbox` prj_JZoN8VAGXIztJWjz3yHXv7vq5zsT, 팀 acttop) — 배포는 Vercel MCP `create_deployment`(gitSource ref=main, rootDirectory `vidbox`, target production) (나라장터 앱·matzip·MyTube와 분리된 별도 Next.js 앱)

## 1. 한 줄 요약
여러 동영상 사이트의 주소를 붙여 넣어 재생하는 **개인용 동영상 브라우저**(PWA)입니다. 플레이어 안의 광고·외부 링크가 새 창을 열거나 화면을 옮기지 못하게 막고, 다시 볼 영상은 폴더·메모·시작 위치와 함께 즐겨찾기에 저장합니다.

## 2. 기능
| 영역 | 내용 |
| --- | --- |
| 재생 | YouTube(일반·Shorts·재생목록, youtube-nocookie), Vimeo, Dailymotion, Twitch(다시보기·클립·채널), 네이버TV, SOOP 다시보기, TikTok, Instagram 릴스, Facebook(영상·릴스, 앱 공유 주소 `facebook.com/share/r/…` 포함 — 서버가 원래 주소로 풀고, 못 풀면 공유 주소 그대로 Facebook 플레이어로 재생), Bilibili, 영상 파일(.mp4 등). 그 밖의 주소는 확인 후 "차단 모드"로 엶 |
| 단축 주소 | naver.me·vt.tiktok.com·fb.watch·bit.ly 등은 `/api/resolve`가 리디렉션만 따라가 원래 주소로 바꿔 엶(정해진 단축 도메인만) |
| 열 수 없는 주소 안내 | YouTube 홈·채널·검색, 치지직, 유료 OTT(넷플릭스·티빙 등)는 이유와 방법을 안내하고 차단 모드 버튼을 숨김, 최근 본 영상에 남기지 않음 |
| 주소 입력 | 공유 문구("이거 봐 https://youtu.be/… 재밌음")에서 주소만 추출, `t=1m30s`·`#t=` 시작 위치 인식, [붙여넣기] 버튼, `/?url=주소` 바로 열기 |
| 광고 링크 차단 | iframe `sandbox="allow-scripts allow-same-origin allow-presentation"` — `allow-popups`·`allow-top-navigation`이 없어 새 창·`window.open`·화면 이동이 모두 막힘. 🔒 화면 잠금(플레이어 위 투명 덮개) |
| 즐겨찾기 | ☆ 다시 볼 영상 저장, 폴더(칩 필터·추가·삭제), 메모, 시작 위치, 검색(제목·메모), 정렬(저장순·재생순·제목순), 삭제 되돌리기, 재생 횟수 |
| 최근 본 영상 | 50개, ☆로 바로 즐겨찾기, 모두 지우기(되돌리기) |
| 백업 | JSON 내보내기·가져오기(합치기, 위험한 주소 걸러냄) |
| 비밀번호 | Vercel 환경변수 `APP_PASSWORD`가 있으면 앱·API 전체를 `middleware.ts`로 보호, 로그인 쿠키 90일, IP당 10분 10회 제한, `?url=` 바로 열기는 로그인 후 이어짐, 설정의 [로그아웃]. **값은 Vercel → vidbox → Settings → Environment Variables에만 두고 저장소·문서에 남기지 않음**, 바꾼 뒤 재배포 필요 |
| 📲 단축어로 저장 | 아이폰 단축어 "VidBox에 저장"(공유 시트) → `POST /api/save`(헤더 `x-vidbox-key`=APP_PASSWORD 또는 본문 key, JSON/양식/텍스트, `url`·`folder`·`note`) → 서버 보관함(Blob 비공개 `vidbox/inbox/*.json`, 저장소 `vidbox-inbox` store_Ncv6ffJG11wl3gAk, icn1)에 넣고 "✅ VidBox에 저장했습니다" 글자로 응답. 앱을 열거나 화면으로 돌아오면 `GET /api/inbox`로 받아 즐겨찾기에 넣고 `POST /api/inbox {done}`으로 비움. `/api/save`만 middleware 예외(자체 비밀번호 확인, IP당 10분 10회). 단축어 만드는 법은 앱 설정 화면에 있음. 로컬 시험은 `INBOX_DIR` 폴더 저장소 |
| 📤 공유 | 재생 화면·편집 창: 영상 한 편(원본 주소+시작 위치, 예 `https://youtu.be/ID?t=90`, 메모 포함), 즐겨찾기 검색줄 📤: 지금 보이는 목록(폴더·검색 결과)을 메시지 한 통으로. 아이폰 공유 창(`navigator.share`), 없으면 클립보드 복사. 받는 사람은 VidBox 없이 원본 사이트에서 열림 |
| 📺 TV로 보기 | `app/cast.tsx`. PC·안드로이드 크롬: 영상 파일(.mp4 등)은 Cast SDK(기본 미디어 수신기)로 직접 전송(보던 위치부터), 그 밖의 영상은 크롬 메뉴 '전송'(탭 전송) 안내. 아이폰·아이패드: Safari가 구글 캐스트 미지원(Apple 정책) → 원본 앱에서 전송(YouTube 앱은 광고 가능)·AirPlay 화면 미러링 안내. SDK는 버튼을 누를 때만 받음 |
| 휴대폰 가로 | `(orientation: landscape) and (max-height: 500px)`에서 재생 중이면 영상만 화면 전체(상단바·정보·목록 숨김), 세로로 돌리면 원래 화면. 아이패드는 해당 없음 |
| 미리보기 (Facebook·Instagram) | 공유 주소를 원래 주소로 푸는 동안만 썸네일 미리보기, 풀리면 바로 Facebook 플레이어(▶ 한 번으로 재생 — 미리보기에서 한 번 더 누르게 했더니 두 번 눌러야 해서 바꿈). 플레이어 아래 [↗ 앱에서 보기]. 제목·썸네일은 서버가 그 두 사이트 페이지의 og 태그로 읽음(`fetchPageMeta`, 호스트 고정). 공유 주소(`/share/r/…`)는 재생 시 `/api/resolve`로 원래 주소(/reel/ID)를 구해 플레이어에 넣음. 서버 로그 `[page-meta]`에 리디렉션 경로가 남음(진단용). 로그인 필요·외부 재생 막힌 영상은 Facebook 플레이어가 "이용할 수 없는 동영상"을 띄움 |
| 세로/가로 화면 | 재생 화면 [📱 세로 화면]/[🖥 가로 화면]. 저장된 영상이면 `Favorite.vertical`로 기억. Facebook 릴스(/reel/ID, share/r/)는 기본 세로 — share/r이 watch/?v=ID로 풀려도 `mergeResolved`가 /reel/ID 세로로 바꿈. Facebook 플레이어는 autoplay=false(아이폰이 소리 있는 자동재생을 막아 표지에서 멈추던 문제) |
| 편집 창 폴더 | 폴더는 칩으로 고름: [폴더 없음] · [📁 기존 폴더…] · [＋ 새 폴더](누르면 이름 입력). 목록에 없는 폴더(단축어로 만든 것 등)는 새 폴더 입력에 채워 보여 줌 |
| 🔒 폴더 잠금 | 설정 → 폴더 관리 → [🔒 잠그기]. 잠긴 폴더의 영상은 전체·검색·최근 본 영상·목록 공유에서 빠지고 칩은 `🔒 이름`. 누르면 로그인 비밀번호 입력 → `POST /api/unlock`(APP_PASSWORD 비교, IP당 10분 10회) → **그 폴더 하나만, 그 폴더를 보는 동안만** 열림(`openLocked`). 전체·다른 폴더·최근 본 영상으로 옮기거나 [🔒 잠그기] 칩·5분 넘게 떠나면 바로 다시 잠김(그 폴더 영상 재생 중이면 닫음). 열 때마다 비밀번호를 물음(잠금 풀기·폴더 삭제도). `Library.locked`. APP_PASSWORD가 없으면 잠금 버튼 숨김. **기기 안 화면 가림이지 암호화가 아님**(localStorage·백업 파일엔 그대로 있음) |
| 😀 Face ID로 열기 | 설정 → [Face ID 등록]: 로그인 비밀번호 확인 → [Face ID 등록하기] → 기기 생체 인증(WebAuthn, 패스키). 이후 🔒 폴더(잠금 풀기·삭제 포함)를 누르면 Face ID로 바로 열림, 실패·취소 시 비밀번호 창(거기서 Face ID 재시도 가능). 서버 저장소 없음: 등록한 공개키는 서버 비밀값(APP_PASSWORD에서 파생)으로 서명한 티켓으로 그 기기 localStorage(`vidbox:faceid`)에 보관 → **비밀번호를 바꾸면 모든 기기 등록이 무효**(다음 시도 때 자동 해제 안내). `POST /api/faceid` challenge/register/unlock, 검증은 `lib/webauthn.ts`(rpIdHash·origin·UV 플래그·서명·10분 만료 챌린지·재사용 차단). 등록은 접속 주소(도메인)마다 따로 |
| 새 버전 자동 적용 | 홈 화면 앱이 예전 코드로 떠 있으면, 화면으로 돌아올 때 `/api/version`(배포 커밋)과 비교해 한 번 새로고침. 영상 재생 중엔 안 함 |

## 3. 구조
```
vidbox/
  lib/video.ts        주소 → 사이트·ID·시작 위치 파싱, 내장 플레이어 주소, sandbox 값 (순수 함수)
  lib/library.ts      즐겨찾기·폴더·기록 데이터 조작 (순수 함수)
  lib/*.test.ts       단위 테스트 (npm test)
  app/browser.tsx     화면 전체 (클라이언트 컴포넌트)
  app/api/oembed      YouTube·Vimeo·Dailymotion 제목 조회 (정해진 oEmbed 주소만 호출)
  tools/e2e.mjs       Playwright 화면 시험 (가짜 플레이어로 광고 링크 차단까지 검증)
```
- 저장: 기기 브라우저 localStorage `vidbox:v1`. 서버에는 단축어 보관함만(옮기면 지움). 환경변수: `APP_PASSWORD`, `BLOB_READ_WRITE_TOKEN`(저장소 연결 시 자동)

## 4. 실행·시험
```
npm install && npm test
npm run build && npm start      # http://localhost:3200
node tools/e2e.mjs <스크린샷 폴더>  # 아이폰 17 Pro·아이패드 가로
# 비밀번호까지 시험: APP_PASSWORD=시험값 npm start 후 E2E_PASSWORD=시험값 node tools/e2e.mjs … (39개 항목, 단축어까지: 서버에 INBOX_DIR=폴더 추가 + E2E_INBOX=1)
```

## 5. 알려진 제약
| 항목 | 내용 |
| --- | --- |
| 영상 속 광고 | 링크 이동은 막지만, 사이트가 영상에 넣는 광고 재생 자체는 남을 수 있음 |
| 외부 재생 금지 영상 | 영상 주인이 임베드를 막으면 재생 불가 → "원본 사이트에서 열기" 링크 제공(사용자가 직접 누를 때만) |
| 일반 웹페이지 | 대부분의 사이트가 다른 사이트 안에 끼워 보이는 것을 막아 빈 화면이 될 수 있음 |
| 기기 간 동기화 | 없음(백업 파일로 이동). 필요 시 MyTube처럼 Vercel Blob 동기화 추가 가능 |
| `viewport-fit=cover` | iOS 홈 화면 앱 상단 흐림 문제(MyTube 경험)로 넣지 않음 |
| 시험 환경 | 개발 컨테이너는 YouTube 등이 차단되어 실제 재생은 실기기에서 확인 필요 |
