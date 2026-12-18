// Dribble Maker — No.001-N prototype preview (studio look + CMU hybrid motion).
//
// Renders the four showcase techniques (scissors / elastico / double / roulette)
// with the prototype enabled (white grid studio floor, crisp contact shadows,
// studio follow camera, capturer-driven mocap layer) and writes:
//
//   <out>/<move>_1.0x.mp4        real-time, 30 fps
//   <out>/<move>_0.25x.mp4       0.25x slow motion, 30 fps (120 poses / second of clip)
//   <out>/still_<move>_<n>_*.png 4 key stills per move (800x520)
//   <out>/sheet_<move>.jpg       2x2 contact sheet of the stills
//   <out>/preview.json           durations, contacts, misses, camera, files
//
//   NODE_PATH=<playwright-core> node tools/v4-preview.cjs <outDir> [moves]
//
// Requires ffmpeg (libx264) on PATH. Raw frames stay in <out>/_frames (removed
// after encoding unless KEEP_FRAMES=1).
//
// SwiftShader can drop the WebGL context after ~200 canvas captures, which
// shows up as black frames. Every video / still batch therefore runs on a
// fresh page, and a capture whose PNG is suspiciously small is retried on a
// new page.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-v4');
const MOVES = (process.argv[3] || 'scissors,elastico,double,roulette').split(',');
const FPS = 30;
const CAM = { a: 0.22, e: 0.34, scale: 160 };
const STILLS = [0.15, 0.35, 0.60, 0.85];
const MIN_PNG = 40000;   // a studio frame PNG is ~140 KB; anything tiny is a dead (black) capture

function smoothFollow(samples, tau) {
  // exponential follow of the player (a touch ahead of the feet, biased toward
  // the ball) with a time constant tau, so the 1.0x and 0.25x cuts share the
  // same smooth camera path and only differ in playback speed.
  const out = [];
  let x = null, z = null;
  for (const s of samples) {
    const h = (s.heading || 0) + (s.spin || 0) * 0.35;
    const tx = s.x + Math.sin(h) * 0.42 + (s.ballX - s.x) * 0.22;
    const tz = s.z + Math.cos(h) * 0.42 + (s.ballZ - s.z) * 0.22;
    if (x === null) { x = tx; z = tz; }
    else { const k = 1 - Math.exp(-(s.t - s.pt) / tau); x += (tx - x) * k; z += (tz - z) * k; }
    out.push({ t: s.t, x, z });
  }
  return out;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const framesRoot = path.join(OUT, '_frames');
  fs.mkdirSync(framesRoot, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const errors = [];
  let page = null;

  async function openPage() {
    if (page) { try { await page.context().close(); } catch (e) {} }
    const context = await browser.newContext({ viewport: { width: 800, height: 520 }, deviceScaleFactor: 1 });
    page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
    await page.evaluate(() => {
      document.getElementById('splash').style.display = 'none';
      document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
      document.getElementById('trail').checked = false;
      document.getElementById('guide').checked = false;
      document.getElementById('guide').dispatchEvent(new Event('change'));
      const x = window.__TDM_TEST;
      x.setStudio(true);
      x.setMocapV4(true);
      x.RIG.setMocap(true);
    });
    await page.waitForTimeout(500); // textures
  }
  const grab = async () => Buffer.from((await page.evaluate(() => document.getElementById('pitch').toDataURL('image/png'))).split(',')[1], 'base64');

  async function setDraft(move) {
    await page.evaluate(([m]) => {
      const x = window.__TDM_TEST, o = x.getDraft();
      x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
    }, [move]);
  }

  const report = { page: PAGE, cam: CAM, fps: FPS, moves: {}, errors };
  await openPage();

  for (const move of MOVES) {
    const info = await page.evaluate(([m]) => {
      const x = window.__TDM_TEST, o = x.getDraft();
      x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      const s = x.LAB.get();
      return {
        T: s.frames.length / 120,
        stats: { contacts: s.stats.contacts, attempts: s.stats.attempts, misses: s.stats.misses, maxErrMm: +(s.stats.surfaceMaxError * 1000).toFixed(1) },
        events: s.events.filter(e => e.accepted).map(e => ({ u: e.u, side: e.side, part: e.part })),
      };
    }, [move]);
    const T = info.T;
    report.moves[move] = { duration: +T.toFixed(3), ...info.stats, contacts: info.events, files: [] };

    for (const [label, step] of [['1.0x', 1 / FPS], ['0.25x', 1 / (FPS * 4)]]) {
      const N = Math.max(2, Math.round(T / step));
      const ts = Array.from({ length: N }, (_, i) => Math.min(T, i * step));
      await openPage();
      await setDraft(move);
      const samples = await page.evaluate(([ts]) => ts.map(t => {
        const s = window.__TDM_TEST.sample(t);
        return { t, x: s.x, z: s.z, heading: s.heading, spin: s.spin || 0, ballX: s.ballX, ballZ: s.ballZ };
      }), [ts]);
      let prevT = ts[0];
      samples.forEach(s => { s.pt = prevT; prevT = s.t; });
      const follow = smoothFollow(samples, 0.18);
      const dir = path.join(framesRoot, `${move}_${label}`);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < N; i++) {
        let buf = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt) { await openPage(); await setDraft(move); }
          await page.evaluate(([t, cam]) => {
            const x = window.__TDM_TEST;
            x.cam(cam);
            x.setTime(t);
          }, [ts[i], { x: follow[i].x, z: follow[i].z, a: CAM.a, e: CAM.e, scale: CAM.scale }]);
          buf = await grab();
          if (buf.length >= MIN_PNG) break;
        }
        if (buf.length < MIN_PNG) throw new Error(`dead capture (${buf.length} bytes) at ${move} ${label} frame ${i}`);
        fs.writeFileSync(path.join(dir, `${String(i).padStart(4, '0')}.png`), buf);
      }
      const mp4 = path.join(OUT, `${move}_${label}.mp4`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%04d.png'),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
      if (!process.env.KEEP_FRAMES) fs.rmSync(dir, { recursive: true, force: true });
      report.moves[move].files.push({ file: path.basename(mp4), kind: label, frames: N, seconds: +(N / FPS).toFixed(2) });
    }

    // key stills (full follow camera, same look as the videos) on a fresh page
    await openPage();
    await setDraft(move);
    for (let n = 0; n < STILLS.length; n++) {
      const u = STILLS[n];
      const sample = (await page.evaluate(([t]) => {
        const s = window.__TDM_TEST.sample(t);
        return { t, x: s.x, z: s.z, heading: s.heading, spin: s.spin || 0, ballX: s.ballX, ballZ: s.ballZ };
      }, [T * u]));
      const f = smoothFollow([{ ...sample, pt: sample.t }], 0.18)[0];
      await page.evaluate(([t, cam]) => { const x = window.__TDM_TEST; x.cam(cam); x.setTime(t); }, [T * u, { x: f.x, z: f.z, a: CAM.a, e: CAM.e, scale: CAM.scale }]);
      const buf = await grab();
      if (buf.length < MIN_PNG) throw new Error(`dead still capture at ${move} u=${u}`);
      const name = `still_${move}_${n + 1}_u${String(Math.round(u * 100)).padStart(2, '0')}.png`;
      fs.writeFileSync(path.join(OUT, name), buf);
      report.moves[move].files.push({ file: name, kind: 'still', u });
    }
    // contact sheet (2x2) of the stills
    const sheet = path.join(OUT, `sheet_${move}.jpg`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-pattern_type', 'glob', '-i', path.join(OUT, `still_${move}_*.png`),
      '-filter_complex', 'scale=800:520,tile=2x2', '-frames:v', '1', '-q:v', '2', sheet]);
    report.moves[move].files.push({ file: path.basename(sheet), kind: 'sheet' });
    console.log(move, JSON.stringify({ T: +T.toFixed(2), ...info.stats }));
  }
  await page.context().close();
  fs.rmSync(framesRoot, { recursive: true, force: true });
  fs.writeFileSync(path.join(OUT, 'preview.json'), JSON.stringify(report, null, 2));
  console.log('errors', JSON.stringify(errors));
  console.log('written to', OUT);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
