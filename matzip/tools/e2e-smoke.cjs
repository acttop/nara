const { chromium, devices } = require('playwright');
const S = process.env.SHOT_DIR || '/tmp/';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], geolocation: { latitude: 37.5665, longitude: 126.978 }, permissions: ['geolocation'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto((process.env.BASE || 'http://localhost:3100') + '/'); await p.waitForTimeout(1200);
  const tabs = await p.locator('nav button, .tabbar button').allInnerTexts();
  console.log('tabs:', tabs.map(t => t.replace(/\s+/g, ' ')));
  await p.getByRole('button', { name: /찾기/ }).last().click(); await p.waitForTimeout(500);
  console.log('title:', await p.locator('h1').innerText());
  // 주변 검색 후 이름·링크 갔다가 돌아와도 결과 유지
  await p.getByRole('button', { name: '검색', exact: true }).click(); await p.waitForTimeout(1200);
  const nearCount = await p.locator('.list > li').count();
  await p.getByRole('button', { name: /이름·링크/ }).click(); await p.waitForTimeout(300);
  await p.getByPlaceholder('예) 만선호프 을지로').fill('국밥'); await p.getByPlaceholder('예) 만선호프 을지로').press('Enter'); await p.waitForTimeout(1200);
  console.log('name results text:', await p.locator('.find-name .list-head').first().innerText().catch(() => 'none'));
  await p.screenshot({ path: S + 'find-name.png' });
  await p.getByRole('button', { name: /내 주변/ }).click(); await p.waitForTimeout(500);
  console.log('near results before/after:', nearCount, await p.locator('.list > li:visible').count());
  await p.getByRole('button', { name: /이름·링크/ }).click(); await p.waitForTimeout(300);
  console.log('name query kept:', await p.getByPlaceholder('예) 만선호프 을지로').inputValue());
  // ?add= 공유 링크 진입
  const p2 = await ctx.newPage();
  await p2.goto((process.env.BASE || 'http://localhost:3100') + '/?add=' + encodeURIComponent('[네이버 지도] 만선호프 https://naver.me/abc')); await p2.waitForTimeout(2000);
  console.log('add→ title:', await p2.locator('h1').innerText(), '| on:', await p2.locator('.scope-toggle .on').innerText(), '| textarea:', (await p2.locator('textarea').inputValue()).slice(0, 30));
  console.log('add→ banner/candidates:', await p2.locator('.saved-banner, .resolve-info').first().innerText().catch(() => 'none'));
  await p2.screenshot({ path: S + 'find-add.png' });
  console.log('errors:', errs);
  await b.close();
})();
