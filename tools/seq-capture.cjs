// Dribble Maker — frame-sequence capture for slow-motion visual review.
//
// Renders one move at N evenly spaced phases (default 12) from a low front-3/4
// camera ("feet") and from a high side/oblique camera ("wide"), writes a PNG per
// frame plus a sheet (contact sheet is made outside with ffmpeg/python), and a
// JSON of the ball/foot trajectory numbers used to judge the move.
//
//   NODE_PATH=<playwright-core> node tools/seq-capture.cjs <outDir> [moves] [frames]
//
// Camera presets:
//   feet : eye height near the ball, close in, from the front-left 3/4
//   side : horizontal from the player's right side
//   wide : elevated 3/4 from the front, whole body visible
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + (process.env.SEQ_PAGE || path.join(ROOT, 'TDM/Web/index.html')) + '?tdmtest' + (process.env.SEQ_MOCAP ? '&mocap=' + process.env.SEQ_MOCAP : '');
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-seq');
const MOVES = (process.argv[3] || 'double,scissors,elastico,roulette,body').split(',');
const N = +(process.argv[4] || 12);
const CAMS = (process.env.SEQ_CAMS || 'feet,side,wide').split(',');
const FOOT = process.env.SEQ_FOOT || 'R';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 800, height: 520 }, deviceScaleFactor: 2 });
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
    const v = new URLSearchParams(location.search).get('mocap');
    if (window.__TDM_TEST && window.__TDM_TEST.RIG.setMocap) window.__TDM_TEST.RIG.setMocap(v === '0' ? false : (v === 'full' ? 'full' : true));
  });

  const summary = {};
  for (const move of MOVES) {
    await page.evaluate(([m]) => {
      const x = window.__TDM_TEST, o = x.getDraft();
      x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
    }, [move]);
    // fixed world camera for the whole move: the travel of ball and feet is the
    // thing under review, so the camera must not follow the player
    const anchor = await page.evaluate(() => {
      const x = window.__TDM_TEST, sim = x.LAB.get(), fs = sim.frames;
      const mid = fs[Math.floor(fs.length / 2)], last = fs[fs.length - 1];
      return { x: (mid.x + last.ballX) / 2, z: (mid.z + last.ballZ) / 2, heading: mid.heading };
    });
    const info = await page.evaluate(([m, foot]) => {
      const x = window.__TDM_TEST, o = x.getDraft();
      x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot, pace: 1 }], defense: 'none' });
      const sim = x.LAB.get(), T = sim.frames.length / 120;
      const rows = [];
      for (let i = 0; i < sim.frames.length; i += 3) {
        const f = sim.frames[i], j = x.RIG.pose(f, true);
        rows.push({
          t: +(i / 120).toFixed(3),
          ballX: +f.ballX.toFixed(3), ballZ: +f.ballZ.toFixed(3),
          rootX: +f.x.toFixed(3), rootZ: +f.z.toFixed(3),
          Lx: +f.feet['-1'].x.toFixed(3), Ly: +f.feet['-1'].y.toFixed(3), Lz: +f.feet['-1'].z.toFixed(3),
          Rx: +f.feet['1'].x.toFixed(3), Ry: +f.feet['1'].y.toFixed(3), Rz: +f.feet['1'].z.toFixed(3),
          ankL: [+j[13].p[0].toFixed(3), +j[13].p[1].toFixed(3), +j[13].p[2].toFixed(3)],
          ankR: [+j[16].p[0].toFixed(3), +j[16].p[1].toFixed(3), +j[16].p[2].toFixed(3)],
          hipY: +j[0].p[1].toFixed(3),
        });
      }
      const minY = (k) => Math.min(...rows.map(r => r[k]));
      const maxY = (k) => Math.max(...rows.map(r => r[k]));
      const span = (k) => +(Math.max(...rows.map(r => r[k])) - Math.min(...rows.map(r => r[k]))).toFixed(3);
      return {
        move: m, foot, duration: +T.toFixed(3), frames: sim.frames.length,
        contacts: sim.events.map(e => ({ u: e.u, side: e.side, part: e.part, ok: e.accepted, errMm: +(e.error * 1000).toFixed(1), t: +e.t.toFixed(3) })),
        ball: { dx: span('ballX'), dz: span('ballZ'), rel: +Math.max(...rows.map(r => Math.hypot(r.ballX - r.rootX, r.ballZ - r.rootZ))).toFixed(3) },
        footLiftL: +(maxY('Ly') - 0.075).toFixed(3), footLiftR: +(maxY('Ry') - 0.075).toFixed(3),
        ankLiftL: +(maxY('ankL') - minY('ankL')).toFixed(3),
        hip: { min: minY('hipY'), max: maxY('hipY'), drop: +(maxY('hipY') - minY('hipY')).toFixed(3) },
        rows,
      };
    }, [move, FOOT]);
    summary[move] = info;
    for (const camName of CAMS) {
      for (let i = 0; i < N; i++) {
        const u = (i + 0.5) / N;
        await page.evaluate(([t, u, cam, an]) => {
          const x = window.__TDM_TEST, s = x.sample(t);
          // follow the player's body (the ball's motion relative to him is the
          // thing under review), from a fixed world direction
          const presets = {
            feet: { a: 0.35, e: 0.16, scale: 250 },
            side: { a: Math.PI / 2, e: 0.06, scale: 220 },
            wide: { a: 0.45, e: 0.40, scale: 155 },
            front: { a: Math.PI - 0.30, e: 0.20, scale: 220 },
          };
          if(cam==='app'){x.cam(null);}
          else{const c = Object.assign({ x: s.x, z: s.z }, presets[cam]);x.cam(c);}
          x.setTime(t);
        }, [info.duration * u, u, camName, anchor]);
        const f = path.join(OUT, `${move}_${camName}_${String(i + 1).padStart(2, '0')}.png`);
        await page.locator('#pitch').screenshot({ path: f });
      }
    }
    await page.evaluate(() => window.__TDM_TEST.cam(null));
  }
  fs.writeFileSync(path.join(OUT, 'seq.json'), JSON.stringify({ moves: MOVES, summary, errors }, null, 2));
  console.log(JSON.stringify({ out: OUT, moves: MOVES, frames: N, cams: CAMS, errors, brief: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { contacts: v.contacts, ball: v.ball, footLift: [v.footLiftL, v.footLiftR], hip: v.hip }])) }, null, 2));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
