// Dribble Maker — 0.25x slow-motion comparison capture.
//
// Renders the same technique from two builds (before = work/base_index.html,
// after = the current page) as a run of frames, so they can be assembled into
// 0.25x videos and contact sheets for review.
//
//   NODE_PATH=<playwright-core> node tools/slowmo-capture.cjs <outDir> [moves]
//
// Writes <outDir>/<variant>/<move>/<nnn>.png and a manifest.
//
// The "before" variant reads work/base_index.html; create it from the commit
// the comparison is against, e.g.
//   git show 78b0119:TDM/Web/index.html > work/base_index.html
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const AFTER = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const BEFORE = 'file://' + path.join(ROOT, 'work/base_index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-slowmo');
const MOVES = (process.argv[3] || 'double,scissors,elastico,roulette,body').split(',');
const N = +(process.env.SLOWMO_FRAMES || 60);
const CAM = process.env.SLOWMO_CAM || 'wide';

const CAMS = {
  // low front-3/4 close-up on the feet and ball
  feet: { a: 0.35, e: 0.14, scale: 300 },
  // horizontal from the player's right
  side: { a: Math.PI / 2, e: 0.05, scale: 250 },
  // elevated 3/4, whole body and ball
  wide: { a: 0.45, e: 0.36, scale: 190 },
};

async function open(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 416 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
  await page.evaluate(() => {
    document.getElementById('splash').style.display = 'none';
    document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
    document.getElementById('trail').checked = false;
  });
  return { page, errors };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const manifest = { frames: N, cam: CAM, moves: {} };
  for (const [variant, url] of [['before', BEFORE], ['after', AFTER]]) {
    const { page, errors } = await open(browser, url);
    for (const move of MOVES) {
      const dur = await page.evaluate(([m]) => {
        const x = window.__TDM_TEST, o = x.getDraft();
        x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
        return x.LAB.get().frames.length / 120;
      }, [move]);
      const dir = path.join(OUT, variant, move);
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        await page.evaluate(([t, cam]) => {
          const x = window.__TDM_TEST, s = x.sample(t);
          x.cam(Object.assign({ x: s.x, z: s.z }, cam));
          x.setTime(t);
        }, [Math.min(dur, dur * u), CAMS[CAM]]);
        await page.locator('#pitch').screenshot({ path: path.join(dir, String(i).padStart(3, '0') + '.png') });
      }
      manifest.moves[move] = manifest.moves[move] || {};
      manifest.moves[move][variant] = { duration: +dur.toFixed(3), frames: N };
    }
    manifest.moves.__errors = (manifest.moves.__errors || []).concat(errors);
    await page.context().close();
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
