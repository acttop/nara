// 중복 저장 안내·합치기 iPhone 화면 시험 (MATZIP_MOCK=1 서버 필요)
// 카카오·Google로 각각 저장된 "고기리막국수" 2건 → [내 맛집] 상단 안내 → 합치기 → 1건(별점·종류 모두 남음)
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3100';
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) process.exitCode = 1; };
const mk = (id, kakaoId, extra) => ({
  id, kakaoId, name: '고기리막국수', category: '국수', categoryPath: '음식점 > 한식 > 국수', address: '', roadAddress: '경기 용인시 수지구 이종무로 157',
  phone: '', lat: 37.3601, lng: 127.0702, kakaoUrl: '', status: 'want', myRating: 0, menus: [], tags: [], memo: '', visits: [], links: [],
  info: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', ...extra,
});

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/');
  await p.evaluate((rows) => localStorage.setItem('matzip.places.v1', JSON.stringify(rows)), [
    mk('p_a', '123', { myRating: 4 }),
    mk('p_b', 'g:ChIJabc', { kind: '한식', lat: 37.3602, createdAt: '2026-12-12T00:00:00Z' }),
  ]);
  await p.reload(); await p.waitForTimeout(1200);
  const banner = p.locator('.dup-banner');
  ok(await banner.isVisible(), '중복 안내 표시');
  console.log('banner:', (await banner.innerText()).replace(/\s+/g, ' '));
  p.once('dialog', (d) => d.accept());
  await banner.locator('button', { hasText: '합치기' }).click(); await p.waitForTimeout(500);
  ok(!(await banner.isVisible().catch(() => false)), '합친 뒤 안내 사라짐');
  const rows = await p.evaluate(() => JSON.parse(localStorage.getItem('matzip.places.v1')));
  ok(rows.length === 1 && rows[0].myRating === 4 && rows[0].kind === '한식', `1건으로 합침 · 별점 4 · 한식 (${JSON.stringify(rows.map((r) => [r.id, r.myRating, r.kind]))})`);
  ok((await p.locator('.stats button').first().innerText()).startsWith('1'), '내 맛집 1곳');
  ok(errs.length === 0, `페이지 오류 없음 ${JSON.stringify(errs)}`);
  await b.close();
})();
