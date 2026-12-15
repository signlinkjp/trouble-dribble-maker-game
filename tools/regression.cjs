// Dribble Maker — browser regression (Node.js + Playwright core)
// Loads TDM/Web/index.html?tdmtest in Chromium at an iPhone viewport with a mock
// iOS bridge, checks the 50 moves, 21 clips, contact misses, the share/haptic
// bridge and JS errors, and writes screenshots.
//
//   NODE_PATH=work/_pwe2e/node_modules node tools/regression.cjs [outDir]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'TDM/Web/index.html') + '?tdmtest';
const CHROME = process.env.CHROME_PATH || '/workspace/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const OUT = process.argv[2] || path.join(ROOT, 'shots');
const MOCK = `window.bridgeCalls=[];
window.webkit={messageHandlers:{
  tdmShare:{postMessage:m=>window.bridgeCalls.push(m)},
  tdmHaptic:{postMessage:m=>window.bridgeCalls.push({kind:'haptic'})}}};`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader'],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript(MOCK);

  await page.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('!!window.__TDM_TEST', null, { timeout: 30000 });

  const title = await page.title();
  const header = (await page.locator('header strong').innerText()).trim();
  await page.screenshot({ path: path.join(OUT, '01-splash.png') });

  await page.locator('#start').click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, '02-home.png') });

  await page.locator('[data-go=editor]').first().click();
  await page.waitForTimeout(400);

  const moveCheck = await page.evaluate(() => {
    const x = window.__TDM_TEST, orig = x.getDraft(), r = [];
    for (const [move] of x.moves) {
      x.setDraftSilent({ ...orig, steps: [{ move, dir: 'forward', foot: 'R', pace: 1 }], defense: 'none' });
      const s = x.LAB.get();
      const finite = s.frames.every(f => x.RIG.pose(f, true).every(j => j.p.every(Number.isFinite) && j.q.every(Number.isFinite)));
      r.push({ move, finite, misses: s.stats.misses, frames: s.frames.length });
    }
    x.setDraft({ ...orig, steps: [{ move: 'body', dir: 'forward', foot: 'R', pace: 1 }], defense: 'react' });
    return {
      moves: r.length,
      finite: r.filter(a => a.finite).length,
      misses: r.reduce((a, b) => a + b.misses, 0),
      clips: Object.keys(x.clips).length,
      clipNames: Object.keys(x.clips),
      bad: r.filter(a => !a.finite || a.misses > 0),
    };
  });

  // multi-move sequence with a defender: body feint → scissors → burst (pace 1)
  // and the same sequence with a 1.45x burst, kept as information only: the
  // unmodified No.001-I page gives the same single contact miss at that pace.
  const sequence = (burstPace) => page.evaluate((pace) => {
    const x = window.__TDM_TEST, orig = x.getDraft();
    x.setDraft({ ...orig, steps: [
      { move: 'body', dir: 'right', foot: 'R', pace: 1 },
      { move: 'scissors', dir: 'left', foot: 'R', pace: 1 },
      { move: 'burst', dir: 'left', foot: 'L', pace },
    ], defense: 'react' });
    const s = x.LAB.get();
    const finite = s.frames.every(f => x.RIG.pose(f, true).every(j => j.p.every(Number.isFinite) && j.q.every(Number.isFinite)));
    return { frames: s.frames.length, misses: s.stats.misses, finite };
  }, burstPace);
  const combined = await sequence(1);
  const combinedBurst145 = await sequence(1.45);

  await page.evaluate("document.getElementById('play').click()");
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, '03-editor-play.png') });
  await page.evaluate("document.getElementById('pause').click()");
  await page.evaluate("document.getElementById('feet').click()");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, '04-editor-feet.png') });

  // haptic bridge: adding a move calls beep() → tdmHaptic
  await page.evaluate("document.getElementById('add').click()");
  await page.waitForTimeout(200);
  const haptic = await page.evaluate("window.bridgeCalls.some(m=>m.kind==='haptic')");

  // JSON share through the mock native bridge
  await page.evaluate("document.getElementById('share').click()");
  await page.waitForFunction("window.bridgeCalls.some(m=>m.kind==='file')", null, { timeout: 15000 });
  const fileBridge = await page.evaluate(`(() => {
    const f = window.bridgeCalls.find(m => m.kind === 'file');
    const bin = Uint8Array.from(atob(f.base64), c => c.charCodeAt(0));
    const x = JSON.parse(new TextDecoder().decode(bin));
    return { name: f.name, format: x.format, steps: x.steps.length, name2: x.name };
  })()`);

  // text share through the mock native bridge
  await page.evaluate("document.getElementById('shareApp').click()");
  await page.waitForFunction("window.bridgeCalls.some(m=>m.kind==='text')", null, { timeout: 15000 });
  const textBridge = await page.evaluate("window.bridgeCalls.find(m=>m.kind==='text').text");

  await page.locator('header [data-go=home]').click();
  await page.waitForTimeout(300);
  await page.locator('#home [data-go=examples]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '05-examples.png') });
  await page.locator('[data-go=settings]').first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '06-settings.png') });
  const settingsFooter = (await page.locator('#settings small').innerText()).trim();

  // storage keys must stay tdm-v1-*; share format must stay TDM-1
  const storage = await page.evaluate(() => ({
    draft: localStorage.getItem('tdm-v1-draft') !== null,
    settings: localStorage.getItem('tdm-v1-settings') !== null,
    keys: Object.keys(localStorage),
  }));

  const result = {
    url: PAGE, title, header, settingsFooter,
    moves: moveCheck.moves, finite: moveCheck.finite, misses: moveCheck.misses,
    clips: moveCheck.clips, clipNames: moveCheck.clipNames, bad: moveCheck.bad,
    combined, combinedBurst145, haptic, fileBridge, textBridge, storage, errors,
  };
  const pass = moveCheck.moves === 50 && moveCheck.finite === 50 && moveCheck.misses === 0 &&
    moveCheck.clips === 21 && combined.finite && combined.misses === 0 &&
    haptic && fileBridge.format === 'TDM-1' && fileBridge.steps > 0 && !!textBridge &&
    title === 'Dribble Maker' && header.startsWith('Dribble Maker') &&
    storage.keys.every(k => k.startsWith('tdm-v1-')) && errors.length === 0;
  result.pass = pass;
  fs.writeFileSync(path.join(OUT, 'regression.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  console.log(pass ? 'REGRESSION PASS' : 'REGRESSION FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(1); });
