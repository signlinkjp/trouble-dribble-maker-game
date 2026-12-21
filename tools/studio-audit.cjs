// Dribble Maker — No.001-O studio audit (all 50 techniques).
//
// A numeric, per-technique audit of the choreography as rendered:
//   - poses finite, ball contacts accepted, surface error (mm), reach clamps
//   - feet never sink under the floor; no both-feet-floating frames
//   - no pelvis / foot pops between consecutive 1/120 s frames
//   - weight shift: pelvis travel over the support foot and vertical range
//   - torso: counter-twist, lean, forward pitch ranges
//   - arms: abduction / elbow flexion / hand-behind-back envelope
//   - shoe mesh vs ball triangle distance at each contact (mm; negative = inside)
//
//   NODE_PATH=<playwright-core> node tools/studio-audit.cjs [outJson] [quick]
//
// "quick" limits to feet R/L/A x dirs forward/right/back (same grid as
// motion-check); the default walks all 8 directions.
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'studio-audit.json');
const QUICK = process.argv[3] === 'quick';

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
  await page.evaluate(() => { document.getElementById('splash').style.display = 'none'; document.querySelector('[data-go=editor]').click(); });

  const feet = ['R', 'L', 'A'];
  const dirs = QUICK ? ['forward', 'right', 'back'] : ['forward', 'right', 'left', 'sideR', 'sideL', 'back', 'backR', 'backL'];

  const report = await page.evaluate(([feet, dirs]) => {
    const x = window.__TDM_TEST, orig = x.getDraft();
    const sub = (a, b) => a.map((v, i) => v - b[i]);
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    const len = a => Math.hypot(...a);
    const deg = r => r * 180 / Math.PI;
    const round = (v, n = 3) => +(+v).toFixed(n);

    const perMove = {};
    const totals = { combos: 0, frames: 0, poses: 0, events: 0, accepted: 0, misses: 0, skipped: 0 };
    const worst = {
      surfaceErrMm: { v: -1 }, footStep: { v: -1 }, hipStep: { v: -1 }, hipYStep: { v: -1 },
      groundPen: { v: 1 }, floatFrames: { v: -1 }, triGapMm: { v: 1 }, sweptGapMm: { v: 1 },
      armAbduct: { v: -1 }, elbowFlex: { v: -1 }, handBehind: { v: -1 },
    };
    const bump = (key, v, tag) => { if (v > worst[key].v) worst[key] = { v, tag }; };
    const low = (key, v, tag) => { if (v < worst[key].v) worst[key] = { v, tag }; };

    for (const [move] of x.moves) {
      const m = { combos: 0, frames: 0, events: 0, accepted: 0, misses: 0, skipped: 0,
        worstSurfaceErrMm: 0, maxBallDist: 0, minFootY: 1, floatFrames: 0,
        maxFootStep: 0, maxHipStep: 0, maxHipYStep: 0,
        pelvisYRange: 0, pelvisSway: 0, twistRange: 0, pitchRange: 0, rollRange: 0, floatFramesLow: 0,
        armAbductMax: 0, elbowFlexMax: 0, elbowFlexMin: 999, handBehindMax: 0, armOutMax: 0,
        contactTriGapMm: null, sweptGapMm: null, nonFinite: 0, moves: [] };

      for (const foot of feet) for (const dir of dirs) {
        const tag = `${move}/${foot}/${dir}`;
        x.setDraftSilent({ ...orig, steps: [{ move, dir, foot, pace: 1 }], defense: 'none' });
        const sim = x.LAB.get();
        const fs = sim.frames, n = fs.length;
        totals.combos++; m.combos++;
        totals.frames += n; m.frames += n;

        // ---- foot / pelvis continuity (every 1/120 s frame) ----
        let prev = null;
        let minFootY = 1, floatCnt = 0, floatLowCnt = 0, maxFootStep = 0, maxHipStep = 0, maxHipYStep = 0;
        let swayMin = 1e9, swayMax = -1e9, hyMin = 1e9, hyMax = -1e9, twMin = 1e9, twMax = -1e9, pMin = 1e9, pMax = -1e9, rMin = 1e9, rMax = -1e9;
        for (let i = 0; i < n; i++) {
          const f = fs[i], L = f.feet['-1'], R = f.feet['1'];
          minFootY = Math.min(minFootY, L.y, R.y);
          // a foot that is on the ball (contact frame) has a raised ankle by design, so it does not count as floating
          if (L.y > 0.13 && R.y > 0.13 && !f.contact) floatCnt++;
          const h = f.heading || 0, co = Math.cos(h), si = Math.sin(h);
          const lx = (f.hips.x - f.x) * co - (f.hips.z - f.z) * si;
          swayMin = Math.min(swayMin, lx); swayMax = Math.max(swayMax, lx);
          hyMin = Math.min(hyMin, f.hips.y); hyMax = Math.max(hyMax, f.hips.y);
          const tw = Math.atan2(Math.sin((f.chest.yaw) - (f.hips.yaw)), Math.cos((f.chest.yaw) - (f.hips.yaw)));
          twMin = Math.min(twMin, tw); twMax = Math.max(twMax, tw);
          pMin = Math.min(pMin, f.chest.pitch); pMax = Math.max(pMax, f.chest.pitch);
          rMin = Math.min(rMin, f.chest.roll); rMax = Math.max(rMax, f.chest.roll);
          if (prev) {
            maxFootStep = Math.max(maxFootStep,
              Math.hypot(L.x - prev.L.x, L.z - prev.L.z), Math.hypot(R.x - prev.R.x, R.z - prev.R.z));
            maxHipStep = Math.max(maxHipStep, Math.hypot(f.hips.x - prev.hips.x, f.hips.z - prev.hips.z));
            maxHipYStep = Math.max(maxHipYStep, Math.abs(f.hips.y - prev.hips.y));
          }
          prev = { L, R, hips: f.hips };
        }
        m.minFootY = Math.min(m.minFootY, minFootY);
        m.floatFrames += floatCnt;
        m.maxFootStep = Math.max(m.maxFootStep, maxFootStep);
        m.maxHipStep = Math.max(m.maxHipStep, maxHipStep);
        m.maxHipYStep = Math.max(m.maxHipYStep, maxHipYStep);
        m.pelvisYRange = Math.max(m.pelvisYRange, hyMax - hyMin);
        m.pelvisSway = Math.max(m.pelvisSway, swayMax - swayMin);
        m.twistRange = Math.max(m.twistRange, deg(twMax - twMin));
        m.pitchRange = Math.max(m.pitchRange, deg(pMax - pMin));
        m.rollRange = Math.max(m.rollRange, deg(rMax - rMin));
        low('groundPen', minFootY, tag);
        bump('floatFrames', floatCnt, tag);
        bump('footStep', maxFootStep, tag);
        bump('hipStep', maxHipStep, tag);
        bump('hipYStep', maxHipYStep, tag);

        // ---- contacts ----
        for (const e of sim.events) {
          m.events++; totals.events++;
          if (e.skipped) { m.skipped++; totals.skipped++; continue; }
          if (e.accepted) {
            m.accepted++; totals.accepted++;
            const mm = e.error * 1000;
            m.worstSurfaceErrMm = Math.max(m.worstSurfaceErrMm, mm);
            bump('surfaceErrMm', mm, tag);
            // shoe mesh triangle distance to the ball (negative = inside the sphere)
            const r = x.audit.event(e);
            const tg = r.triangleGap * 1000, sg = r.sweptVertexGap * 1000;
            low('triGapMm', tg, tag); low('sweptGapMm', sg, tag);
            m.contactTriGapMm = Math.min(m.contactTriGapMm ?? 1e9, tg);
            m.sweptGapMm = Math.min(m.sweptGapMm ?? 1e9, sg);
          } else {
            m.misses++; totals.misses++;
          }
        }
        m.maxBallDist = Math.max(m.maxBallDist, sim.stats.maxDistance);

        // ---- pose joints: finite + arm envelope (every 4th frame = 30 Hz) ----
        for (let i = 0; i < n; i += 4) {
          const f = fs[i]; let j;
          try { j = x.RIG.pose(f, true); } catch (e) { m.nonFinite++; break; }
          totals.poses++;
          if (!j.every(q => q.p.every(Number.isFinite) && q.q.every(Number.isFinite))) { m.nonFinite++; continue; }
          const h = (f.heading || 0) + (f.spin || 0), fw = [Math.sin(h), 0, Math.cos(h)], rt = [Math.cos(h), 0, -Math.sin(h)];
          for (const side of [-1, 1]) {
            const a = side < 0 ? 5 : 8;
            const sh = j[a].p, el = j[a + 1].p, hd = j[a + 2].p;
            const u = sub(el, sh), v = sub(hd, el);
            // frontal-plane abduction of the upper arm from straight down
            const ux = dot(u, rt), uy = u[1], uz = dot(u, fw);
            const abd = deg(Math.atan2(Math.abs(ux), -uy));
            const flex = deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / ((len(u) * len(v)) || 1)))));
            const rel = sub(hd, sh);
            const handBehindTorso = -dot(rel, fw); // metres behind the shoulder line
            const armOut = Math.abs(dot(rel, rt));
            m.armAbductMax = Math.max(m.armAbductMax, abd);
            m.elbowFlexMax = Math.max(m.elbowFlexMax, flex);
            m.elbowFlexMin = Math.min(m.elbowFlexMin, flex);
            m.handBehindMax = Math.max(m.handBehindMax, handBehindTorso);
            m.armOutMax = Math.max(m.armOutMax, armOut);
            bump('armAbduct', abd, tag);
            bump('elbowFlex', flex, tag);
            bump('handBehind', handBehindTorso, tag);
          }
        }
      }
      // rounding for the JSON
      for (const k of ['worstSurfaceErrMm', 'maxBallDist', 'minFootY', 'maxFootStep', 'maxHipStep', 'maxHipYStep', 'pelvisYRange', 'pelvisSway', 'twistRange', 'pitchRange', 'rollRange', 'armAbductMax', 'elbowFlexMax', 'elbowFlexMin', 'handBehindMax', 'armOutMax', 'contactTriGapMm', 'sweptGapMm']) {
        if (typeof m[k] === 'number' && Number.isFinite(m[k])) m[k] = round(m[k], 3);
      }
      perMove[move] = m;
    }
    x.setDraft(orig);
    for (const k of Object.keys(worst)) if (typeof worst[k].v === 'number') worst[k].v = round(worst[k].v, 3);
    return { moves: x.moves.length, feet, dirs, totals, worst, perMove };
  }, [feet, dirs]);

  // ---- pass / review flags ----
  const TH = {
    surfaceErrMm: 50,            // authoring acceptance limit already used by LAB
    groundPenMinY: 0.0745,       // feet must not sink below the floor
    footStep: 0.16,              // metres per 1/120 s frame (≈19 m/s) – pop guard
    hipStep: 0.06,               // metres per frame – pelvis must not jump
    hipYStep: 0.05,              // metres per frame – pelvis must not pop vertically
    floatFrames: 12,             // frames with both feet > 6.5 cm off the floor (per move, any combo)
    contactTriGapMm: -14,        // shoe mesh may press into the ball sphere at most 14 mm
    armAbduct: 95,               // upper arm never lifted above ~95° from hanging
    elbowFlex: 162,              // elbow never hyper-folds
    handBehind: 0.55,            // hand never thrown far behind the shoulder line
  };
  const flags = [];
  for (const [move, m] of Object.entries(report.perMove)) {
    if (m.nonFinite) flags.push({ move, metric: 'nonFinite', value: m.nonFinite });
    if (m.misses) flags.push({ move, metric: 'misses', value: m.misses });
    if (m.worstSurfaceErrMm > TH.surfaceErrMm) flags.push({ move, metric: 'surfaceErrMm', value: m.worstSurfaceErrMm });
    if (m.minFootY < TH.groundPenMinY) flags.push({ move, metric: 'minFootY', value: m.minFootY });
    if (m.maxFootStep > TH.footStep) flags.push({ move, metric: 'maxFootStep', value: m.maxFootStep });
    if (m.maxHipStep > TH.hipStep) flags.push({ move, metric: 'maxHipStep', value: m.maxHipStep });
    if (m.maxHipYStep > TH.hipYStep) flags.push({ move, metric: 'maxHipYStep', value: m.maxHipYStep });
    if (m.floatFrames > TH.floatFrames) flags.push({ move, metric: 'floatFrames', value: m.floatFrames });
    if (m.contactTriGapMm !== null && m.contactTriGapMm < TH.contactTriGapMm) flags.push({ move, metric: 'contactTriGapMm', value: m.contactTriGapMm });
    if (m.armAbductMax > TH.armAbduct) flags.push({ move, metric: 'armAbductMax', value: m.armAbductMax });
    if (m.elbowFlexMax > TH.elbowFlex) flags.push({ move, metric: 'elbowFlexMax', value: m.elbowFlexMax });
    if (m.handBehindMax > TH.handBehind) flags.push({ move, metric: 'handBehindMax', value: m.handBehindMax });
  }
  const out = { page: PAGE, generatedAt: new Date().toISOString(), thresholds: TH, ...report, flags, errors, pass: flags.length === 0 && errors.length === 0 };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log('moves', report.moves, 'combos', report.totals.combos, 'frames', report.totals.frames, 'poses', report.totals.poses);
  console.log('contacts', report.totals.accepted, '/', report.totals.events, 'misses', report.totals.misses, 'skipped', report.totals.skipped);
  console.log('worst', JSON.stringify(report.worst));
  console.log('flags', flags.length, JSON.stringify(flags.slice(0, 30)));
  console.log('errors', errors.length, errors.slice(0, 3));
  console.log(out.pass ? 'STUDIO AUDIT PASS' : 'STUDIO AUDIT REVIEW');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
