// Dribble Maker — No.001-T 境界連続性監査（技 → 急加速）
//
// 全50技の「技終了フレーム」→「急加速（burst）開始フレーム」の連続指標を実測する。
//   - 骨盤高 Δ (mm) / 体幹前傾角 Δ (deg, 骨盤中心→頸部関節の進行方向平面での傾き)
//   - 胸郭ピッチ Δ (deg) / 支持脚の膝屈曲 Δ (deg)
//   - 境界直後の沈み込み（再しゃがみ）と直後の戻り（直立戻り）
//   - ボール：境界での飛び・後退なし／押し出し方向とプレー方向の一致
//   - 急加速中の体幹前傾角（12–22° に収まること）
// 各技について「次の足が逆足（例: シザース R → 急加速 L）」と「同じ足（R → R）」の両方を検査。
//
//   NODE_PATH=<playwright-core> node tools/boundary-continuity.cjs [outJson] [pageUrl]
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'verification-boundary-continuity.json');
const PAGE = process.argv[3] || ('file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest');
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });

  const rep = await page.evaluate(() => {
    const x = window.__TDM_TEST, orig = x.getDraft();
    const deg = r => r * 180 / Math.PI;
    const measure = (a, b, dir, footA, footB) => {
      x.setDraftSilent({ ...orig, steps: [{ move: a, dir, foot: footA, pace: 1 }, { move: b, dir, foot: footB, pace: 1 }], defense: 'none' });
      const sim = x.LAB.get(), fs = sim.frames, dt = 1 / 120;
      let bi = -1; for (let i = 1; i < fs.length; i++) if (fs[i].index !== fs[i - 1].index) { bi = i; break; }
      if (bi < 0) return null;
      const rec = [];
      for (let i = 0; i < fs.length; i++) {
        const f = fs[i], j = x.RIG.pose(f, true);
        const h = (f.heading || 0) + (f.spin || 0), fw = [Math.sin(h), 0, Math.cos(h)];
        const v = [j[3].p[0] - j[0].p[0], j[3].p[1] - j[0].p[1], j[3].p[2] - j[0].p[2]];
        const trunk = deg(Math.atan2(v[0] * fw[0] + v[2] * fw[2], v[1]));
        const kf = {};
        for (const sd of ['-1', '1']) {
          const k = sd === '-1' ? 11 : 14;
          const v1 = [j[k].p[0] - j[k + 1].p[0], j[k].p[1] - j[k + 1].p[1], j[k].p[2] - j[k + 1].p[2]];
          const v2 = [j[k + 2].p[0] - j[k + 1].p[0], j[k + 2].p[1] - j[k + 1].p[1], j[k + 2].p[2] - j[k + 1].p[2]];
          kf[sd] = 180 - deg(Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1)))));
        }
        rec.push({ i, t: i * dt, idx: f.index, u: f.u, hipsY: f.hips.y, trunk, chestP: deg(f.chest.pitch), kfL: kf['-1'], kfR: kf['1'], ballX: f.ballX, ballZ: f.ballZ, x: f.x, z: f.z, h, contact: !!f.contact });
      }
      const pre = rec[bi - 1], post = rec[bi];
      const T = post.t;
      // --- 瞬間の連続指標 ---
      const dHipY = (post.hipsY - pre.hipsY) * 1000;            // mm
      const dTrunk = post.trunk - pre.trunk;                    // deg
      const dChest = post.chestP - pre.chestP;                  // deg
      const dKneeL = post.kfL - pre.kfL, dKneeR = post.kfR - pre.kfR;
      const dKnee = Math.abs(dKneeL) > Math.abs(dKneeR) ? dKneeL : dKneeR;
      // --- 骨盤高の軌跡：境界から +0.30 s の窓 ---
      const iEnd = Math.min(rec.length - 1, Math.round((T + 0.30) / dt));
      let minY = 9, minI = bi, maxAfter = -9, reRise = 0;
      for (let i = bi; i <= iEnd; i++) { if (rec[i].hipsY < minY) { minY = rec[i].hipsY; minI = i; } }
      for (let i = minI; i <= iEnd; i++) reRise = Math.max(reRise, rec[i].hipsY - minY);
      const maxDrop = post.hipsY - minY;
      // --- 急加速中の体幹前傾角（u 0..0.45） ---
      let trunkMin = 99, trunkMax = -99, chestMin = 99, chestMax = -99;
      for (let i = bi; i < rec.length; i++) {
        if (rec[i].idx !== post.idx) break;
        if (rec[i].u > 0.45) break;
        trunkMin = Math.min(trunkMin, rec[i].trunk); trunkMax = Math.max(trunkMax, rec[i].trunk);
        chestMin = Math.min(chestMin, rec[i].chestP); chestMax = Math.max(chestMax, rec[i].chestP);
      }
      // --- ボール：境界の飛び、最初のタッチまでの後退、押し出し方向 ---
      // ボール速度の連続性：境界をまたぐ前後の1フレーム変位の変化（跳ね・急停止の量）
      let maxBallStep = 0;
      for (let i = Math.max(2, bi - 2); i <= Math.min(rec.length - 2, bi + 2); i++) {
        const s1x = rec[i].ballX - rec[i - 1].ballX, s1z = rec[i].ballZ - rec[i - 1].ballZ;
        const s0x = rec[i - 1].ballX - rec[i - 2].ballX, s0z = rec[i - 1].ballZ - rec[i - 2].ballZ;
        maxBallStep = Math.max(maxBallStep, Math.hypot(s1x - s0x, s1z - s0z));
      }
      let ci = -1; for (let i = bi; i < rec.length; i++) { if (rec[i].contact) { ci = i; break; } if (rec[i].idx !== post.idx) break; }
      let backBefore = 0, ballPushDeg = null, ballPushSpeed = 0, rootSpeed01 = 0;
      if (ci > 0) {
        const fw0 = [Math.sin(post.h), Math.cos(post.h)];
        // 最初のタッチまでにボールがどれだけ下がったか（負なら後退）
        for (let i = bi; i <= ci; i++) { const d = (rec[i].ballX - rec[bi].ballX) * fw0[0] + (rec[i].ballZ - rec[bi].ballZ) * fw0[1]; backBefore = Math.min(backBefore, d); }
        // タッチ後 0.17 s のボール移動方向 vs 進行方向
        const i1 = Math.min(rec.length - 1, ci + Math.round(0.17 / dt));
        const bd = [rec[i1].ballX - rec[ci].ballX, rec[i1].ballZ - rec[ci].ballZ];
        const rd = [rec[i1].x - rec[bi].x, rec[i1].z - rec[bi].z];
        const bl = Math.hypot(...bd), rl = Math.hypot(...rd);
        if (bl > 0.05 && rl > 0.02) ballPushDeg = deg(Math.acos(Math.max(-1, Math.min(1, (bd[0] * rd[0] + bd[1] * rd[1]) / (bl * rl)))));
        ballPushSpeed = bl / 0.17; rootSpeed01 = rl / ((i1 - bi) * dt);
      }
      const nf = (v, d) => v == null || !Number.isFinite(v) ? null : +v.toFixed(d);
      return {
        pair: a + ' → ' + b + ' (' + footA + '→' + footB + ')',
        dHipYmm: nf(dHipY, 2), dTrunkDeg: nf(dTrunk, 2), dChestPitchDeg: nf(dChest, 2), dKneeFlexDeg: nf(dKnee, 2),
        dKneeFlexLDeg: nf(dKneeL, 2), dKneeFlexRDeg: nf(dKneeR, 2),
        maxDropM: nf(maxDrop, 3), reRiseM: nf(reRise, 3),
        trunkPitchMinDeg: nf(trunkMin, 1), trunkPitchMaxDeg: nf(trunkMax, 1),
        chestPitchMinDeg: nf(chestMin, 1), chestPitchMaxDeg: nf(chestMax, 1),
        boundaryBallJumpMm: nf(maxBallStep * 1000, 2), ballBackBeforeTouchMm: nf(backBefore * 1000, 1),
        ballPushVsHeadingDeg: nf(ballPushDeg, 1), ballPushSpeedMs: nf(ballPushSpeed, 2), rootSpeedAtPushMs: nf(rootSpeed01, 2),
        hipsYAtBoundary: nf(post.hipsY, 4), trunkAtBoundaryDeg: nf(post.trunk, 1),
      };
    };
    const moves = x.moves.map(m => m[0]);
    const rows = [];
    for (const m of moves) {
      for (const [fa, fb] of [['R', 'L'], ['R', 'R']]) {
        const r = measure(m, 'burst', 'forward', fa, fb); if (r) rows.push(r);
      }
    }
    // also the 5 built-in examples exactly as shipped (dir left / forward etc.)
    const ex = [];
    const EX = [['body', 'forward', 'R', 'burst', 'forward', 'R'], ['scissors', 'left', 'R', 'burst', 'left', 'L'], ['double', 'forward', 'R', 'burst', 'forward', 'R'], ['elastico', 'left', 'R', 'burst', 'left', 'L'], ['roulette', 'forward', 'R', 'burst', 'forward', 'R']];
    for (const [a, d1, f1, b, d2, f2] of EX) {
      x.setDraftSilent({ ...orig, steps: [{ move: a, dir: d1, foot: f1, pace: 1 }, { move: b, dir: d2, foot: f2, pace: 1 }], defense: 'none' });
      // direction changes are covered by the residual blend; measure with same-dir helper
      ex.push(measure(a, b, d1, f1, f2));
    }
    x.setDraftSilent(orig);
    return { rows, examples: ex };
  });

  const TH = {
    dHipYmm: 10,          // 骨盤高の段差 ≤ 10 mm
    dTrunkDeg: 3.0,       // 体幹前傾角（骨盤→頸部）の段差 ≤ 3°
    dChestPitchDeg: 3.0,  // 胸郭ピッチの段差 ≤ 3°
    dKneeFlexDeg: 6.0,    // 支持脚の膝屈曲の段差 ≤ 6°
    maxDropM: 0.030,      // 境界直後にさらに沈み込む量 ≤ 3 cm（再しゃがみ禁止）
    reRiseM: 0.050,       // 沈み込みからの戻り ≤ 5 cm（直立戻り禁止）
    trunkLeanMinDeg: 12, trunkLeanMaxDeg: 22,   // 急加速中の体幹前傾角 12–22°
    boundaryBallJumpMm: 12,     // 境界でのボール速度の跳び（1フレーム変位の変化）≤ 12 mm
    ballBackBeforeTouchMm: -10, // タッチ前のボール後退は 10 mm まで
    ballPushVsHeadingDeg: 20,   // 押し出し方向と進行方向のズレ ≤ 20°
  };
  const flags = [];
  const rows = rep.rows.filter(Boolean);
  for (const r of rows) {
    if (Math.abs(r.dHipYmm) > TH.dHipYmm) flags.push({ pair: r.pair, metric: 'dHipYmm', v: r.dHipYmm });
    if (Math.abs(r.dTrunkDeg) > TH.dTrunkDeg) flags.push({ pair: r.pair, metric: 'dTrunkDeg', v: r.dTrunkDeg });
    if (Math.abs(r.dChestPitchDeg) > TH.dChestPitchDeg) flags.push({ pair: r.pair, metric: 'dChestPitchDeg', v: r.dChestPitchDeg });
    if (Math.abs(r.dKneeFlexDeg) > TH.dKneeFlexDeg) flags.push({ pair: r.pair, metric: 'dKneeFlexDeg', v: r.dKneeFlexDeg });
    if (r.maxDropM > TH.maxDropM) flags.push({ pair: r.pair, metric: 'maxDropM', v: r.maxDropM });
    if (r.reRiseM > TH.reRiseM) flags.push({ pair: r.pair, metric: 'reRiseM', v: r.reRiseM });
    if (r.trunkPitchMinDeg < TH.trunkLeanMinDeg) flags.push({ pair: r.pair, metric: 'trunkPitchMinDeg', v: r.trunkPitchMinDeg });
    if (r.trunkPitchMaxDeg > TH.trunkLeanMaxDeg) flags.push({ pair: r.pair, metric: 'trunkPitchMaxDeg', v: r.trunkPitchMaxDeg });
    if (r.boundaryBallJumpMm > TH.boundaryBallJumpMm) flags.push({ pair: r.pair, metric: 'boundaryBallJumpMm', v: r.boundaryBallJumpMm });
    if (r.ballBackBeforeTouchMm < TH.ballBackBeforeTouchMm) flags.push({ pair: r.pair, metric: 'ballBackBeforeTouchMm', v: r.ballBackBeforeTouchMm });
    if (r.ballPushVsHeadingDeg != null && r.ballPushVsHeadingDeg > TH.ballPushVsHeadingDeg) flags.push({ pair: r.pair, metric: 'ballPushVsHeadingDeg', v: r.ballPushVsHeadingDeg });
  }
  const worst = (key, abs) => rows.reduce((b, r) => (r[key] == null ? b : (b == null || (abs ? Math.abs(r[key]) : r[key]) > (abs ? Math.abs(b[key]) : b[key]) ? r : b)), null);
  const summary = { tool: 'tools/boundary-continuity.cjs', combos: rows.length, thresholds: TH, pass: flags.length === 0,
    worst: {
      dHipYmm: worst('dHipYmm', true), dTrunkDeg: worst('dTrunkDeg', true), dChestPitchDeg: worst('dChestPitchDeg', true),
      dKneeFlexDeg: worst('dKneeFlexDeg', true), maxDropM: worst('maxDropM'), reRiseM: worst('reRiseM'),
      trunkMin: worst('trunkPitchMinDeg'), trunkMax: worst('trunkPitchMaxDeg'),
      ballJump: worst('boundaryBallJumpMm'), ballBack: worst('ballBackBeforeTouchMm', true), ballPushDeg: worst('ballPushVsHeadingDeg'),
    } };
  const out = { ...summary, flags, rows, examples: rep.examples, errors };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  const w = summary.worst;
  console.log('boundary continuity: combos', rows.length, 'flags', flags.length, 'errors', errors.length);
  console.log(JSON.stringify({
    dHipYmm: w.dHipYmm && [w.dHipYmm.dHipYmm, w.dHipYmm.pair], dTrunkDeg: w.dTrunkDeg && [w.dTrunkDeg.dTrunkDeg, w.dTrunkDeg.pair],
    dChestPitchDeg: w.dChestPitchDeg && [w.dChestPitchDeg.dChestPitchDeg, w.dChestPitchDeg.pair], dKneeFlexDeg: w.dKneeFlexDeg && [w.dKneeFlexDeg.dKneeFlexDeg, w.dKneeFlexDeg.pair],
    maxDropM: w.maxDropM && [w.maxDropM.maxDropM, w.maxDropM.pair], reRiseM: w.reRiseM && [w.reRiseM.reRiseM, w.reRiseM.pair],
    trunkMin: w.trunkMin && [w.trunkMin.trunkPitchMinDeg, w.trunkMin.pair], trunkMax: w.trunkMax && [w.trunkMax.trunkPitchMaxDeg, w.trunkMax.pair],
    ballJump: w.ballJump && [w.ballJump.boundaryBallJumpMm, w.ballJump.pair], ballBack: w.ballBack && [w.ballBack.ballBackBeforeTouchMm, w.ballBack.pair],
    ballPushDeg: w.ballPushDeg && [w.ballPushDeg.ballPushVsHeadingDeg, w.ballPushDeg.pair],
  }, null, 1));
  console.log(flags.slice(0, 20).map(f => JSON.stringify(f)).join('\n'));
  console.log(summary.pass ? 'BOUNDARY CONTINUITY PASS' : 'BOUNDARY CONTINUITY REVIEW');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
