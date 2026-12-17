// Dribble Maker — arm/elbow geometry audit (diagnostic only).
// Measures, in the player's own frame, every arm at every rendered pose and
// reports frames whose arms leave a natural dribbling envelope.
//
//   PATH=/workspace/.tools/node/bin:$PATH NODE_PATH=/workspace/work/_pwe2e/node_modules \
//     node tools/arm-audit.cjs [outJson] [limitMoves]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-arm-audit', 'arm-audit.json');

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });
  await page.evaluate(() => { document.getElementById('splash').style.display = 'none'; document.querySelector('[data-go=editor]').click(); });
  await page.waitForTimeout(200);

  const MOCAP = process.env.MOCAP || 'on';
  await page.evaluate((m) => window.__TDM_TEST.RIG.setMocap(m === 'off' ? false : m === 'full' ? 'full' : true), MOCAP);
  const report = await page.evaluate((MOCAP) => {
    const x = window.__TDM_TEST, orig = x.getDraft();
    const R = x.RIG;
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    const sub = (a, b) => a.map((v, i) => v - b[i]);
    const len = a => Math.hypot(...a);
    const deg = r => r * 180 / Math.PI;
    function measure(j, h) {
      const fw = [Math.sin(h), 0, Math.cos(h)], rt = [Math.cos(h), 0, -Math.sin(h)];
      const out = {};
      for (const side of [-1, 1]) {
        const a = side < 0 ? 5 : 8;
        const sh = j[a].p, el = j[a + 1].p, hd = j[a + 2].p;
        const u = sub(el, sh), v = sub(hd, el);
        const ul = len(u), vl = len(v);
        const L = w => [dot(w, rt), w[1], dot(w, fw)]; // local: x right, z forward
        const lu = L(u), lv = L(v), lel = L(sub(el, sh)), lhd = L(sub(hd, sh));
        // how far the arm is from hanging straight down (abduction, front view)
        const abd = deg(Math.atan2(Math.abs(lu[0]), -lu[1]));   // frontal plane, from straight down
        const sag = deg(Math.atan2(-lu[2], -lu[1]));            // sagittal: + behind, - in front
        // horizontal pointing of the upper arm: +forward / -back
        const yawUA = deg(Math.atan2(lu[2], Math.abs(lu[0]) + 1e-9));
        const flex = deg(Math.acos(Math.max(-1, Math.min(1, dot(lu, lv) / (ul * vl || 1)))));
        const handY = lhd[1], handZ = lhd[2], handX = lhd[0];
        // arm below-horizontal angle of the whole arm
        const armDrop = deg(Math.atan2(-lhd[1], Math.hypot(lhd[0], lhd[2])));
        out[side] = {
          abd: +abd.toFixed(1), sag: +sag.toFixed(1), yawUA: +yawUA.toFixed(1), flex: +flex.toFixed(1),
          elbowZ: +lel[2].toFixed(3), elbowX: +Math.abs(lel[0]).toFixed(3),
          handX: +handX.toFixed(3), handY: +handY.toFixed(3), handZ: +handZ.toFixed(3),
          drop: +armDrop.toFixed(1),
          side: side,
        };
      }
      return out;
    }
    const flags = [];
    const perMove = {};
    const agg = { abd: [], sag: [], flex: [], elbowZ: [], handZ: [], elbowX: [], drop: [] };
    let poses = 0;
    const moves = x.moves.map(m => m[0]);
    const feet = ['R', 'L', 'A'], dirs = ['forward', 'right', 'left', 'back'];
    for (const move of moves) {
      for (const foot of feet) {
        for (const dir of dirs) {
          x.setDraftSilent({ ...orig, steps: [{ move, dir, foot, pace: 1 }], defense: 'none' });
          const s = x.LAB.get();
          const pm = perMove[move] = perMove[move] || { abd: 0, flexMax: 0, handZmin: 9, elbowZmin: 9, esc: 0 };
          for (const f of s.frames) {
            const j = x.RIG.pose(f, true);
            const m = measure(j, f.hips.yaw);
            poses++;
            for (const side of [-1, 1]) {
              const a = m[side];
              agg.abd.push(a.abd); agg.sag.push(a.sag); agg.flex.push(a.flex); agg.elbowZ.push(a.elbowZ);
              agg.handZ.push(a.handZ); agg.elbowX.push(a.elbowX); agg.drop.push(a.drop);
              const bad = [];
              if (a.abd > 32) bad.push(`abduct ${a.abd}`);
              if (a.sag > 30) bad.push(`upper arm behind ${a.sag}`);
              if (a.elbowZ < -0.09) bad.push(`elbow behind ${a.elbowZ}`);
              if (a.handZ < -0.10) bad.push(`hand behind ${a.handZ}`);
              if (a.flex > 125) bad.push(`elbow folded ${a.flex}`);
              if (a.handX * side < -0.02) bad.push(`hand crossed midline ${a.handX}`);
              if (a.yawUA < -28) bad.push(`upper arm back ${a.yawUA}`);
              pm.abd = Math.max(pm.abd, a.abd); pm.sag = Math.max(pm.sag || 0, a.sag); pm.flexMax = Math.max(pm.flexMax, a.flex);
              pm.handZmin = Math.min(pm.handZmin, a.handZ); pm.elbowZmin = Math.min(pm.elbowZmin, a.elbowZ);
              if (bad.length) { pm.esc++; flags.push({ move, foot, dir, u: +((f.u ?? 0)).toFixed(2), side, bad: bad.join(', '), ...a, index: f.index }); }
            }
          }
        }
      }
    }
    // defender: same envelope check on the legacy pose path
    const dflags = [];
    const dagg = { abd: [], sag: [], flex: [], elbowZ: [], handZ: [], elbowX: [], drop: [] };
    let dposes = 0;
    for (const move of moves) {
      x.setDraftSilent({ ...orig, steps: [{ move, dir: 'forward', foot: 'R', pace: 1 }], defense: 'react' });
      const s = x.LAB.get();
      for (const f of s.frames) {
        if (!f.defender) continue;
        const j = x.RIG.pose(f.defender, false);
        const m = measure(j, f.defender.heading || 0);
        dposes++;
        for (const side of [-1, 1]) {
          const a = m[side];
          dagg.abd.push(a.abd); dagg.sag.push(a.sag); dagg.flex.push(a.flex);
          dagg.elbowZ.push(a.elbowZ); dagg.handZ.push(a.handZ); dagg.elbowX.push(a.elbowX); dagg.drop.push(a.drop);
          const bad = [];
          if (a.abd > 32) bad.push(`abduct ${a.abd}`);
          if (a.sag > 30) bad.push(`upper arm behind ${a.sag}`);
          if (a.elbowZ < -0.12) bad.push(`elbow behind ${a.elbowZ}`);
          if (a.handZ < -0.12) bad.push(`hand behind ${a.handZ}`);
          if (a.flex > 85) bad.push(`elbow folded ${a.flex}`);
          if (a.flex < 10) bad.push(`arm locked ${a.flex}`);
          if (a.handX * side < -0.02) bad.push(`hand crossed midline ${a.handX}`);
          if (bad.length) dflags.push({ move, side, bad: bad.join(', '), ...a });
        }
      }
    }
    const stat = arr => {
      const s = arr.slice().sort((p, q) => p - q);
      return { n: s.length, p05: +s[Math.floor(s.length * .05)].toFixed(2), p50: +s[Math.floor(s.length * .5)].toFixed(2), p95: +s[Math.floor(s.length * .95)].toFixed(2), min: +s[0].toFixed(2), max: +s[s.length - 1].toFixed(2) };
    };
    const dstat = Object.fromEntries(Object.entries(dagg).map(([k, v]) => [k, v.length ? stat(v) : null]));
    x.setDraft(orig);
    for (const v of Object.values(perMove)) { v.abd = +v.abd.toFixed(1); v.sag = +(v.sag || 0).toFixed(1); v.handZmin = +v.handZmin.toFixed(2); v.elbowZmin = +v.elbowZmin.toFixed(2); v.flexMax = +v.flexMax.toFixed(0); }
    return { mocap: MOCAP, poses, flags: flags.length, sample: flags.slice(0, 40), perMove, stats: Object.fromEntries(Object.entries(agg).map(([k, v]) => [k, stat(v)])),
      defender: { poses: dposes, flags: dflags.length, stats: dstat, sample: dflags.slice(0, 12) } };
  });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ...report, errors }, null, 2));
  console.log(JSON.stringify({ mocap: report.mocap, poses: report.poses, flags: report.flags, stats: report.stats, errors }, null, 2));
  console.log('--- per move (worst) ---');
  const pm = Object.entries(report.perMove).sort((a, b) => b[1].esc - a[1].esc).slice(0, 12);
  console.log(pm.map(([k, v]) => `${k}: abd ${v.abd} / sag ${v.sag} / flex ${v.flexMax} / handZ ${v.handZmin} / elbowZ ${v.elbowZmin} / escapes ${v.esc}`).join('\n'));
  console.log('--- worst sample ---');
  console.log(JSON.stringify(report.sample.slice(0, 25), null, 1));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
