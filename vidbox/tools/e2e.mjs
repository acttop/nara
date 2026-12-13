// VidBox 화면 시험 (Playwright). 개발 컨테이너는 YouTube 등이 차단되어 있어 플레이어·oEmbed를 가짜 응답으로 바꿔 검증한다.
// 사용: npm run build && npm start (포트 3200) 후  node tools/e2e.mjs [출력폴더]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// 컨테이너에 전역 설치된 playwright를 쓰기 위해 require 사용
const { chromium, devices } = require("playwright");
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://localhost:3200";
const OUT = process.argv[2] ?? ".";
// 서버를 APP_PASSWORD=… 로 띄웠다면 같은 값을 E2E_PASSWORD 로 넘김
const PASSWORD = process.env.E2E_PASSWORD ?? "";

// 광고 링크·새 창·화면 이동을 시도하는 가짜 플레이어
const FAKE_PLAYER = `<!doctype html><html><body style="margin:0;background:#222;color:#fff;font:14px sans-serif">
<div style="padding:10px">FAKE PLAYER <span id=src></span></div>
<a id=ad href="https://ads.example.com/buy" target="_blank" style="display:block;padding:10px;background:#c00">광고 (새 창)</a>
<a id=top href="https://ads.example.com/top" target="_top" style="display:block;padding:10px;background:#a50">광고 (화면 이동)</a>
<script>document.getElementById('src').textContent=location.search</script></body></html>`;

async function setup(ctx) {
  await ctx.route(/youtube-nocookie\.com|player\.vimeo\.com|player\.twitch\.tv/, (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: FAKE_PLAYER }),
  );
  await ctx.route(/i\.ytimg\.com|ads\.example\.com/, (r) => r.fulfill({ status: 404, body: "" }));
  await ctx.route("**/api/oembed**", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        /facebook\.com/.test(decodeURIComponent(r.request().url()))
          ? { title: "오늘의 요리 릴스", thumb: "https://scontent.example.com/reel.jpg" }
          : { title: "김치찌개 끓이는 법", thumb: null },
      ),
    }),
  );
  await ctx.route(/scontent\.example\.com/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#3b5998"/><text x="10" y="80" fill="#fff" font-size="14">REEL</text></svg>',
    }),
  );
}

const browser = await chromium.launch();
const results = [];
const ok = (name) => {
  results.push(name);
  console.log("✓", name);
};

for (const [label, dev] of [
  ["iphone17pro", devices["iPhone 17 Pro"]],
  ["ipad-landscape", devices["iPad Pro 11 landscape"]],
]) {
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE);
  if (PASSWORD) {
    // 비밀번호 화면: 틀린 값 → 안내, 맞는 값 → 앱
    await page.waitForURL(/\/login/);
    await page.fill('input[name="password"]', "wrong-password");
    await page.click("button.primary");
    await page.getByText("비밀번호가 맞지 않습니다").waitFor();
    await page.fill('input[name="password"]', PASSWORD);
    await page.click("button.primary");
    await page.locator('input[aria-label="동영상 주소"]').waitFor();
    ok(`${label}: 비밀번호 화면 (틀림 안내 → 맞으면 입장)`);
  }

  // 1) 공유 문구 붙여넣기 → 재생
  await page.fill('input[aria-label="동영상 주소"]', "이거 봐 https://youtu.be/dQw4w9WgXcQ?t=95 재밌음");
  await page.click("button.go");
  const iframe = page.locator(".player iframe");
  await iframe.waitFor();
  const src = await iframe.getAttribute("src");
  assert.match(src, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?.*start=95/);
  const sandbox = await iframe.getAttribute("sandbox");
  assert.ok(!/allow-popups|allow-top-navigation/.test(sandbox), sandbox);
  await page.getByText("김치찌개 끓이는 법").first().waitFor();
  ok(`${label}: 공유 문구에서 주소 추출·재생·제목 보강`);

  // 2) 광고 링크 차단
  const frame = page.frameLocator(".player iframe");
  await frame.locator("#ad").click();
  await frame.locator("#top").click({ noWaitAfter: true }).catch(() => {});
  const opened = await page.frames()[1].evaluate(() => window.open("https://ads.example.com/popup") === null);
  await page.waitForTimeout(800);
  assert.equal(ctx.pages().length, 1, "새 창이 열리면 안 됨");
  assert.equal(new URL(page.url()).host, new URL(BASE).host, "화면이 다른 곳으로 이동하면 안 됨");
  assert.ok(opened, "window.open은 null이어야 함");
  ok(`${label}: 광고 링크(새 창·화면 이동·window.open) 모두 차단`);

  // 3) 즐겨찾기 저장 → 폴더·메모·시작 위치
  await page.getByRole("button", { name: "☆ 다시 볼 영상" }).click();
  await page.locator(".toast").getByRole("button", { name: "폴더·메모" }).click();
  // 처음엔 폴더가 없으니 [＋ 새 폴더]로 만들기
  await page.getByRole("radio", { name: "폴더 없음" }).waitFor();
  await page.getByRole("radio", { name: "＋ 새 폴더" }).click();
  await page.getByLabel("새 폴더 이름").fill("요리");
  await page.getByLabel("시작 위치").fill("1:30");
  await page.getByLabel("메모").fill("7분부터 양념 비율");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByRole("button", { name: /📁 요리 1/ }).waitFor();
  await page.screenshot({ path: `${OUT}/${label}-playing.png` });
  ok(`${label}: 즐겨찾기 저장 + 폴더·메모·시작 위치 편집`);

  // 4) 두 번째 영상(Vimeo) + Twitch parent
  await page.fill('input[aria-label="동영상 주소"]', "https://vimeo.com/76979871");
  await page.click("button.go");
  await page.waitForFunction(() => document.querySelector(".player iframe")?.getAttribute("src")?.includes("player.vimeo.com"));
  await page.getByRole("button", { name: "☆ 다시 볼 영상" }).click();
  await page.fill('input[aria-label="동영상 주소"]', "https://www.twitch.tv/videos/123456789");
  await page.click("button.go");
  await page.waitForFunction(() => /parent=localhost/.test(document.querySelector(".player iframe")?.getAttribute("src") ?? ""));
  ok(`${label}: Vimeo·Twitch 재생 주소 (Twitch parent=도메인)`);

  // 5) 새로고침 후 유지, 카드 눌러 저장한 시작 위치로 재생
  await page.reload();
  await page.getByRole("button", { name: /전체 2/ }).waitFor();
  await page.getByRole("button", { name: /📁 요리 1/ }).click();
  await page.locator(".card .cardmain").first().click();
  await page.waitForFunction(() => /dQw4w9WgXcQ\?.*start=90/.test(document.querySelector(".player iframe")?.getAttribute("src") ?? ""));
  await page.getByText("7분부터 양념 비율").waitFor();
  ok(`${label}: 새로고침 후 유지 · 폴더 필터 · 저장한 1:30부터 재생`);

  // 6) 검색
  await page.getByRole("button", { name: /전체 2/ }).click();
  await page.fill('input[aria-label="즐겨찾기 검색"]', "양념");
  assert.equal(await page.locator(".cards .card").count(), 1);
  await page.fill('input[aria-label="즐겨찾기 검색"]', "");
  ok(`${label}: 제목·메모 검색`);

  // 7) 삭제 → 되돌리기
  await page.locator(".card .edit").first().click();
  await page.getByRole("button", { name: "삭제" }).click();
  await page.getByRole("button", { name: /전체 1/ }).waitFor();
  await page.getByRole("button", { name: "되돌리기" }).click();
  await page.getByRole("button", { name: /전체 2/ }).waitFor();
  ok(`${label}: 삭제 후 되돌리기`);

  // 8) 최근 본 영상
  await page.getByRole("tab", { name: /최근 본 영상/ }).click();
  assert.equal(await page.locator(".cards .card").count(), 3);
  await page.screenshot({ path: `${OUT}/${label}-history.png` });
  ok(`${label}: 최근 본 영상 3개`);

  // 9) 화면 잠금
  await page.getByRole("button", { name: "🔒 화면 잠금" }).click();
  await page.locator(".lock").waitFor();
  ok(`${label}: 화면 잠금 덮개`);

  // 10) ?url= 바로 열기
  await page.goto(`${BASE}/?url=${encodeURIComponent("https://www.youtube.com/shorts/aaaaaaaaaaa")}`);
  await page.locator(".player.vertical iframe").waitFor();
  assert.equal(new URL(page.url()).search, "");
  ok(`${label}: ?url= 바로 열기 + Shorts 세로 화면`);

  // 11) YouTube 홈 주소 → 구체적 안내, 차단 모드 버튼 없음
  await page.fill('input[aria-label="동영상 주소"]', "https://m.youtube.com/");
  await page.click("button.go");
  await page.getByText("YouTube 영상 주소가 아닙니다").waitFor();
  assert.equal(await page.getByRole("button", { name: "차단 모드로 열기" }).count(), 0);
  await page.screenshot({ path: `${OUT}/${label}-hint.png` });
  ok(`${label}: YouTube 홈 주소 안내`);

  // 12) 단축 주소(naver.me) → 원래 주소로 바꿔 재생 (서버 응답은 가짜)
  await page.route("**/api/resolve**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url: "https://m.tv.naver.com/v/12345678" }) }),
  );
  await page.route(/tv\.naver\.com\/embed/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: FAKE_PLAYER }));
  await page.fill('input[aria-label="동영상 주소"]', "https://naver.me/AbCdEf");
  await page.click("button.go");
  await page.waitForFunction(() => /tv\.naver\.com\/embed\/12345678/.test(document.querySelector(".player iframe")?.getAttribute("src") ?? ""));
  ok(`${label}: naver.me 단축 주소 → 네이버TV 재생`);

  assert.deepEqual(errors, []);
  await ctx.close();
}

// ── 비밀번호: 로그인 전에는 API·?url= 모두 막히고, 로그인 후 ?url= 이 이어짐 ──
if (PASSWORD) {
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  const api = await page.request.get(`${BASE}/api/oembed?url=https://youtu.be/dQw4w9WgXcQ`);
  assert.equal(api.status(), 401);
  await page.goto(`${BASE}/?url=${encodeURIComponent("https://youtu.be/dQw4w9WgXcQ")}`);
  await page.waitForURL(/\/login\?next=/);
  await page.screenshot({ path: `${OUT}/login.png` });
  await page.fill('input[name="password"]', PASSWORD);
  await page.click("button.primary");
  await page.locator(".player iframe").waitFor();
  ok("로그인 전 API 401 · 로그인 후 ?url= 바로 열기 이어짐");
  // 로그아웃 → 다시 비밀번호 화면
  await page.locator("details.more summary").click();
  await page.getByRole("button", { name: /로그아웃/ }).click();
  await page.waitForURL(/\/login/);
  await page.goto(BASE);
  await page.waitForURL(/\/login/);
  ok("로그아웃 후 다시 비밀번호 필요");
  await ctx.close();
}

// ── 휴대폰 가로: 재생 중 영상만 화면 전체, 세로로 돌리면 원래 화면 ──
{
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE);
  if (PASSWORD) {
    await page.fill('input[name="password"]', PASSWORD);
    await page.click("button.primary");
  }
  await page.fill('input[aria-label="동영상 주소"]', "https://youtu.be/dQw4w9WgXcQ");
  await page.click("button.go");
  await page.locator(".player iframe").waitFor();
  const portrait = page.viewportSize();
  await page.setViewportSize({ width: portrait.height, height: portrait.width }); // 가로로 돌림
  await page.waitForTimeout(300);
  const box = await page.locator(".player").boundingBox();
  const vp = page.viewportSize();
  assert.ok(Math.abs(box.width - vp.width) < 2 && Math.abs(box.height - vp.height) < 2, JSON.stringify({ box, vp }));
  assert.equal(await page.locator("header.top").isVisible(), false);
  assert.equal(await page.locator(".nowinfo").isVisible(), false);
  await page.screenshot({ path: `${OUT}/landscape-playing.png` });
  ok("휴대폰 가로: 영상이 화면 전체, 상단바·정보 숨김");
  await page.setViewportSize(portrait); // 세로로 돌림
  await page.waitForTimeout(300);
  assert.equal(await page.locator("header.top").isVisible(), true);
  assert.equal(await page.locator(".nowinfo").isVisible(), true);
  ok("세로로 돌리면 원래 화면");
  // 재생 중이 아니면 가로여도 목록 화면 그대로
  await page.getByRole("button", { name: "✕ 닫기" }).click();
  await page.setViewportSize({ width: portrait.height, height: portrait.width });
  await page.waitForTimeout(300);
  assert.equal(await page.locator("header.top").isVisible(), true);
  ok("재생 중이 아닐 때 가로 화면은 목록 그대로");
  await ctx.close();
}

// ── 📺 TV로 보기 ──
async function login(page) {
  if (!PASSWORD) return;
  await page.fill('input[name="password"]', PASSWORD);
  await page.click("button.primary");
  await page.locator('input[aria-label="동영상 주소"]').waitFor();
}
async function playUrl(page, url) {
  await page.fill('input[aria-label="동영상 주소"]', url);
  await page.click("button.go");
}
{
  // 아이폰: 크롬캐스트 불가 안내 + YouTube 앱에서 열기 + AirPlay
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  await playUrl(page, "https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "📺 TV로 보기" }).click();
  await page.getByText("크롬캐스트로 바로 보낼 수 없습니다").waitFor();
  assert.equal(await page.getByRole("link", { name: "YouTube 앱에서 열기" }).getAttribute("href"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByText("화면 미러링").waitFor();
  await page.screenshot({ path: `${OUT}/cast-iphone.png` });
  ok("TV로 보기(아이폰): 불가 안내 · YouTube 앱 열기 · AirPlay 안내");
  await ctx.close();
}
{
  // 안드로이드 크롬: 크롬 메뉴 "전송" 안내
  const ctx = await browser.newContext({ ...devices["Pixel 7"], deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  await playUrl(page, "https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "📺 TV로 보기" }).click();
  await page.getByText("크롬에서 이 화면을 TV로 보내기").waitFor();
  await page.getByText("전송…").waitFor();
  await page.screenshot({ path: `${OUT}/cast-android.png` });
  ok("TV로 보기(안드로이드 크롬): 크롬 메뉴 전송 안내");
  await ctx.close();
}
{
  // PC 크롬 + 영상 파일: Cast SDK로 직접 전송 (SDK는 가짜로 바꿔 끼움)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await setup(ctx);
  await ctx.route(/gstatic\.com\/cv\/js\/sender/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `
        window.chrome = window.chrome || {};
        window.chrome.cast = {
          media: { DEFAULT_MEDIA_RECEIVER_APP_ID: "CC1AD845",
            MediaInfo: function (u, m) { this.contentId = u; this.contentType = m; },
            GenericMediaMetadata: function () {}, LoadRequest: function (mi) { this.media = mi; } },
          AutoJoinPolicy: { ORIGIN_SCOPED: "origin_scoped" } };
        window.cast = { framework: { CastContext: { getInstance: () => ({
          setOptions() {}, requestSession: async () => {},
          getCurrentSession: () => ({ loadMedia: async (r) => { window.__castLoaded = r; }, getCastDevice: () => ({ friendlyName: "거실 TV" }) }) }) } } };
        window.__onGCastApiAvailable(true);`,
    }),
  );
  await ctx.route(/cdn\.example\.com/, (r) => r.fulfill({ status: 404, body: "" }));
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  await playUrl(page, "https://cdn.example.com/media/trip.mp4");
  await page.getByRole("button", { name: "📺 TV로 보기" }).click();
  await page.getByRole("button", { name: "크롬캐스트로 보내기" }).click();
  await page.getByText("거실 TV에서 재생 중").waitFor();
  const loaded = await page.evaluate(() => window.__castLoaded);
  assert.equal(loaded.media.contentId, "https://cdn.example.com/media/trip.mp4");
  assert.equal(loaded.media.contentType, "video/mp4");
  assert.equal(loaded.media.metadata.title, "cdn.example.com · trip.mp4");
  ok("TV로 보기(PC 크롬 + 영상 파일): 크롬캐스트로 직접 전송");
  await ctx.close();
}

// ── 📲 단축어로 저장 → 앱을 열면 즐겨찾기에 들어감 (서버를 INBOX_DIR=… 로 띄웠을 때) ──
if (PASSWORD && process.env.E2E_INBOX) {
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  const req = ctx.request;
  const bad = await req.post(`${BASE}/api/save`, { headers: { "x-vidbox-key": "wrong" }, data: { url: "https://youtu.be/dQw4w9WgXcQ" } });
  assert.equal(bad.status(), 401);
  assert.match(await bad.text(), /비밀번호가 맞지 않습니다/);
  const notVideo = await req.post(`${BASE}/api/save`, { headers: { "x-vidbox-key": PASSWORD }, data: { url: "https://m.youtube.com/" } });
  assert.equal(notVideo.status(), 400);
  assert.match(await notVideo.text(), /YouTube 영상 주소가 아닙니다/);
  // 단축어가 보내는 것과 같은 요청: JSON {url: 공유 문구, folder}
  const r1 = await req.post(`${BASE}/api/save`, {
    headers: { "x-vidbox-key": PASSWORD },
    data: { url: "이거 봐 https://youtu.be/dQw4w9WgXcQ?t=95 재밌음", folder: "단축어" },
  });
  assert.equal(r1.status(), 200, await r1.text());
  assert.match(await r1.text(), /✅ VidBox에 저장했습니다[\s\S]*📁 단축어/);
  // 양식 + 본문 key 방식도 허용
  const r2 = await req.post(`${BASE}/api/save`, { form: { url: "https://vimeo.com/76979871", key: PASSWORD } });
  assert.equal(r2.status(), 200, await r2.text());
  // Facebook 릴스 앱 공유 주소 (스크린샷과 같은 경우). 개발 환경에선 facebook.com이 막혀 원래 주소로 못 풀어도 저장돼야 함
  const r3 = await req.post(`${BASE}/api/save`, {
    headers: { "x-vidbox-key": PASSWORD },
    data: { url: "https://www.facebook.com/share/r/1AbCdEfGhJ/?mibextid=wwXIfr" },
  });
  assert.equal(r3.status(), 200, await r3.text());
  assert.match(await r3.text(), /✅ VidBox에 저장했습니다\nFacebook 릴스/);
  ok("단축어 저장 API: 비밀번호 확인 · 영상 아닌 주소 거절 · JSON/양식 저장 · Facebook 릴스 공유 주소");

  // 로그인 안 한 상태에서 보관함 열람 불가
  const anon = await req.get(`${BASE}/api/inbox`);
  assert.equal(anon.status(), 401);

  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  await page.getByText("단축어로 저장한 영상 3개").waitFor();
  await page.getByRole("button", { name: /📁 단축어 1/ }).waitFor();
  await page.getByRole("button", { name: /전체 3/ }).waitFor();
  // Facebook 릴스: 제목·썸네일을 채움 → 누르면 원래 주소를 찾는 동안 썸네일 미리보기 → 바로 Facebook 플레이어 (▶ 한 번이면 재생)
  await page.route("**/api/resolve**", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.continue();
  });
  await page.getByText("오늘의 요리 릴스").first().click();
  await page.locator(".preview.vertical .pvimg img").waitFor();
  await page.screenshot({ path: `${OUT}/preview-facebook.png` });
  await page.waitForFunction(() => /facebook\.com\/plugins\/video\.php\?href=.*share%2Fr%2F1AbCdEfGhJ/.test(document.querySelector(".player.vertical iframe")?.getAttribute("src") ?? ""));
  assert.equal(await page.locator(".preview").count(), 0);
  assert.equal(
    await page.getByRole("link", { name: /Facebook 앱에서 보기/ }).getAttribute("href"),
    "https://www.facebook.com/share/r/1AbCdEfGhJ/",
  );
  await page.unroute("**/api/resolve**");
  assert.match(await page.locator(".player iframe").getAttribute("src"), /autoplay=false/);
  await page.getByRole("link", { name: /Facebook 앱에서 보기/ }).waitFor(); // 재생 후에도 앱으로 넘어가는 버튼
  // 세로/가로 바꾸기 → 저장된 영상이면 다음에도 그대로
  await page.getByRole("button", { name: "🖥 가로 화면" }).click();
  await page.locator(".player:not(.vertical) iframe").waitFor();
  await page.getByRole("button", { name: "✕ 닫기" }).click();
  await page.getByText("오늘의 요리 릴스").first().click();
  await page.locator(".player:not(.vertical) iframe").waitFor();
  await page.getByRole("button", { name: "📱 세로 화면" }).click();
  await page.locator(".player.vertical iframe").waitFor();
  await page.getByRole("button", { name: "✕ 닫기" }).click();
  // 시작 위치 1:35 유지
  await page.getByRole("button", { name: /📁 단축어 1/ }).click();
  await page.getByText(/1:35부터/).first().waitFor();
  await page.getByText("김치찌개 끓이는 법").first().waitFor(); // 제목 없이 저장된 영상은 앱이 제목을 채움
  await page.screenshot({ path: `${OUT}/shortcut-saved.png` });
  // 보관함은 비워짐 → 다시 열어도 중복으로 안 들어감
  const after = await page.request.get(`${BASE}/api/inbox`);
  assert.equal((await after.json()).items.length, 0);
  await page.reload();
  await page.getByRole("button", { name: /전체 3/ }).waitFor();
  ok("앱을 열면 단축어로 저장한 영상이 즐겨찾기에 들어감 (폴더·시작 위치 유지, 보관함 비움)");
  ok("Facebook 릴스: 제목·썸네일 채움 · 주소 찾는 동안 미리보기 → 바로 플레이어 / Facebook 앱에서 보기 · 세로/가로 바꾸기 기억");
  await ctx.close();
}

// ── 📤 공유: 아이폰 공유 창으로 넘어가는 내용 확인 (공유 창은 가짜로 바꿔 기록) ──
{
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  await ctx.addInitScript(() => {
    window.__shared = [];
    navigator.share = async (d) => { window.__shared.push(d); };
  });
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  // 영상 재생 → 📤 공유 (아직 즐겨찾기 아님)
  await playUrl(page, "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90");
  await page.getByText("김치찌개 끓이는 법").first().waitFor();
  await page.getByRole("button", { name: "📤 공유" }).click();
  let shared = await page.evaluate(() => window.__shared.at(-1));
  assert.equal(shared.url, "https://youtu.be/dQw4w9WgXcQ?t=90");
  assert.match(shared.text, /김치찌개 끓이는 법 \(1:30부터\)/);
  ok("공유(재생 화면): 원본 주소 + 시작 위치로 공유");

  // 즐겨찾기 + 폴더·메모 → 편집 창에서 공유
  await page.getByRole("button", { name: "☆ 다시 볼 영상" }).click();
  await page.locator(".toast").getByRole("button", { name: "폴더·메모" }).click();
  await page.getByRole("radio", { name: "＋ 새 폴더" }).click();
  await page.getByLabel("새 폴더 이름").fill("요리");
  await page.getByLabel("메모").fill("7분부터 양념 비율");
  await page.locator(".sheet").getByRole("button", { name: "📤 공유" }).click();
  shared = await page.evaluate(() => window.__shared.at(-1));
  assert.match(shared.text, /💬 7분부터 양념 비율/);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  ok("공유(편집 창): 메모까지 함께 공유");

  // 두 번째 영상도 요리 폴더에 → 폴더 목록 통째로 공유
  await playUrl(page, "https://vimeo.com/76979871");
  await page.getByRole("button", { name: "☆ 다시 볼 영상" }).click();
  await page.locator(".toast").getByRole("button", { name: "폴더·메모" }).click();
  // 이미 있는 폴더는 눌러서 고르기
  await page.getByRole("radio", { name: "📁 요리" }).click();
  await page.screenshot({ path: `${OUT}/edit-folder.png` });
  assert.equal(await page.getByRole("radio", { name: "📁 요리" }).getAttribute("aria-checked"), "true");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByRole("button", { name: /📁 요리 2/ }).click();
  await page.getByRole("button", { name: /목록 공유/ }).click();
  shared = await page.evaluate(() => window.__shared.at(-1));
  assert.match(shared.text, /^🎬 다시 볼 영상 · 📁 요리 \(2개\)/);
  assert.match(shared.text, /https:\/\/youtu\.be\/dQw4w9WgXcQ\?t=90/);
  assert.match(shared.text, /https:\/\/vimeo\.com\/76979871/);
  await page.screenshot({ path: `${OUT}/share-list.png` });
  ok("공유(목록): 폴더의 영상 2개를 메시지 한 통으로");
  await ctx.close();
}

{
  // 🔒 폴더 잠금: 로그인 비밀번호로 열기 (비밀번호가 없는 환경에선 잠금 버튼이 안 나옴)
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  const saveTo = async (url, folderName, isNew) => {
    await playUrl(page, url);
    await page.getByRole("button", { name: "☆ 다시 볼 영상" }).click();
    await page.locator(".toast").getByRole("button", { name: "폴더·메모" }).click();
    if (isNew) {
      await page.getByRole("radio", { name: "＋ 새 폴더" }).click();
      await page.getByLabel("새 폴더 이름").fill(folderName);
    }
    await page.getByRole("button", { name: "저장", exact: true }).click();
  };
  await saveTo("https://youtu.be/dQw4w9WgXcQ", "비밀", true);
  await saveTo("https://vimeo.com/76979871", "", false);
  await page.getByRole("button", { name: "✕ 닫기" }).click();
  await page.getByRole("button", { name: /전체 2/ }).waitFor();
  await page.locator("details.more summary").click();
  if (!PASSWORD) {
    assert.equal(await page.getByRole("button", { name: "🔒 잠그기" }).count(), 0);
    ok("폴더 잠금: 앱 비밀번호가 없으면 잠금 버튼 숨김");
  } else {
    await page.locator(".folders li", { hasText: "비밀" }).getByRole("button", { name: "🔒 잠그기" }).click();
    // 잠그면: 칩은 🔒, 전체 1개, 최근 본 영상에서도 숨김
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).waitFor();
    await page.getByRole("button", { name: /전체 1/ }).waitFor();
    await page.getByRole("tab", { name: /최근 본 영상 1/ }).waitFor();
    // 새로고침해도 잠김 유지
    await page.reload();
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByLabel("비밀번호").fill("wrong-password");
    await page.getByRole("button", { name: "열기", exact: true }).click();
    await page.getByText("비밀번호가 맞지 않습니다.").waitFor();
    await page.screenshot({ path: `${OUT}/folder-lock.png` });
    await page.getByLabel("비밀번호").fill(PASSWORD);
    await page.getByRole("button", { name: "열기", exact: true }).click();
    await page.getByRole("button", { name: /🔓 비밀 1/ }).waitFor();
    await page.locator(".cards .ctitle", { hasText: "김치찌개 끓이는 법" }).first().waitFor();
    // 열린 폴더의 영상을 재생하다가 [전체]로 가면 → 다시 잠기고, 재생 화면도 닫힘
    await page.locator(".cards .cardmain").first().click();
    await page.locator(".player iframe").waitFor();
    await page.getByRole("button", { name: /^전체/ }).click();
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).waitFor();
    await page.getByRole("button", { name: /전체 1/ }).waitFor();
    assert.equal(await page.locator(".player").count(), 0);
    // 다시 열 때는 비밀번호를 또 물음 → 열고 [최근 본 영상]으로 가도 다시 잠김
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByLabel("비밀번호").fill(PASSWORD);
    await page.getByRole("button", { name: "열기", exact: true }).click();
    await page.getByRole("button", { name: /🔓 비밀 1/ }).waitFor();
    await page.getByRole("tab", { name: /최근 본 영상/ }).click();
    await page.getByRole("tab", { name: /최근 본 영상 1/ }).waitFor();
    await page.getByRole("tab", { name: /다시 볼 영상/ }).click();
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).waitFor();
    // [🔒 잠그기] 칩으로도 바로 잠김
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByLabel("비밀번호").fill(PASSWORD);
    await page.getByRole("button", { name: "열기", exact: true }).click();
    await page.locator(".chips").getByRole("button", { name: "🔒 잠그기" }).click();
    await page.getByRole("button", { name: /전체 1/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).count(), 1);
    ok("폴더 잠금: 숨김 · 비밀번호로 열기(틀리면 안내) · 전체/다른 곳으로 가면 다시 잠김(재생도 닫힘) · 잠그기 칩");

    // Face ID: 가상 생체 인증기(아이폰 Face ID 역할)로 등록 → 잠긴 폴더를 누르면 비밀번호 없이 바로 열림
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    await page.reload();
    await page.locator("details.more summary").click();
    await page.getByRole("button", { name: "Face ID 등록", exact: true }).click();
    await page.getByLabel("비밀번호").fill("wrong-password");
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByText("비밀번호가 맞지 않습니다.").waitFor();
    await page.getByLabel("비밀번호").fill(PASSWORD);
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByRole("button", { name: "Face ID 등록하기" }).click();
    await page.getByText(/Face ID를 등록했습니다/).waitFor();
    await page.getByRole("button", { name: "Face ID 끄기" }).waitFor();
    await page.locator("details.more summary").click();
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByRole("button", { name: /🔓 비밀 1/ }).waitFor();
    assert.equal(await page.getByLabel("비밀번호").count(), 0, "Face ID면 비밀번호 창 없이 열려야 함");
    // 다른 곳으로 가면 다시 잠기고, 다시 누르면 또 Face ID
    await page.getByRole("button", { name: /^전체/ }).click();
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByRole("button", { name: /🔓 비밀 1/ }).waitFor();
    await page.getByRole("button", { name: /^전체/ }).click();
    // Face ID 실패(얼굴 인식 안 됨) → 비밀번호 창으로 넘어감, 거기서 Face ID 다시 시도 버튼도 있음
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
    await page.getByRole("button", { name: "잠긴 폴더 비밀 열기" }).click();
    await page.getByLabel("비밀번호").waitFor();
    await page.getByRole("button", { name: "😀 Face ID로 열기" }).waitFor();
    await page.screenshot({ path: `${OUT}/faceid-fallback.png` });
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
    await page.waitForTimeout(300); // 다음 챌린지 미리 받기
    await page.getByRole("button", { name: "😀 Face ID로 열기" }).click();
    await page.getByRole("button", { name: /🔓 비밀 1/ }).waitFor();
    // 서버에 위조 티켓을 보내면 거절
    const forged = await page.evaluate(async () => {
      const r = await fetch("/api/faceid", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unlock", ticket: "x.y", credential: { clientDataJSON: btoa(JSON.stringify({ challenge: "zz" })) } }) });
      return r.status;
    });
    assert.notEqual(forged, 200);
    ok("Face ID: 비밀번호 확인 후 등록 · 잠긴 폴더 누르면 바로 열림 · 실패 시 비밀번호 창 · 위조 거절");
  }
  await ctx.close();
}

{
  // 홈 화면 앱이 예전 버전으로 떠 있다가 새 배포가 생기면: 화면으로 돌아올 때 한 번만 새로 불러옴, 영상 재생 중엔 안 함
  const ctx = await browser.newContext({ ...devices["iPhone 17 Pro"], deviceScaleFactor: 1 });
  await setup(ctx);
  let build = "dev";
  await ctx.route("**/api/version", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ build }) }));
  const page = await ctx.newPage();
  await page.goto(BASE);
  await login(page);
  await page.locator('input[aria-label="동영상 주소"]').waitFor();
  await page.evaluate(() => (window.__old = true));
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  // 재생 중에는 새로 불러오지 않음
  await playUrl(page, "https://youtu.be/dQw4w9WgXcQ");
  await page.locator(".player iframe").waitFor();
  build = "new-1";
  await back();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.__old), true);
  // 영상을 닫고 돌아오면 새로 불러옴
  await page.getByRole("button", { name: /닫기/ }).first().click();
  await Promise.all([page.waitForEvent("load"), back()]);
  assert.equal(await page.evaluate(() => window.__old), undefined);
  // 같은 버전으로 또 돌아와도 다시 불러오지 않음 (무한 새로고침 방지)
  await page.locator('input[aria-label="동영상 주소"]').waitFor();
  await page.evaluate(() => (window.__old = true));
  await back();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.__old), true);
  ok("새 버전 배포 후 앱으로 돌아오면 자동 새로고침 (재생 중엔 안 함 · 한 번만)");
  await ctx.close();
}

await browser.close();
console.log(`\n${results.length}개 항목 통과`);
