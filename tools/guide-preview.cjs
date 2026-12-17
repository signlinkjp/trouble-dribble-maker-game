// Dribble Maker — visual guide / rig preview capture.
//
// Renders the studio headlessly (WebGL via SwiftShader) and writes one still per
// feature, so the new rig (ankle, toe, three-segment spine), the visual guides
// (footstep prints, ball lane with arrows, contact flash and ripple), the
// defender's feint reaction and the cone marker can be checked by eye.
//
//   NODE_PATH=<playwright-core> node tools/guide-preview.cjs <outDir>
//
// Writes <outDir>/NN-*.png and <outDir>/preview.json (metrics for each shot).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots-guide');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const report = { shots: [], errors: [] };

  async function open(width, height) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', e => report.errors.push(String(e)));
    await page.goto(PAGE, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 40000 });
    await page.evaluate(() => {
      document.getElementById('splash').style.display = 'none';
      document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== 'editor'; });
      document.getElementById('trail').checked = false;
    });
    return page;
  }

  const phone = await open(390, 844);
  const setDraft = (page, steps, defense) => page.evaluate(([st, df]) => {
    const x = window.__TDM_TEST, o = x.getDraft();
    x.setDraft({ ...o, steps: st, defense: df });
    const s = x.LAB.get();
    const ev = s.events.filter(e => e.accepted && !e.skipped);
    return {
      dur: s.frames.length / 120, contacts: ev.length, misses: s.stats.misses,
      surfaceMaxMm: +(s.stats.surfaceMaxError * 1000).toFixed(2),
      first: ev.length ? ev[0].t : s.frames.length / 240,
      last: ev.length ? ev[ev.length - 1].t : s.frames.length / 120,
      parts: ev.map(e => e.part),
      maxStumble: +Math.max(0, ...s.frames.map(f => (f.defender && f.defender.stumble) || 0)).toFixed(3),
      stumbleAt: +((s.frames.findIndex(f => f.defender && f.defender.stumble > 0.5)) / 120 || 0).toFixed(2),
    };
  }, [steps, defense]);
  const shot = async (page, name, t, opts) => {
    await page.evaluate(([tt, o]) => {
      const x = window.__TDM_TEST;
      if (o.cam) { const s = x.sample(tt); x.cam(Object.assign({ x: s.x, z: s.z }, o.cam)); }
      else x.cam(null);
      x.setTime(tt);
    }, [t, opts || {}]);
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false });
    report.shots.push(name);
  };
  const pitch = async (page, name, t, opts) => {
    await page.evaluate(([tt, o]) => {
      const x = window.__TDM_TEST;
      if (o.cam) { const s = x.sample(tt); x.cam(Object.assign({ x: s.x, z: s.z }, o.cam)); }
      x.setTime(tt);
    }, [t, opts || {}]);
    await page.waitForTimeout(180);
    await page.locator('#pitch').screenshot({ path: path.join(OUT, name + '.png') });
    report.shots.push(name);
  };

  // 1. the studio at the key moment of a feint, whole screen (layout check)
  let m = await setDraft(phone, [{ move: 'body', dir: 'forward', foot: 'R', pace: 1 }], 'react');
  await phone.locator('[data-view=rear]').click();
  await shot(phone, '01-studio-rear-touch', m.first + 0.04);
  report.body = m;

  // 2-3. top view: prints, ball lane, numbered touches
  m = await setDraft(phone, [{ move: 'double', dir: 'forward', foot: 'R', pace: 1 }], 'none');
  await phone.locator('[data-view=top]').click();
  await pitch(phone, '02-top-double-exit', m.last + 0.10);
  report.double = m;
  m = await setDraft(phone, [
    { move: 'body', dir: 'forward', foot: 'R', pace: 1 },
    { move: 'scissors', dir: 'forward', foot: 'R', pace: 1 },
    { move: 'burst', dir: 'forward', foot: 'L', pace: 1 },
  ], 'react');
  await pitch(phone, '03-top-sequence', m.dur * 0.72);
  report.sequence = m;

  // 4. side view: the lane and the prints from the touchline
  m = await setDraft(phone, [{ move: 'elastico', dir: 'forward', foot: 'R', pace: 1 }], 'none');
  await phone.locator('[data-view=side]').click();
  await pitch(phone, '04-side-elastico', m.last + 0.08);
  report.elastico = m;

  // 5-7. close-ups: inside touch, sole drag, toe poke (ankle + forefoot)
  for (const [move, name] of [['inside', '05-foot-inside'], ['sole', '06-foot-sole'], ['toe', '07-foot-toe']]) {
    m = await setDraft(phone, [{ move, dir: 'forward', foot: 'R', pace: 1 }], 'none');
    await pitch(phone, name, m.first + 0.02, { cam: { a: Math.PI / 2, e: 0.10, scale: 430 } });
    report[name] = m;
  }

  // 8. the defender bought the feint and is beaten a step late
  m = await setDraft(phone, [{ move: 'scissors', dir: 'left', foot: 'R', pace: 1 }], 'react');
  for (const [i, f] of [0.28, 0.45, 0.60, 0.80].entries()) {
    await pitch(phone, `08-df-${i + 1}`, m.dur * f, { cam: { a: 0.55, e: 0.55, scale: 150, x: 0, z: -1.4 } });
  }
  report.defender = m;

  // 9. cone marker instead of a defender
  m = await setDraft(phone, [{ move: 'v', dir: 'forward', foot: 'R', pace: 1 }], 'cone');
  await pitch(phone, '09-cone-marker', m.first + 0.12, { cam: { a: 0.45, e: 0.42, scale: 160 } });
  report.cone = m;

  // 10. an external clip (converted .bvh) driving a technique family
  m = await setDraft(phone, [{ move: 'inside', dir: 'forward', foot: 'R', pace: 1 }], 'none');
  const clip = path.join(OUT, 'sample-clip.json');
  if (fs.existsSync(clip)) {
    await phone.selectOption('#mocapTarget', 'inside');
    await phone.setInputFiles('#mocapClip', clip);
    await phone.waitForTimeout(600);
    await pitch(phone, '10-external-clip', m.first + 0.02, { cam: { a: 0.7, e: 0.30, scale: 220 } });
    report.external = await phone.evaluate(() => ({
      external: window.__TDM_TEST.RIG.external,
      status: document.getElementById('mocapStatus').textContent,
    }));
  }

  fs.writeFileSync(path.join(OUT, 'preview.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ shots: report.shots.length, errors: report.errors, out: OUT }, null, 1));
  await browser.close();
})();
