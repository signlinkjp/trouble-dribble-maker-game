// Dribble Maker — arm close-up preview for visual checking.
// Renders each move at N phases from three angles (rear 3/4, side, front 3/4)
// with the captured-motion layer off and on, so arm/elbow posture can be
// inspected frame by frame.
//
//   PATH=/workspace/.tools/node/bin:$PATH NODE_PATH=<playwright-core> \
//     node tools/arm-preview.cjs <outDir> [moves] [frames] [scale]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-arm');
const MOVES = (process.argv[3] || 'body,scissors,elastico,roulette').split(',');
const N = +(process.argv[4] || 8);
const SCALE = +(process.argv[5] || process.env.PREVIEW_SCALE || 215);
const VARIANTS = (process.env.VARIANTS || 'off,on').split(',');
const ANGLES = { rear: 0.42, side: Math.PI / 2 + 0.12, front: Math.PI - 0.42 };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 560, height: 520 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  await page.evaluate(() => {
    document.getElementById('splash').style.display = 'none';
    document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
    document.getElementById('trail').checked = false;
  });
  await page.waitForTimeout(1200);
  const stats = [];
  for (const move of MOVES) {
    for (const variant of VARIANTS) {
      await page.evaluate(([m, on]) => {
        const x = window.__TDM_TEST, o = x.getDraft();
        x.RIG.setMocap(on === 'on' ? true : on === 'full' ? 'full' : false);
        x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      }, [move, variant]);
      const total = await page.evaluate(() => window.__TDM_TEST.LAB.get().frames.length / 120);
      stats.push(await page.evaluate((m) => ({ move: m, frames: window.__TDM_TEST.LAB.get().frames.length, misses: window.__TDM_TEST.LAB.get().stats.misses }), move));
      for (const [aname, a] of Object.entries(ANGLES)) {
        for (let i = 0; i < N; i++) {
          const u = N === 1 ? .5 : .06 + i * (.88 / (N - 1));
          await page.evaluate(([t, sc, ang]) => {
            const x = window.__TDM_TEST, s = x.sample(t);
            x.cam({ x: s.x, z: s.z, a: ang, e: .16, scale: sc });
            x.setTime(t);
          }, [total * u, SCALE, a]);
          await page.evaluate(() => window.__TDM_TEST.draw());
          await page.locator('#pitch').screenshot({ path: path.join(OUT, `${move}_${variant}_${aname}_${i}.png`) });
        }
    }
    }
    console.log(move, 'ok');
  }
  fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify({ stats, errors }, null, 2));
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
