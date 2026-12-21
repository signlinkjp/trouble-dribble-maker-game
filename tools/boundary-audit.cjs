// Step-boundary audit: walks a long draft and reports, per step boundary, how
// far each foot and the ball jump in one frame. Big jumps read as a pop.
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 400, height: 300 } })).newPage();
  page.on('pageerror', e => console.log('PAGEERR', String(e)));
  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction('!!window.__TDM_TEST');
  const out = await page.evaluate(() => {
    const x = window.__TDM_TEST, o = x.getDraft();
    const seq = x.moves.map(([m]) => ({ move: m, dir: 'forward', foot: 'R', pace: 1 }));
    x.setDraftSilent({ ...o, steps: seq, defense: 'none' });
    const sim = x.LAB.get(), rows = [];
    let prev = null;
    for (let i = 0; i < sim.frames.length; i++) {
      const f = sim.frames[i];
      const j = { L: f.feet['-1'], R: f.feet['1'] };
      if (prev) rows.push({
        t: +(i / 120).toFixed(3), idx: f.index,
        dL: Math.hypot(j.L.x - prev.L.x, j.L.z - prev.L.z),
        dR: Math.hypot(j.R.x - prev.R.x, j.R.z - prev.R.z),
        dB: Math.hypot(f.ballX - prev.ballX, f.ballZ - prev.ballZ),
      });
      prev = { L: j.L, R: j.R, ballX: f.ballX, ballZ: f.ballZ };
    }
    // boundaries: index changes
    const bounds = [];
    for (let i = 1; i < rows.length; i++) if (rows[i].idx !== rows[i - 1].idx) bounds.push(rows[i]);
    const worst = rows.slice().sort((a, b) => Math.max(b.dL, b.dR) - Math.max(a.dL, a.dR)).slice(0, 8);
    return { steps: seq.length, frames: sim.frames.length, bounds, worst, misses: sim.stats.misses };
  });
  console.log('frames', out.frames, 'misses', out.misses);
  console.log('boundary jumps (m/frame):');
  out.bounds.forEach(b => console.log(`  t=${b.t} step${b.idx} L=${b.dL.toFixed(3)} R=${b.dR.toFixed(3)} ball=${b.dB.toFixed(3)}`));
  console.log('worst per-frame foot travel:');
  out.worst.forEach(b => console.log(`  t=${b.t} step${b.idx} L=${b.dL.toFixed(3)} R=${b.dR.toFixed(3)} ball=${b.dB.toFixed(3)}`));
  // pass / review: a step boundary must not pop more than 5 cm in one 1/120 s frame
  const maxBoundary = out.bounds.reduce((m, b) => Math.max(m, b.dL, b.dR), 0);
  const maxInterior = out.worst.reduce((m, b) => Math.max(m, b.dL, b.dR), 0);
  const maxBallBoundary = out.bounds.reduce((m, b) => Math.max(m, b.dB), 0);
  const pass = out.misses === 0 && maxBoundary <= 0.05;
  const summary = { tool: 'tools/boundary-audit.cjs', sequence: '全50技を forward / foot R / pace 1 で連結', frames: out.frames, misses: out.misses,
    maxBoundaryJumpMetresPerFrame: +maxBoundary.toFixed(3), maxBallJumpAtBoundaryMetresPerFrame: +maxBallBoundary.toFixed(3), maxInteriorFootStepMetresPerFrame: +maxInterior.toFixed(3), pass };
  console.log('max boundary jump (m/frame)', maxBoundary.toFixed(3), '/ max interior foot step', maxInterior.toFixed(3), '/ ball boundary', maxBallBoundary.toFixed(3));
  if (process.argv[2]) { require('fs').writeFileSync(process.argv[2], JSON.stringify(summary, null, 2)); console.log('wrote', process.argv[2]); }
  console.log(pass ? 'BOUNDARY AUDIT PASS' : 'BOUNDARY AUDIT REVIEW');
  await browser.close();
})();
