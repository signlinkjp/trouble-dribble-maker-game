// Quick contact audit: prints every authored contact for all moves with its
// surface error, reach clamp and the geometry behind it.
//   node tools/contact-audit.cjs [foot] [dir]
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const FOOT = process.argv[2] || 'R', DIR = process.argv[3] || 'forward';

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 420 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  await page.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  const out = await page.evaluate(([foot, dir]) => {
    const x = window.__TDM_TEST, o = x.getDraft(), rows = [];
    for (const [move] of x.moves) {
      x.setDraftSilent({ ...o, steps: [{ move, dir, foot, pace: 1 }], defense: 'none' });
      const s = x.LAB.get();
      for (const e of s.events) {
        const f = x.sample(e.t);
        const hip = x.LAB.hipAt(f, e.side);
        const p = e.point;
        rows.push({
          move, u: +e.u.toFixed(2), side: e.side, part: e.part, ok: e.accepted,
          errMm: +(e.error * 1000).toFixed(1), reach: e.reach,
          foot: p.map(v => +v.toFixed(2)),
          hip: hip.map(v => +v.toFixed(2)),
          horiz: +Math.hypot(p[0] - hip[0], p[2] - hip[2]).toFixed(2),
          ball: [+f.ballX.toFixed(2), +f.ballZ.toFixed(2)],
          rel: [+(f.ballX - f.x).toFixed(2), +(f.ballZ - f.z).toFixed(2)],
          hipY: +f.hips.y.toFixed(2),
        });
      }
      rows.push({ move, sep: true, ball: [+s.stats.maxDistance.toFixed(2)] });
    }
    return rows;
  }, [FOOT, DIR]);
  let bad = 0;
  for (const r of out) {
    if (r.sep) { console.log(`-- ${r.move} maxBallDist ${r.ball[0]}`); continue; }
    if (!r.ok) bad++;
    console.log(`${r.ok ? '  ' : '!!'} ${r.move.padEnd(16)} u=${r.u} ${String(r.side).padEnd(2)} ${r.part.padEnd(8)} err=${r.errMm}mm reach=${r.reach} foot=${r.foot} hip=${r.hip} horiz=${r.horiz} rel=${r.rel} hipY=${r.hipY}`);
  }
  console.log(`misses: ${bad}`, errs.length ? 'ERRORS: ' + errs.join(' | ') : '');
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
