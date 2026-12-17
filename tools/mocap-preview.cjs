// Dribble Maker — mocap / technique preview capture.
//
// Renders the same move at the same times for up to three builds so the
// screenshots can be compared frame by frame:
//
//   base  an older build (points at $TDM_BASE_HTML when set)
//   off   the current build with the captured-motion layer disabled
//   on    the current build with everything enabled
//
//   NODE_PATH=<playwright-core> node tools/mocap-preview.cjs <outDir> [moves] [scale]
//
// Output: <outDir>/<move>_<variant>_<i>.png plus <outDir>/preview.json with
// pose metrics (foot clearance, per-frame foot travel, contact misses).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const CUR = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const BASE = process.env.TDM_BASE_HTML ? 'file://' + process.env.TDM_BASE_HTML + '?tdmtest' : null;
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-mocap');
const MOVES = (process.argv[3] || 'body,scissors,double,elastico,roulette,cruyff,stop,burst').split(',');
const SCALE = +(process.argv[4] || 150);
const N = +(process.env.PREVIEW_FRAMES || 6);

const VIEW = { a: 3.55, e: .16 };

async function open(browser, url) {
  const context = await browser.newContext({ viewport: { width: 640, height: 420 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  await page.evaluate(() => {
    document.getElementById('splash').style.display = 'none';
    document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
    document.getElementById('trail').checked = false;
  });
  return { page, errors };
}

async function shoot(page, move, variant, on, outDir) {
  await page.evaluate(([m, on]) => {
    const x = window.__TDM_TEST, o = x.getDraft();
    if (x.RIG.setMocap) x.RIG.setMocap(on);
    x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
  }, [move, on]);
  const total = await page.evaluate(() => window.__TDM_TEST.LAB.get().frames.length / 120);
  const stats = await page.evaluate(([m]) => {
    const x = window.__TDM_TEST, s = x.LAB.get();
    let minFoot = 9, maxStep = 0, prev = null, finite = true;
    for (const f of s.frames) {
      const j = x.RIG.pose(f, true);
      if (!j.every(k => k.p.every(Number.isFinite) && k.q.every(Number.isFinite))) finite = false;
      minFoot = Math.min(minFoot, j[13].p[1], j[16].p[1]);
      if (prev) maxStep = Math.max(maxStep, Math.hypot(...j[13].p.map((v, i) => v - prev[13].p[i])), Math.hypot(...j[16].p.map((v, i) => v - prev[16].p[i])));
      prev = j;
    }
    return { move: m, frames: s.frames.length, misses: s.stats.misses, finite, minFoot: +minFoot.toFixed(3), maxStep: +maxStep.toFixed(3) };
  }, [move]);
  for (let i = 0; i < N; i++) {
    const u = N === 1 ? .5 : .10 + i * (.80 / (N - 1));
    await page.evaluate(([t, sc, view]) => {
      const x = window.__TDM_TEST, s = x.sample(t);
      x.cam({ x: s.x + Math.sin(s.heading) * .12, z: s.z + Math.cos(s.heading) * .12, a: view.a, e: view.e, scale: sc });
      x.setTime(t);
    }, [total * u, SCALE, VIEW]);
    await page.locator('#pitch').screenshot({ path: path.join(outDir, `${move}_${variant}_${i}.png`) });
  }
  return stats;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const report = { moves: {}, errors: {} };
  const cur = await open(browser, CUR);
  for (const move of MOVES) {
    report.moves[move] = {};
    report.moves[move]['off'] = await shoot(cur.page, move, 'off', false, OUT);
    report.moves[move]['on'] = await shoot(cur.page, move, 'on', true, OUT);
    console.log(move, JSON.stringify(report.moves[move]));
  }
  report.errors.current = cur.errors;
  if (BASE) {
    const base = await open(browser, BASE);
    for (const move of MOVES) {
      report.moves[move]['base'] = await shoot(base.page, move, 'base', false, OUT);
    }
    report.errors.base = base.errors;
  }
  fs.writeFileSync(path.join(OUT, 'preview.json'), JSON.stringify(report, null, 2));
  console.log('errors', JSON.stringify(report.errors));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
