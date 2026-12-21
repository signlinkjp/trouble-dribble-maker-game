// Dribble Maker — No.001-O/P studio preview (new bright studio UI, 4 display
// modes, 6 one-tap views, studio/grass floors, real-time & 0.25x motion videos
// for the showcase moves, and a phone UI operation demo recorded as MP4).
//
//   NODE_PATH=<playwright-core> node tools/studio-preview.cjs <outDir> [moves]
//
// Outputs in <outDir>:
//   ui_*.png            phone (390x844 @2x) normal / extra-large font + desktop UI
//   canvas_mode_*.png   wear / mannequin / skeleton / stick display modes
//   canvas_view_*.png   front / diag / side / rear / top views
//   canvas_floor_*.png  white studio grid floor / grass pitch
//   canvas_*.png        extra stills (defender, feet zoom, ball touch)
//   sheet_*.jpg         contact sheets
//   <move>_1.0x.mp4 / <move>_0.25x.mp4   motion videos (800x520, 30 fps)
//   ui_demo.mp4         phone screen recording of tapping views / modes / playback
//   preview.json        manifest + contact/miss metrics
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-studio');
const MOVES = (process.argv[3] || 'scissors,elastico,roulette,double').split(',');
const FPS = 30;
// Front three-quarter camera (matches the app's default '斜め' view): camera in
// front of the player, off to the side, close enough that the player and the
// ball at the feet fill the frame.
const CAM = { a: Math.PI * 0.73, e: 0.30, scale: 224, lift: 0.70 };
const STILLS = [0.12, 0.32, 0.55, 0.82];
const STILLS_BY_MOVE = { roulette: [0.08, 0.30, 0.55, 0.88], soleTurn: [0.08, 0.30, 0.55, 0.88], halfTurn: [0.08, 0.34, 0.58, 0.86], quarterTurn: [0.08, 0.34, 0.58, 0.86] };
const MIN_PNG = 40000;
fs.mkdirSync(OUT, { recursive: true });

const SETTINGS = (lang, font, mode) => JSON.stringify({ lang, font, mode: mode || 'kit', follow: true, guide: true, studio: true, sound: false, bgm: false, sfx: false, vibe: false, reduce: false });

function smoothFollow(samples, tau) {
  const out = []; let x = null, z = null;
  for (const s of samples) {
    const h = (s.heading || 0) + (s.spin || 0) * 0.35;
    const tx = s.x + (s.ballX - s.x) * 0.20;
    const tz = s.z + (s.ballZ - s.z) * 0.20;
    if (x === null) { x = tx; z = tz; }
    else { const k = 1 - Math.exp(-(s.t - s.pt) / tau); x += (tx - x) * k; z += (tz - z) * k; }
    out.push({ t: s.t, x, z });
  }
  return out;
}
const ff = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);

(async () => {
  const LAUNCH = { executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
  let browser = await chromium.launch(LAUNCH);
  const errors = [];
  const report = { page: PAGE, generatedAt: new Date().toISOString(), files: [], moves: {}, errors };
  // ONLY=canvas,videos,ui,demo can run a subset (keeps each run inside the tool
  // time limit); a partial run merges into the existing preview.json manifest.
  const ONLY = (process.env.ONLY || 'canvas,videos,ui,demo').split(',').map(s => s.trim());
  if (ONLY.length < 4) {
    try { const prev = JSON.parse(fs.readFileSync(path.join(OUT, 'preview.json'), 'utf8')); Object.assign(report, prev, { generatedAt: new Date().toISOString(), errors }); } catch (e) {}
  }

  // ------------------------------------------------------------------ canvas page
  async function openCanvas(lang = 'ja', font = 16, mode = 'kit') {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 520 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.addInitScript(s => { try { localStorage.setItem('tdm-v1-settings', s); } catch (e) {} }, SETTINGS(lang, font, mode));
    await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
    await page.evaluate(() => {
      document.getElementById('splash').style.display = 'none';
      document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
      const x = window.__TDM_TEST; x.setTrail(false); x.setGuide(true); x.setFollow(true);
    });
    await page.waitForTimeout(700);
    return { ctx, page };
  }
  const grab = async page => Buffer.from((await page.evaluate(() => document.getElementById('pitch').toDataURL('image/png'))).split(',')[1], 'base64');
  const setMove = (page, m, extra) => page.evaluate(([m, extra]) => {
    const x = window.__TDM_TEST, o = x.getDraft();
    x.setDraft({ ...o, steps: [{ move: m, dir: 'forward', foot: 'R', pace: 1 }], defense: (extra && extra.defense) || 'none' });
  }, [m, extra || null]);

  if (ONLY.includes('canvas')) {
    const { ctx, page } = await openCanvas('ja', 16, 'kit');
    await setMove(page, 'scissors');
    const T = await page.evaluate(() => window.__TDM_TEST.LAB.get().frames.length / 120);

    // display modes
    for (const m of ['kit', 'mannequin', 'skeleton', 'stick']) {
      await page.evaluate(([m, t]) => { const x = window.__TDM_TEST; x.setMode(m); x.setView('diag'); x.setTime(t); }, [m, T * 0.45]);
      await page.waitForTimeout(900);
      const f = `canvas_mode_${m}.png`;
      fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    }
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setMode('kit'); x.setTime(t); }, [T * 0.45]);
    // one-tap views
    for (const v of ['front', 'diag', 'side', 'rear', 'top']) {
      await page.evaluate(([v]) => window.__TDM_TEST.setView(v), [v]);
      await page.waitForTimeout(1000);
      const f = `canvas_view_${v}.png`;
      fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    }
    // floor toggle
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setView('diag'); x.setStudio(false); x.setTime(t); }, [T * 0.45]);
    await page.waitForTimeout(1000);
    let f = 'canvas_floor_grass.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setStudio(true); x.setTime(t); }, [T * 0.45]);
    await page.waitForTimeout(1000);
    f = 'canvas_floor_studio.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    // skeleton in front view + stick in side view
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setMode('skeleton'); x.setView('front'); x.setTime(t); }, [T * 0.45]);
    await page.waitForTimeout(1000);
    f = 'canvas_skeleton_front.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setMode('stick'); x.setView('side'); x.setTime(t); }, [T * 0.45]);
    await page.waitForTimeout(1000);
    f = 'canvas_stick_side.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    // mannequin front
    await page.evaluate(([t]) => { const x = window.__TDM_TEST; x.setMode('mannequin'); x.setView('front'); x.setTime(t); }, [T * 0.45]);
    await page.waitForTimeout(1000);
    f = 'canvas_mannequin_front.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    // defender reaction + feet zoom + touch frame (kit, diag)
    await page.evaluate(() => window.__TDM_TEST.setMode('kit'));
    await page.evaluate(() => window.__TDM_TEST.setDefense('react'));
    await setMove(page, 'body', { defense: 'react' });
    await page.waitForTimeout(300);
    await page.evaluate(() => { const x = window.__TDM_TEST; x.setView('diag'); x.setTime(0.72); });
    await page.waitForTimeout(1000);
    f = 'canvas_defender_react.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    await page.evaluate(() => window.__TDM_TEST.setDefense('none'));
    await setMove(page, 'double');
    await page.waitForTimeout(300);
    await page.evaluate(() => { const x = window.__TDM_TEST; x.setView('diag'); x.setTime(0.62 * 0.9); });
    await page.waitForTimeout(1000);
    f = 'canvas_touch_double.png'; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    // phases contact sheet: 3 key moments of elastico (wind-up / touch / exit)
    for (let i = 0; i < 3; i++) {
      await page.evaluate(([k]) => { const x = window.__TDM_TEST; document.getElementById('phase' + (k + 1)).click(); }, [i]);
      await page.waitForTimeout(1000);
      f = `canvas_phase_elastico_${i + 1}.png`; fs.writeFileSync(path.join(OUT, f), await grab(page)); report.files.push(f);
    }
    await ctx.close();
  }
  // contact sheets
  ff(['-i', path.join(OUT, 'canvas_mode_kit.png'), '-i', path.join(OUT, 'canvas_mode_mannequin.png'), '-i', path.join(OUT, 'canvas_mode_skeleton.png'), '-i', path.join(OUT, 'canvas_mode_stick.png'),
    '-filter_complex', '[0:v][1:v]hstack[a];[2:v][3:v]hstack[b];[a][b]vstack,scale=1200:-1', '-frames:v', '1', '-q:v', '2', path.join(OUT, 'sheet_modes.jpg')]);
  ff(['-i', path.join(OUT, 'canvas_view_front.png'), '-i', path.join(OUT, 'canvas_view_diag.png'), '-i', path.join(OUT, 'canvas_view_side.png'), '-i', path.join(OUT, 'canvas_view_rear.png'), '-i', path.join(OUT, 'canvas_view_top.png'), '-i', path.join(OUT, 'canvas_floor_grass.png'),
    '-filter_complex', '[0:v][1:v][2:v]hstack=inputs=3[a];[3:v][4:v][5:v]hstack=inputs=3[b];[a][b]vstack,scale=1500:-1', '-frames:v', '1', '-q:v', '2', path.join(OUT, 'sheet_views.jpg')]);
  ff(['-i', path.join(OUT, 'canvas_phase_elastico_1.png'), '-i', path.join(OUT, 'canvas_phase_elastico_2.png'), '-i', path.join(OUT, 'canvas_phase_elastico_3.png'),
    '-filter_complex', 'hstack=inputs=3,scale=1500:-1', '-frames:v', '1', '-q:v', '2', path.join(OUT, 'sheet_phases.jpg')]);
  ['sheet_modes.jpg', 'sheet_views.jpg', 'sheet_phases.jpg'].forEach(x => report.files.push(x));

  // ------------------------------------------------------------------ motion videos
  async function openVideoPage(move) {
    const { ctx, page } = await openCanvas('ja', 16, 'kit');
    await page.evaluate(() => { const x = window.__TDM_TEST; x.setGuide(false); x.setTrail(false); });
    await setMove(page, move);
    return { ctx, page };
  }
  if (ONLY.includes('videos')) {
  const framesRoot = path.join(OUT, '_frames'); fs.mkdirSync(framesRoot, { recursive: true });
  for (const move of MOVES) {
    const info = await (async () => { const { ctx, page } = await openVideoPage(move);
      const info = await page.evaluate(() => { const x = window.__TDM_TEST; const s = x.LAB.get(); return { T: s.frames.length / 120, stats: { contacts: s.stats.contacts, attempts: s.stats.attempts, misses: s.stats.misses, maxErrMm: +(s.stats.surfaceMaxError * 1000).toFixed(1) } }; });
      await ctx.close(); return info; })();
    const T = info.T;
    report.moves[move] = { duration: +T.toFixed(3), ...info.stats, files: [] };
    for (const [label, step] of [['1.0x', 1 / FPS], ['0.25x', 1 / (FPS * 4)]]) {
      const N = Math.max(2, Math.round(T / step));
      const ts = Array.from({ length: N }, (_, i) => Math.min(T, i * step));
      const { ctx, page } = await openVideoPage(move);
      const samples = await page.evaluate(ts => ts.map(t => { const s = window.__TDM_TEST.sample(t); return { t, x: s.x, z: s.z, heading: s.heading, spin: s.spin || 0, ballX: s.ballX, ballZ: s.ballZ }; }), ts);
      let prevT = ts[0]; samples.forEach(s => { s.pt = prevT; prevT = s.t; });
      const follow = smoothFollow(samples, 0.15);
      const dir = path.join(framesRoot, `${move}_${label}`); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      // SwiftShader can drop the WebGL context after ~200 canvas captures (black frames),
      // so a fresh page is opened whenever a capture comes back suspiciously small.
      let vp = { ctx, page };
      for (let i = 0; i < N; i++) {
        let buf = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt) { try { await vp.ctx.close(); } catch (e) {} vp = await openVideoPage(move); }
          await vp.page.evaluate(([t, cam]) => { const x = window.__TDM_TEST; x.cam(cam); x.setTime(t); }, [ts[i], { x: follow[i].x, z: follow[i].z, ...CAM }]);
          buf = await grab(vp.page);
          if (buf.length >= MIN_PNG) break;
        }
        if (buf.length < MIN_PNG) throw new Error(`dead capture ${move} ${label} ${i}`);
        fs.writeFileSync(path.join(dir, `${String(i).padStart(4, '0')}.png`), buf);
        if (i > 0 && i % 150 === 0) { try { await vp.ctx.close(); } catch (e) {} vp = await openVideoPage(move); }
      }
      await vp.ctx.close();
      const mp4 = path.join(OUT, `${move}_${label}.mp4`);
      ff(['-framerate', String(FPS), '-i', path.join(dir, '%04d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
      fs.rmSync(dir, { recursive: true, force: true });
      report.moves[move].files.push({ file: path.basename(mp4), kind: label, frames: N, seconds: +(N / FPS).toFixed(2) });
    }
    // key stills + contact sheet for this move
    const { ctx, page } = await openVideoPage(move);
    const stills = STILLS_BY_MOVE[move] || STILLS;
    for (let n = 0; n < stills.length; n++) {
      const u = stills[n];
      const sample = await page.evaluate(t => { const s = window.__TDM_TEST.sample(t); return { t, x: s.x, z: s.z, heading: s.heading, spin: s.spin || 0, ballX: s.ballX, ballZ: s.ballZ }; }, T * u);
      const fr = smoothFollow([{ ...sample, pt: sample.t }], 0.15)[0];
      await page.evaluate(([t, cam]) => { const x = window.__TDM_TEST; x.cam(cam); x.setTime(t); }, [T * u, { x: fr.x, z: fr.z, ...CAM }]);
      const fname = `still_${move}_${n + 1}.png`;
      fs.writeFileSync(path.join(OUT, fname), await grab(page));
    }
    await ctx.close();
    const sheet = path.join(OUT, `sheet_${move}.jpg`);
    ff(['-pattern_type', 'glob', '-i', path.join(OUT, `still_${move}_*.png`), '-filter_complex', 'scale=800:520,tile=2x2', '-frames:v', '1', '-q:v', '2', sheet]);
    report.moves[move].files.push({ file: path.basename(sheet), kind: 'sheet' });
  }
  fs.rmSync(framesRoot, { recursive: true, force: true });
  }

  // ------------------------------------------------------------------ phone / desktop UI screenshots
  async function uiPage({ w, h, dsf, lang = 'ja', font = 16, mobile = false }) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, isMobile: mobile, hasTouch: mobile });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript(s => { try { localStorage.setItem('tdm-v1-settings', s); } catch (e) {} }, SETTINGS(lang, font, 'kit'));
    await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
    await page.waitForTimeout(500);
    return { ctx, page };
  }
  if (ONLY.includes('ui')) {
    const { ctx, page } = await uiPage({ w: 390, h: 844, dsf: 2, font: 16, mobile: true });
    await page.screenshot({ path: path.join(OUT, 'ui_phone_splash.png') });
    await page.locator('#start').click(); await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, 'ui_phone_home.png') });
    await page.locator('[data-go=editor]').first().click(); await page.waitForTimeout(400);
    await page.evaluate(() => { const x = window.__TDM_TEST, o = x.getDraft(); x.setDraft({ ...o, steps: [{ move: 'scissors', dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' }); x.setTime(0.5); });
    await page.waitForTimeout(1100);
    await page.screenshot({ path: path.join(OUT, 'ui_phone_editor.png') });
    await page.screenshot({ path: path.join(OUT, 'ui_phone_editor_full.png'), fullPage: true });
    await ctx.close();
    const big = await uiPage({ w: 390, h: 844, dsf: 2, font: 22, mobile: true });
    await big.page.locator('#start').click(); await big.page.waitForTimeout(250);
    await big.page.locator('[data-go=editor]').first().click(); await big.page.waitForTimeout(400);
    await big.page.evaluate(() => { const x = window.__TDM_TEST, o = x.getDraft(); x.setDraft({ ...o, steps: [{ move: 'scissors', dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' }); x.setTime(0.5); });
    await big.page.waitForTimeout(1100);
    await big.page.screenshot({ path: path.join(OUT, 'ui_phone_editor_font22.png') });
    await big.page.screenshot({ path: path.join(OUT, 'ui_phone_editor_font22_full.png'), fullPage: true });
    await big.ctx.close();
    const desk = await uiPage({ w: 1366, h: 900, dsf: 1, font: 16 });
    await desk.page.locator('#start').click(); await desk.page.waitForTimeout(250);
    await desk.page.locator('[data-go=editor]').first().click(); await desk.page.waitForTimeout(400);
    await desk.page.evaluate(() => { const x = window.__TDM_TEST, o = x.getDraft(); x.setDraft({ ...o, steps: [{ move: 'scissors', dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' }); x.setTime(0.5); });
    await desk.page.waitForTimeout(1100);
    await desk.page.screenshot({ path: path.join(OUT, 'ui_desktop_editor.png') });
    await desk.ctx.close();
    ['ui_phone_splash.png', 'ui_phone_home.png', 'ui_phone_editor.png', 'ui_phone_editor_full.png', 'ui_phone_editor_font22.png', 'ui_phone_editor_font22_full.png', 'ui_desktop_editor.png'].forEach(x => report.files.push(x));
  }

  // ------------------------------------------------------------------ UI operation demo video (phone frames -> MP4)
  // Runs in a fresh browser process (software WebGL can drop its context in a long
  // capture session); every act is its own page and gets an explicit draw() after setup.
  if (ONLY.includes('demo')) {
    await browser.close();
    browser = await chromium.launch(LAUNCH);
    const frDir = path.join(OUT, '_demo'); fs.rmSync(frDir, { recursive: true, force: true }); fs.mkdirSync(frDir, { recursive: true });
    let n = 0, capMs = 0;
    const SET = SETTINGS('ja', 16, 'kit');
    async function demoPage() {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push('demo: ' + String(e)));
      await page.addInitScript(s => { try { localStorage.setItem('tdm-v1-settings', s); } catch (e) {} }, SET);
      await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
      await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
      await page.waitForTimeout(400);
      return { ctx, page };
    }
    async function act(name, setup, steps) {
      const { ctx, page } = await demoPage();
      const wait = ms => page.waitForTimeout(ms);
      if (setup) await page.evaluate(setup);
      await page.evaluate(() => window.__TDM_TEST.draw());
      let run = true;
      const cap = (async () => { while (run) { const t = Date.now(); await page.screenshot({ path: path.join(frDir, `f${String(n++).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 82 }); capMs += Date.now() - t; await page.waitForTimeout(30); } })();
      await steps(page, wait);
      run = false; await cap; await ctx.close();
      report.demoActs = (report.demoActs || []).concat(name + ':' + n);
    }
    const draft = () => { const x = window.__TDM_TEST, o = x.getDraft(); x.setDraft({ ...o, steps: [{ move: 'scissors', dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' }); };
    const enter = () => { document.getElementById('splash').style.display = 'none'; document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; }); const x = window.__TDM_TEST, o = x.getDraft(); x.setDraft({ ...o, steps: [{ move: 'scissors', dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' }); };
    // act 1: home -> editor -> one-tap views
    await act('views', null, async (page, wait) => {
      await wait(500); await page.locator('#start').click(); await wait(900);
      await page.evaluate(draft); await wait(250);
      await page.locator('[data-go=editor]').first().click(); await wait(1500);
      for (const v of ['front', 'side', 'rear', 'top', 'diag']) { await page.locator(`[data-view=${v}]`).click(); await wait(1300); }
    });
    // act 2: display modes
    await act('modes', enter, async (page, wait) => {
      await wait(900);
      for (const m of ['mannequin', 'skeleton', 'stick', 'kit']) { await page.locator(`[data-mode=${m}]`).click(); await wait(1500); }
    });
    // act 3: 0.25x slow playback, pause, phase jump, 1.0x playback
    await act('playback', enter, async (page, wait) => {
      await wait(700);
      await page.locator('#speedSeg [data-speed=".25"]').click(); await wait(250);
      await page.locator('#play').click(); await wait(4200);
      await page.locator('#pause').click(); await wait(500);
      await page.locator('#phase2').click(); await wait(1400);
      await page.locator('#phase3').click(); await wait(1200);
      await page.locator('#speedSeg [data-speed="1"]').click(); await wait(250);
      await page.locator('#reset').click(); await wait(300);
      await page.locator('#play').click(); await wait(2400);
    });
    const elapsed = capMs / 1000;
    const fps = Math.max(4, Math.min(30, n / elapsed));
    if (n > 4) {
      ff(['-framerate', fps.toFixed(2), '-i', path.join(frDir, 'f%04d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', path.join(OUT, 'ui_demo.mp4')]);
      report.demo = { frames: n, seconds: +elapsed.toFixed(1), fps: +fps.toFixed(1) };
      report.files.push('ui_demo.mp4');
    }
    fs.rmSync(frDir, { recursive: true, force: true });
  }

  report.files = [...new Set(report.files)];
  fs.writeFileSync(path.join(OUT, 'preview.json'), JSON.stringify(report, null, 2));
  console.log('errors', JSON.stringify(errors));
  console.log('written', OUT, 'files', report.files.length);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
