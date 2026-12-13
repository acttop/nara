// VidBox 화면 시험 (Playwright). 개발 컨테이너는 YouTube 등이 차단되어 있어 플레이어·oEmbed를 가짜 응답으로 바꿔 검증한다.
// 사용: npm run build && npm start (포트 3200) 후  node tools/e2e.mjs [출력폴더]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// 컨테이너에 전역 설치된 playwright를 쓰기 위해 require 사용
const { chromium, devices } = require("playwright");
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://localhost:3200";
const OUT = process.argv[2] ?? ".";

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
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ title: "김치찌개 끓이는 법", thumb: null }) }),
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
  await page.getByLabel("폴더").fill("요리");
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

await browser.close();
console.log(`\n${results.length}개 항목 통과`);
