// Dribble Maker — motion coverage check (Node.js + Playwright core)
//
// Renders with real WebGL (SwiftShader) and walks every registered move with
// every foot setting and three directions, plus mixed sequences, checking:
//   - every generated pose is finite
//   - every authored ball contact is reached (no reach clamp) and the shoe
//     surface is on the ball (surface error in mm)
//   - the ball stays within reach of the player
//   - no page errors
// and writes one screenshot per move family plus a JSON report.
//
//   NODE_PATH=work/_pwe2e/node_modules node tools/motion-check.cjs [outDir]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-motion');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  await page.evaluate(() => { document.getElementById('splash').style.display = 'none'; document.querySelector('[data-go=editor]').click(); });
  await page.waitForTimeout(300);

  const report = await page.evaluate(() => {
    const x = window.__TDM_TEST, orig = x.getDraft();
    const rows = [];
    const feet = ['R', 'L', 'A'], dirs = ['forward', 'right', 'back'];
    let worstError = 0, worstMove = null, poses = 0, nonFinite = 0;
    for (const [move] of x.moves) {
      for (const foot of feet) {
        for (const dir of dirs) {
          x.setDraftSilent({ ...orig, steps: [{ move, dir, foot, pace: 1 }], defense: 'none' });
          const s = x.LAB.get();
          const finite = s.frames.every(f => x.RIG.pose(f, true).every(j => j.p.every(Number.isFinite) && j.q.every(Number.isFinite)));
          poses += s.frames.length;
          if (!finite) nonFinite++;
          for (const e of s.events) {
            if (e.skipped) continue;   // defender took the ball away; not a choreography miss
            if (!e.accepted || e.reach) rows.push({ move, foot, dir, u: +e.u.toFixed(2), part: e.part, reason: e.reach ? 'reach' : 'surface', errorMm: +(e.error * 1000).toFixed(1) });
            if (e.accepted) { const mm = e.error * 1000; if (mm > worstError) { worstError = mm; worstMove = `${move}/${foot}/${dir}`; } }
          }
          if (s.stats.maxDistance > 1.35) rows.push({ move, foot, dir, reason: 'ball-distance', maxDistance: +s.stats.maxDistance.toFixed(2) });
        }
      }
    }
    // mixed sequence with a reacting defender
    const seq = [];
    for (let i = 0; i < 24; i++) seq.push({ move: x.moves[i % 50][0], dir: ['forward', 'right', 'left', 'back'][i % 4], foot: i % 2 ? 'L' : 'R', pace: 1 });
    x.setDraftSilent({ ...orig, steps: seq, defense: 'react' });
    const mixed = x.LAB.get();
    const mixedOk = mixed.frames.every(f => x.RIG.pose(f, true).every(j => j.p.every(Number.isFinite)));
    const mixedMisses = mixed.events.filter(e => !e.accepted && !e.skipped).length;
    x.setDraft(orig);
    return {
      moves: x.moves.length, feet, dirs, poses, nonFinite,
      worstSurfaceErrorMm: +worstError.toFixed(1), worstMove,
      problems: rows, mixed: { frames: mixed.frames.length, finite: mixedOk, misses: mixedMisses, attempts: mixed.events.length },
      contacts: rows.length,
    };
  });

  // representative screenshots, three phases each, view used by the app (rear 3/4)
  const shots = [];
  await page.evaluate(() => { document.getElementById('splash').style.display = 'none'; });
  for (const move of ['scissors', 'elastico', 'roulette', 'cruyff', 'pull', 'burst']) {
    await page.evaluate((m) => {
      const x = window.__TDM_TEST, o = x.getDraft();
      x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      document.getElementById('trail').checked = false;
    }, move);
    const total = await page.evaluate(() => window.__TDM_TEST.LAB.get().frames.length / 120);
    for (const [i, u] of [0.25, 0.5, 0.75].entries()) {
      await page.evaluate(([t, u]) => { const x = window.__TDM_TEST, s = x.sample(t); x.cam({ x: s.x, z: s.z, a: 3.6, e: .2, scale: 175 }); x.setTime(t); }, [total * u, u]);
      const f = path.join(OUT, `${move}-${i + 1}.png`);
      await page.locator('#pitch').screenshot({ path: f });
      shots.push(f);
    }
  }
  await page.evaluate(() => window.__TDM_TEST.cam(null));

  const pass = report.nonFinite === 0 && report.problems.length === 0 && report.mixed.finite && report.mixed.misses === 0 && errors.length === 0;
  const out = { page: PAGE, renderer: 'webgl', ...report, shots, errors, pass };
  fs.writeFileSync(path.join(OUT, 'motion-check.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log(pass ? 'MOTION CHECK PASS' : 'MOTION CHECK FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(1); });
