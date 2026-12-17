// Per-move audit table: what each of the 50 techniques actually does
// (ball travel, lead, foot lift, pelvis range, contacts) so the numbers can be
// read against the move's name.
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
    const x = window.__TDM_TEST, o = x.getDraft(), rows = [];
    for (const [m, ja] of x.moves) {
      x.setDraftSilent({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      const sim = x.LAB.get(), fs = sim.frames;
      const span = k => Math.max(...fs.map(f => f[k])) - Math.min(...fs.map(f => f[k]));
      const lift = {}; for (const s of ['-1', '1']) lift[s] = Math.max(...fs.map(f => f.feet[s].y)) - .075;
      rows.push({
        move: m, ja,
        dur: +(fs.length / 120).toFixed(2),
        ballLat: +span('ballX').toFixed(2), ballFwd: +span('ballZ').toFixed(2),
        leadMax: +Math.max(...fs.map(f => f.ballZ - f.z)).toFixed(2),
        footLift: +Math.max(lift['-1'], lift['1']).toFixed(2),
        hipLo: +Math.min(...fs.map(f => f.hips.y)).toFixed(2),
        hipDrop: +(Math.max(...fs.map(f => f.hips.y)) - Math.min(...fs.map(f => f.hips.y))).toFixed(2),
        contacts: sim.events.map(e => `${e.u.toFixed(2)}:${e.side < 0 ? 'L' : 'R'}-${e.part}`).join(' '),
      });
    }
    return rows;
  });
  console.log('move | dur | ball lat | ball fwd | lead max | foot lift | hip low | hip range | contacts');
  for (const r of out) console.log(`${r.move.padEnd(15)}| ${String(r.dur).padStart(4)} | ${String(r.ballLat).padStart(7)} | ${String(r.ballFwd).padStart(7)} | ${String(r.leadMax).padStart(7)} | ${String(r.footLift).padStart(8)} | ${String(r.hipLo).padStart(6)} | ${String(r.hipDrop).padStart(7)} | ${r.contacts}`);
  await browser.close();
})();
