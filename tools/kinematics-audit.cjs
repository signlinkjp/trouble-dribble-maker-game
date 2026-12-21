// Dribble Maker — No.001-R kinematic realism audit (PT-style).
//
// Runs the rendered skeleton (RIG.pose) and skinned shoes (RIG.geometry) for every
// move and measures the No.001-R pillars against the "air chair / stiff body" state:
//
//   stance      pelvis height, knee flexion of the grounded leg (target 15-38 deg)
//   sole        lowest point of the skinned boot vs the floor on planted frames
//               (penetration / float, mm)
//   rockers     heel-strike (toe-up) and forefoot push-off (heel-up + toe bend)
//   pelvis      lateral translation / frontal list / transverse rotation ranges and
//               the timing of their peaks around each touch (staggered = "tame")
//   spine       how the twist is shared: lumbar vs thoracic vs shoulder girdle
//   kneeToe     angle between the knee flexion plane and the foot's toe direction
//   arms        contralateral arm-leg coupling (opposite hand forward with foot)
//   feint       upper body (chest) peak vs lower body (pelvis translation) peak
//
//   NODE_PATH=<playwright-core> node tools/kinematics-audit.cjs [outJson] [pageUrl]
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'verification-kinematics.json');
const PAGE = process.argv[3] || ('file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest');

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
    const angD = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
    const rot = (q, v) => { // quaternion rotation
      const u = [q[0], q[1], q[2]], t = [2 * (u[1] * v[2] - u[2] * v[1]), 2 * (u[2] * v[0] - u[0] * v[2]), 2 * (u[0] * v[1] - u[1] * v[0])];
      return [v[0] + q[3] * t[0] + (u[1] * t[2] - u[2] * t[1]), v[1] + q[3] * t[1] + (u[2] * t[0] - u[0] * t[2]), v[2] + q[3] * t[2] + (u[0] * t[1] - u[1] * t[0])];
    };
    const yawOf = q => { const f = rot(q, [0, 0, 1]); return Math.atan2(f[0], f[2]); };

    const FEINTS = new Set(['body', 'shoulderDrop', 'insideFeint', 'outsideFeint', 'hesitation', 'fake']);
    const res = { page: location.href, moves: 0, frames: 0, summary: {}, perMove: {} };
    const agg = {
      hipYmean: [], kneeFlexMean: [], kneeFlexP10: [], kneeFlexP90: [], kneeFlexMax: [],
      solePenMaxMm: 0, soleFloatMaxMm: 0, soleBadFrames: 0, plantedFrames: 0,
      heelStrikeN: 0, pushOffN: 0, heelPeakDeg: 0, pushPeakDeg: 0, toeBendPeakDeg: 0,
      pelvisLatRange: [], pelvisListRange: [], pelvisRotRange: [],
      transLead: [], listLead: [], rotLead: [],
      lumbarShare: [], thoracicShare: [], shoulderShare: [],
      kneeToeMean: [], armOppositeFrac: [],
      feintUpperLead: [],
    };
    const pushArr = (k, v) => agg[k].push(v);

    for (const [move] of x.moves) {
      x.setDraftSilent({ ...orig, steps: [{ move, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      const sim = x.LAB.get(), fs = sim.frames, n = fs.length, dt = 1 / 120;
      res.moves++; res.frames += n;
      const M = {
        hipY: { min: 9, max: -9, sum: 0 }, kneeFlex: [], solePenMin: 9, soleFloatMax: -9, planted: 0,
        heelN: 0, pushN: 0, heelMax: 0, pushMax: 0, toeMax: 0,
        pelvisLat: [9, -9], pelvisList: [9, -9], pelvisRot: [9, -9],
        lumbar: [], shoulder: [],
        kneeToe: [], strideD: [], handD: [], armCorr: null,
      };
      // per-frame joint/pose records
      const rec = [];
      for (let i = 0; i < n; i++) {
        const f = fs[i], t = i * dt;
        const j = x.RIG.pose(f, true);
        const geo = x.RIG.geometry(f, true);
        // sole lowest point per foot
        const shoeMin = { '-1': 9, '1': 9 };
        for (let mi = 0; mi < geo.length; mi++) {
          const bone = x.RIG.meshes[mi].bone; if (bone === undefined) continue;
          const k = bone === 13 ? '-1' : '1', a = geo[mi].data;
          for (let v = 0; v < a.length; v += 9) if (a[v + 1] < shoeMin[k]) shoeMin[k] = a[v + 1];
        }
        const h = (f.heading || 0) + (f.spin || 0);
        const co = Math.cos(h), si = Math.sin(h);
        // pelvis in body frame (lateral offset from root)
        const dpx = f.hips.x - f.x, dpz = f.hips.z - f.z;
        const lat = dpx * co - dpz * si;           // sideways in the heading frame
        const yaw0 = f.hips.yaw, relYaw = angD(f.hips.yaw, h);
        const spin = f.spin || 0;
        M.hipY.min = Math.min(M.hipY.min, f.hips.y); M.hipY.max = Math.max(M.hipY.max, f.hips.y); M.hipY.sum += f.hips.y;
        M.pelvisLat[0] = Math.min(M.pelvisLat[0], lat); M.pelvisLat[1] = Math.max(M.pelvisLat[1], lat);
        M.pelvisList[0] = Math.min(M.pelvisList[0], deg(f.hips.roll)); M.pelvisList[1] = Math.max(M.pelvisList[1], deg(f.hips.roll));
        const pr = deg(angD(f.hips.yaw, h));
        M.pelvisRot[0] = Math.min(M.pelvisRot[0], pr); M.pelvisRot[1] = Math.max(M.pelvisRot[1], pr);
        // spine distribution (angles about world Y)
        const yH = yawOf(j[0].q), yS = yawOf(j[1].q), yC = yawOf(j[2].q);
        const totalTw = angD(yC, yH);
        // shoulder line (across j[5] L -> j[8] R)
        const sv = [j[8].p[0] - j[5].p[0], 0, j[8].p[2] - j[5].p[2]];
        const sf = [-sv[2], 0, sv[0]];
        const ySh = Math.atan2(sf[0], sf[2]);
        const shExtra = angD(ySh, yC);
        if (Math.abs(totalTw) > 0.05) { M.lumbar.push(Math.abs(angD(yS, yH) / totalTw)); M.shoulder.push(Math.abs(shExtra / totalTw)); }
        for (const sd of ['-1', '1']) {
          const k2 = sd === '-1' ? -1 : 1;
          const ft = f.feet[sd], hip = j[sd === '-1' ? 11 : 14].p, knee = j[sd === '-1' ? 12 : 15].p, ank = j[sd === '-1' ? 13 : 16].p;
          const v1 = [hip[0] - knee[0], hip[1] - knee[1], hip[2] - knee[2]], v2 = [ank[0] - knee[0], ank[1] - knee[1], ank[2] - knee[2]];
          const l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
          const interior = deg(Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (l1 * l2 || 1)))));
          const flex = 180 - interior;   // 0 = straight leg, 90 = right angle at the knee
          const planted = ank[1] <= 0.105;      // ankle near the floor (or in a low rocker)
          if (planted) {
            M.kneeFlex.push(flex);
            M.planted++;
            const sy = shoeMin[sd];
            if (sy < M.solePenMin) M.solePenMin = sy;
            if (-sy > M.soleFloatMax) M.soleFloatMax = -sy;
            if (sy < -0.004 || sy > 0.012) agg.soleBadFrames++;
            // knee flexion plane vs toe direction: the knee must bend toward the toe
            // (hip->ankle axis u; project the knee bend and the toe direction onto the
            // plane perpendicular to u and compare them)
            const ua = [ank[0] - hip[0], ank[1] - hip[1], ank[2] - hip[2]], ul = Math.hypot(...ua) || 1;
            const u3 = [ua[0] / ul, ua[1] / ul, ua[2] / ul];
            const kb = [knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]];
            const ka = kb[0] * u3[0] + kb[1] * u3[1] + kb[2] * u3[2];
            const bd = [kb[0] - u3[0] * ka, kb[1] - u3[1] * ka, kb[2] - u3[2] * ka];
            const bl = Math.hypot(...bd);
            const hz0 = [Math.sin(ft.yaw), 0, Math.cos(ft.yaw)], ha = hz0[0] * u3[0] + hz0[2] * u3[2];
            const hp0 = [hz0[0] - u3[0] * ha, -u3[1] * ha, hz0[2] - u3[2] * ha];
            const hl = Math.hypot(...hp0);
            if (bl > 0.02 && hl > 0.3) {
              const cosang = Math.max(-1, Math.min(1, (bd[0] * hp0[0] + bd[1] * hp0[1] + bd[2] * hp0[2]) / (bl * hl)));
              M.kneeToe.push(deg(Math.acos(cosang)));
            }
          }
          // rockers (from the authored foot pitch / toe)
          const pitchDeg = deg(ft.pitch || 0), toeDeg = deg(ft.toe || 0);
          if (pitchDeg < -4 && ank[1] < 0.12) { M.heelN++; M.heelMax = Math.max(M.heelMax, -pitchDeg); }
          if (pitchDeg > 6 && ank[1] < 0.14) { M.pushN++; M.pushMax = Math.max(M.pushMax, pitchDeg); M.toeMax = Math.max(M.toeMax, toeDeg); }
        }
        // arms: contralateral coupling — stride (R foot ahead vs L foot ahead) against the
        // arm differential (R hand ahead vs L hand ahead). A negative correlation means the
        // opposite hand comes forward with the forward foot; reported as -corr (positive = good).
        const fw = [Math.sin(h), 0, Math.cos(h)];
        const handFwd = sd => { const a = sd < 0 ? 5 : 8; const d = [j[a + 2].p[0] - j[a].p[0], j[a + 2].p[2] - j[a].p[2]]; return d[0] * fw[0] + d[1] * fw[2]; };
        const footFwd = sd => { const ft = f.feet[sd]; return (ft.x - f.hips.x) * fw[0] + (ft.z - f.hips.z) * fw[2]; };
        M.strideD.push(footFwd('1') - footFwd('-1'));
        M.handD.push(handFwd(1) - handFwd(-1));
        rec.push({ t, u: f.u, lat, roll: deg(f.hips.roll), rot: pr, cr: deg(f.chest.roll), cy: deg(angD(f.chest.yaw, f.hips.yaw)), contact: !!f.contact });
      }
      // timing offsets around each touch: peaks of translation / list / rotation vs the touch
      const cs = [...new Set(rec.filter(r => r.contact).map(r => Math.round(r.u * 100)))].map(v => v / 100);
      const contactsU = ((x.planLocal({ move, dir: 'forward', foot: 'R', pace: 1 }, 0, 0).contacts) || []).map(c => c.u);
      const uOf = rec.map(r => r.u);
      for (const cu of contactsU) {
        const win = rec.map((r, i) => ({ ...r, i })).filter(r => r.u >= cu - 0.30 && r.u <= cu + 0.35);
        if (!win.length) continue;
        const peak = (getter, sign) => { let best = win[0], bv = -1; for (const r of win) { const v = Math.abs(getter(r)); if (v > bv) { bv = v; best = r; } } return best.u; };
        // local peak of lateral deviation relative to the window mean, list, rotation
        const latMean = win.reduce((a, r) => a + r.lat, 0) / win.length;
        const pT = peak(r => r.lat - latMean), pL = peak(r => r.roll), pR = peak(r => r.rot);
        agg.transLead.push(pT - cu); agg.listLead.push(pL - cu); agg.rotLead.push(pR - cu);
      }
      M.hipY.mean = M.hipY.sum / n;
      M.kneeFlexMean = M.kneeFlex.length ? M.kneeFlex.reduce((a, b) => a + b, 0) / M.kneeFlex.length : null;
      M.kneeFlexP10 = M.kneeFlex.length ? M.kneeFlex.slice().sort((a, b) => a - b)[Math.floor(M.kneeFlex.length * .1)] : null;
      M.kneeFlexP90 = M.kneeFlex.slice().sort((a, b) => a - b)[Math.floor(M.kneeFlex.length * .9)];
      M.kneeFlexMax = Math.max(...M.kneeFlex);
      M.kneeToeMean = M.kneeToe.length ? M.kneeToe.reduce((a, b) => a + b, 0) / M.kneeToe.length : null;
      M.lumbarShare = M.lumbar.length ? M.lumbar.reduce((a, b) => a + b, 0) / M.lumbar.length : null;
      M.shoulderShare = M.shoulder.length ? M.shoulder.reduce((a, b) => a + b, 0) / M.shoulder.length : null;
      {const xs = M.strideD, ys = M.handD, n2 = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n2, my = ys.reduce((a, b) => a + b, 0) / n2;
       let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n2; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
       M.armCorr = (sxx > 1e-9 && syy > 1e-9) ? -(sxy / Math.sqrt(sxx * syy)) : null;}
      M.feintUpperLead = null;
      if (FEINTS.has(move)) {
        // locus of the fake: upper body (chest roll) vs lower body (pelvis lateral) peak
        let bU = rec[0], bL = rec[0], bu = -1, bl = -1;
        for (const r of rec) { if (Math.abs(r.cr) > bu) { bu = Math.abs(r.cr); bU = r; } if (Math.abs(r.lat) > bl) { bl = Math.abs(r.lat); bL = r; } }
        M.feintUpperLead = +(bU.u - bL.u).toFixed(3);
        agg.feintUpperLead.push(M.feintUpperLead);
      }
      const nf = (v, d) => v == null || !Number.isFinite(v) ? null : +v.toFixed(d);
      res.perMove[move] = {
        hipY: nf(M.hipY.mean, 3), hipYmin: nf(M.hipY.min, 3), hipYmax: nf(M.hipY.max, 3),
        kneeFlexMean: nf(M.kneeFlexMean, 1), kneeFlexP10: nf(M.kneeFlexP10, 1), kneeFlexP90: nf(M.kneeFlexP90, 1), kneeFlexMax: nf(M.kneeFlexMax, 1),
        solePenMaxMm: nf(-M.solePenMin * 1000, 2), soleFloatMaxMm: nf(M.soleFloatMax * 1000, 2), plantedFrames: M.planted,
        heelStrikeN: M.heelN, heelPeakDeg: nf(M.heelMax, 1), pushOffN: M.pushN, pushPeakDeg: nf(M.pushMax, 1), toeBendPeakDeg: nf(M.toeMax, 1),
        pelvisLatRangeCm: nf((M.pelvisLat[1] - M.pelvisLat[0]) * 100, 1),
        pelvisListRangeDeg: nf(M.pelvisList[1] - M.pelvisList[0], 1),
        pelvisRotRangeDeg: nf(M.pelvisRot[1] - M.pelvisRot[0], 1),
        lumbarShare: nf(M.lumbarShare, 3), shoulderShare: nf(M.shoulderShare, 3),
        kneeToeDeg: nf(M.kneeToeMean, 1), armCounterCorr: nf(M.armCorr, 2), feintUpperLead: M.feintUpperLead,
      };
      const nz = (k, v) => { if (v != null && Number.isFinite(v)) pushArr(k, v); };
      nz('hipYmean', res.perMove[move].hipY); nz('kneeFlexMean', res.perMove[move].kneeFlexMean);
      nz('kneeFlexP10', res.perMove[move].kneeFlexP10); nz('kneeFlexP90', res.perMove[move].kneeFlexP90); nz('kneeFlexMax', res.perMove[move].kneeFlexMax);
      if(res.perMove[move].solePenMaxMm!=null)agg.solePenMaxMm = Math.max(agg.solePenMaxMm, res.perMove[move].solePenMaxMm);
      if(res.perMove[move].soleFloatMaxMm!=null)agg.soleFloatMaxMm = Math.max(agg.soleFloatMaxMm, res.perMove[move].soleFloatMaxMm);
      agg.plantedFrames += M.planted;
      agg.heelStrikeN += M.heelN; agg.pushOffN += M.pushN; agg.heelPeakDeg = Math.max(agg.heelPeakDeg, M.heelMax); agg.pushPeakDeg = Math.max(agg.pushPeakDeg, M.pushMax); agg.toeBendPeakDeg = Math.max(agg.toeBendPeakDeg, M.toeMax);
      nz('pelvisLatRange', res.perMove[move].pelvisLatRangeCm); nz('pelvisListRange', res.perMove[move].pelvisListRangeDeg); nz('pelvisRotRange', res.perMove[move].pelvisRotRangeDeg);
      nz('lumbarShare', res.perMove[move].lumbarShare); nz('shoulderShare', res.perMove[move].shoulderShare);
      nz('kneeToeMean', res.perMove[move].kneeToeDeg); nz('armOppositeFrac', res.perMove[move].armCounterCorr);
    }
    x.setDraft(orig);
    const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
    const rng = a => a.length ? [+Math.min(...a).toFixed(3), +Math.max(...a).toFixed(3)] : null;
    const mn = (a, d) => a.length ? +(mean(a).toFixed(d)) : null;
    const mx = a => a.length ? +Math.max(...a).toFixed(1) : null;
    res.summary = {
      moves: res.moves, frames: res.frames,
      hipYmeanRange: rng(agg.hipYmean),
      kneeFlexMeanRange: rng(agg.kneeFlexMean), kneeFlexP10Range: rng(agg.kneeFlexP10), kneeFlexP90Range: rng(agg.kneeFlexP90), kneeFlexMaxRange: rng(agg.kneeFlexMax),
      solePenetrationMaxMm: +agg.solePenMaxMm.toFixed(2), soleFloatMaxMm: +agg.soleFloatMaxMm.toFixed(2), soleBadFrames: agg.soleBadFrames, plantedFrames: agg.plantedFrames,
      heelStrikeFrames: agg.heelStrikeN, pushOffFrames: agg.pushOffN, heelPeakDeg: +agg.heelPeakDeg.toFixed(1), pushPeakDeg: +agg.pushPeakDeg.toFixed(1), toeBendPeakDeg: +agg.toeBendPeakDeg.toFixed(1),
      pelvisLatRangeCm: rng(agg.pelvisLatRange), pelvisListRangeDeg: rng(agg.pelvisListRange), pelvisRotRangeDeg: rng(agg.pelvisRotRange),
      transLeadMeanU: mn(agg.transLead, 3), listLeadMeanU: mn(agg.listLead, 3), rotLeadMeanU: mn(agg.rotLead, 3),
      lumbarShareMean: mn(agg.lumbarShare, 3), shoulderShareMean: mn(agg.shoulderShare, 3),
      kneeToeDegMean: mn(agg.kneeToeMean, 1), armCounterCorrMean: mn(agg.armOppositeFrac, 2),
      feintUpperLeadMeanU: mn(agg.feintUpperLead, 3),
    };
    return res;
  });
  rep.errors = errors;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(rep, null, 2));
  console.log('kinematics:', JSON.stringify(rep.summary, null, 1));
  console.log('errors', errors.length, errors.slice(0, 2));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
