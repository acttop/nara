// [가볼 곳] 탭 iPhone 화면 시험 (MATZIP_MOCK=1 서버 필요)
// 국내 추가(이름 검색) → 해외 추가(Google) → 나라·종류 묶음 → 맛집 목록과 분리 → 맛집으로 옮기기 → ?add=&list=spot 진입
const { chromium, devices } = require('playwright');
const S = process.env.SHOT_DIR || '/tmp/';
const BASE = process.env.BASE || 'http://localhost:3100';
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) process.exitCode = 1; };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], geolocation: { latitude: 37.5665, longitude: 126.978 }, permissions: ['geolocation'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/'); await p.waitForTimeout(1200);

  const tabs = (await p.locator('.tabbar button').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  console.log('tabs:', tabs);
  ok(tabs.length === 5 && tabs[1].includes('가볼 곳'), '하단 탭 5개, 두 번째가 가볼 곳');

  // 맛집 1곳 저장 (찾기 → 이름·링크)
  await p.locator('.tabbar button', { hasText: '찾기' }).click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: /이름·링크/ }).click(); await p.waitForTimeout(200);
  await p.getByPlaceholder('예) 만선호프 을지로').fill('국밥'); await p.getByPlaceholder('예) 만선호프 을지로').press('Enter'); await p.waitForTimeout(1000);
  await p.locator('.find-name .list .card-main').first().click(); await p.waitForTimeout(500);
  ok((await p.locator('.sheet-head strong').innerText()) === '맛집 저장', '찾기 탭에서 저장하면 맛집');
  await p.locator('.sheet-head .link-btn.strong').click(); await p.waitForTimeout(300);

  // 가볼 곳 → 국내 추가
  await p.locator('.tabbar button', { hasText: '가볼 곳' }).click(); await p.waitForTimeout(300);
  ok((await p.locator('h1').innerText()) === '가고 싶은 곳', '제목 가고 싶은 곳');
  await p.screenshot({ path: S + 'spots-empty.png' });
  const addSpot = async (q, placeholder) => {
    const box = p.getByPlaceholder(placeholder);
    await box.fill(q); await box.press('Enter'); await p.waitForTimeout(1000);
    const card = p.locator('.spot-add .list .card').first();
    const meta = await card.locator('.muted.small').first().innerText();
    await card.locator('.card-main').click(); await p.waitForTimeout(500);
    const head = await p.locator('.sheet-head strong').innerText();
    await p.locator('.sheet-head .link-btn.strong').click(); await p.waitForTimeout(300);
    return { meta, head };
  };
  await p.getByRole('button', { name: /국내 가고 싶은 곳 추가/ }).click(); await p.waitForTimeout(300);
  let r = await addSpot('고궁', '예) 경복궁, 남이섬');
  console.log('국내 후보:', r.meta);
  ok(r.meta.includes('관광명소') && r.head === '가볼 곳 저장', '고궁 → 🏛️ 관광명소, 가볼 곳 저장 화면');
  r = await addSpot('숲공원', '예) 경복궁, 남이섬');
  ok(r.meta.includes('자연·공원'), '숲공원 → 🌳 자연·공원');
  r = await addSpot('미술관', '예) 경복궁, 남이섬');
  await p.getByRole('button', { name: '추가 닫기' }).click(); await p.waitForTimeout(300);
  const domesticCards = await p.locator('.tab > .list > li').count();
  const areas = await p.locator('[aria-label="지역"] .chip').allInnerTexts();
  console.log('국내 지역 칩:', areas.map((t) => t.replace(/\s+/g, ' ')));
  ok(domesticCards === 3, `국내 3곳 (실제 ${domesticCards})`);
  ok(areas.some((a) => a.startsWith('서울')) && areas.some((a) => a.startsWith('경기')) && areas.some((a) => a.startsWith('제주')), '시·도 묶음: 서울·경기·제주');
  await p.locator('[aria-label="종류"] .chip', { hasText: '자연·공원' }).click(); await p.waitForTimeout(200);
  ok((await p.locator('.tab > .list > li').count()) === 1, '종류 칩(자연·공원)으로 1곳만');
  await p.screenshot({ path: S + 'spots-domestic.png' });

  // 해외
  await p.getByRole('button', { name: /해외/ }).first().click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: /해외 가고 싶은 곳 추가/ }).click(); await p.waitForTimeout(300);
  r = await addSpot('성 전망대', '예) 오사카성, 에펠탑');
  console.log('해외 후보:', r.meta);
  r = await addSpot('타워', '예) 오사카성, 에펠탑');
  await p.getByRole('button', { name: '추가 닫기' }).click(); await p.waitForTimeout(300);
  const countries = (await p.locator('[aria-label="나라"] .chip').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  console.log('나라 칩:', countries);
  ok(countries.some((c) => c.startsWith('일본')) && countries.some((c) => c.startsWith('프랑스')), '나라 묶음: 일본·프랑스');
  const regionBtns = (await p.locator('.region-toggle button').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  console.log('국내/해외:', regionBtns);
  ok(regionBtns[0].includes('3') && regionBtns[1].includes('2'), '국내 3 / 해외 2');
  await p.getByRole('button', { name: '지도' }).click(); await p.waitForTimeout(1500);
  await p.screenshot({ path: S + 'spots-overseas-map.png' });
  await p.getByRole('button', { name: '목록' }).click(); await p.waitForTimeout(200);
  await p.screenshot({ path: S + 'spots-overseas.png' });

  // 맛집 탭에는 가볼 곳이 섞이지 않음
  await p.locator('.tabbar button', { hasText: '내 맛집' }).click(); await p.waitForTimeout(300);
  const mine = await p.locator('.stats button').first().innerText();
  ok(mine.replace(/\s+/g, ' ').startsWith('1'), `내 맛집 전체 1곳 (실제 ${mine.replace(/\s+/g, ' ')})`);

  // 가볼 곳 → 맛집으로 옮기기
  await p.locator('.tabbar button', { hasText: '가볼 곳' }).click(); await p.waitForTimeout(300);
  await p.locator('.tab > .list > li').first().click(); await p.waitForTimeout(500);
  ok((await p.locator('.sheet-head strong').innerText()) === '가볼 곳 정보', '상세: 가볼 곳 정보');
  ok((await p.locator('.sheet .field label', { hasText: '메뉴' }).count()) === 0, '가볼 곳 상세에는 메뉴 칸 없음');
  await p.screenshot({ path: S + 'spots-sheet.png' });
  await p.locator('.list-toggle button', { hasText: '맛집' }).click(); await p.waitForTimeout(200);
  await p.locator('.sheet-head .link-btn.strong').click(); await p.waitForTimeout(300);
  ok((await p.locator('.tab > .list > li').count()) === 2, '맛집으로 옮기면 가볼 곳(국내)에서 빠짐');
  await p.locator('.tabbar button', { hasText: '내 맛집' }).click(); await p.waitForTimeout(300);
  ok((await p.locator('.stats button').first().innerText()).startsWith('2'), '내 맛집 2곳으로 늘어남');

  // ?add=<공유 링크>&list=spot → 가볼 곳 추가 화면에서 바로 분석·저장
  const p2 = await ctx.newPage();
  p2.on('pageerror', (e) => errs.push(e.message));
  await p2.goto(BASE + '/?list=spot&add=' + encodeURIComponent('https://www.google.com/maps/place/샘플+숲공원/@37.83,127.51,17z')); await p2.waitForTimeout(2500);
  const banner = await p2.locator('.saved-banner').first().innerText().catch(() => 'none');
  console.log('add→', await p2.locator('h1').innerText(), '|', banner.replace(/\s+/g, ' '));
  ok((await p2.locator('h1').innerText()) === '가고 싶은 곳' && banner.includes('가볼 곳'), '?add&list=spot → 가볼 곳 탭에서 저장(이미 저장된 곳 안내)');

  ok(errs.length === 0, `페이지 오류 없음 ${JSON.stringify(errs)}`);
  await b.close();
})();
