// Pose metrics for preview.json: foot clearance, per-frame foot travel, contact
// misses, for the 20 registered moves, three ways (base build / mocap off / on).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const CUR = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const BASE = process.env.TDM_BASE_HTML ? 'file://' + process.env.TDM_BASE_HTML + '?tdmtest' : null;
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const MOVES = 'body,scissors,double,elastico,roulette,inside,outside,sole,pull,v,l,cruyff,stop,burst,fake,drag,toe,cut,tripleScissors,halfTurn'.split(',');
const OUT = process.argv[2] || path.join(ROOT, 'shots-mocap', 'preview.json');

async function open(browser, url) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  return { page, errors };
}
async function statsFor(page, move, on) {
  return page.evaluate(([m, on]) => {
    const x = window.__TDM_TEST, o = x.getDraft();
    if (x.RIG.setMocap) x.RIG.setMocap(on === 'on' ? true : false);
    x.setDraftSilent({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
    const s = x.LAB.get();
    let minFoot = 9, maxStep = 0, prev = null, finite = true;
    for (const f of s.frames) {
      const j = x.RIG.pose(f, true);
      if (!j.every(k => k.p.every(Number.isFinite) && k.q.every(Number.isFinite))) finite = false;
      minFoot = Math.min(minFoot, j[13].p[1], j[16].p[1]);
      if (prev) maxStep = Math.max(maxStep, Math.hypot(...j[13].p.map((v, i) => v - prev[13].p[i])), Math.hypot(...j[16].p.map((v, i) => v - prev[16].p[i])));
      prev = j;
    }
    return { move: m, frames: s.frames.length, misses: s.stats.misses, finite, minFoot: +minFoot.toFixed(3), maxStep: +maxStep.toFixed(3) };
  }, [move, on]);
}
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const report = { moves: {}, errors: {} };
  const cur = await open(browser, CUR);
  for (const move of MOVES) {
    report.moves[move] = {};
    report.moves[move].off = await statsFor(cur.page, move, 'off');
    report.moves[move].on = await statsFor(cur.page, move, 'on');
  }
  report.errors.current = cur.errors;
  if (BASE) {
    const base = await open(browser, BASE);
    for (const move of MOVES) report.moves[move].base = await statsFor(base.page, move, 'off');
    report.errors.base = base.errors;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  const bad = MOVES.filter(m => Object.values(report.moves[m]).some(v => v.misses || !v.finite));
  console.log('moves', MOVES.length, 'problem moves', JSON.stringify(bad), 'errors', JSON.stringify(report.errors));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
