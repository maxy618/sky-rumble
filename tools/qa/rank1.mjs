// Rank I milestone QA: hangar selection, both new cockpits, ground war, bombsight.
// Usage: node tools/qa/rank1.mjs [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/rank1';
const url = process.env.QA_URL || 'http://127.0.0.1:4173/';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.QA_CHROME || undefined,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--disable-gpu-sandbox',
    '--no-sandbox',
  ],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
// Capture the stack behind every console.error so geometry/NaN bugs are locatable.
await page.addInitScript(() => {
  const orig = console.error;
  window.__ERR_TRACE__ = [];
  console.error = (...args) => {
    window.__ERR_TRACE__.push(args.map((a) => String(a)).join(' ') + '\n' + new Error().stack);
    orig.apply(console, args);
  };
});
const logs = [];
page.on('console', (m) => {
  if (m.type() === 'error') logs.push(`[error] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

const shot = async (name) => {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  console.log('shot', file);
};

const dumpErrors = async (label) => {
  const traces = await page.evaluate(() => {
    const e = window.__ERR_TRACE__ ?? [];
    window.__ERR_TRACE__ = [];
    return e;
  });
  console.log(`errors after ${label}: ${traces.length}`);
  for (const t of traces.slice(0, 3)) console.log(t.split('\n').slice(0, 8).join('\n'));
};

const load = async () => {
  await page.goto(url, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
  await page.waitForTimeout(1200);
};

const state = () => page.evaluate(() => window.__SKY_RUMBLE__.getState());
const combat = () => page.evaluate(() => window.__SKY_RUMBLE__.getCombatState());

// ---- 1. Hangar on the title screen -------------------------------------
await load();
await shot('01-hangar-i16');
await page.click('#hangar-cards [data-aircraft="i153"]');
await page.waitForTimeout(900);
console.log('selected', await page.evaluate(() => window.__SKY_RUMBLE__.getSelectedAircraft()));
await shot('02-hangar-i153');
await page.click('#hangar-cards [data-aircraft="lagg3_11"]');
await page.waitForTimeout(900);
await shot('03-hangar-lagg3');
await dumpErrors('hangar');

// ---- 2. I-153 cockpit and in-flight look -------------------------------
await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  api.selectAircraft('i153');
  api.startFlight();
});
await page.waitForTimeout(1500);
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
await page.waitForTimeout(700);
await shot('04-i153-cockpit');
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('chase'));
await page.waitForTimeout(600);
await shot('05-i153-chase');
await dumpErrors('i153 cockpit/chase');

// ---- 3. LaGG-3 cockpit + ground war ------------------------------------
await load();
await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  api.selectAircraft('lagg3_11');
  api.startFlight();
});
await page.waitForTimeout(1200);
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
await page.waitForTimeout(600);
await shot('06-lagg3-cockpit');
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('chase'));
await page.waitForTimeout(700);
await shot('06b-lagg3-chase');
await dumpErrors('lagg3 cockpit');

// Low pass over the trench line so infantry/AA/markers are visible.
await page.evaluate(() => window.__SKY_RUMBLE__.teleportTo(0, 260, 420, 0, 95));
await page.waitForTimeout(2600);
await shot('07-front-line');
console.log('front', JSON.stringify(await combat()));
await dumpErrors('front line');

// ---- 4. Bombsight over the enemy base ----------------------------------
await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  api.teleportTo(5100, 700, -3100, 0, 88);
  api.setWeapon('bombs');
});
await page.waitForTimeout(1600);
await shot('08-bombsight-base');
const sol = await combat();
console.log('solution', JSON.stringify(sol.bombSolution), 'score', sol.blueScore, sol.redScore);

const before = await combat();
// The LaGG-3 carries two FAB-100s and one press releases one bomb, so
// bombsRemaining goes from 2 to 1 (not 0) on a single drop.
await page.evaluate(() => window.__SKY_RUMBLE__.dropBomb());
// Software rendering runs the sim far slower than wall clock: shrink the frame
// and drop the quality so the 12 s fall finishes in a sane time, then poll.
await page.setViewportSize({ width: 1024, height: 576 });
await page.evaluate(() => window.__SKY_RUMBLE__.setQuality('low'));
const leftBefore = before.bombsRemaining;
const impact = await page
  .waitForFunction(
    (prevLeft) => {
      const c = window.__SKY_RUMBLE__.getCombatState();
      const hurt = c.bases.some((b) => b.frac < 1) || c.groundDestroyed > 0;
      return c.bombsRemaining < prevLeft && hurt ? c : null;
    },
    leftBefore,
    { timeout: 300000, polling: 500 },
  )
  .then((h) => h.jsonValue())
  .catch(() => null);
await shot('09-bomb-impact');
await page.evaluate(() => window.__SKY_RUMBLE__.setQuality('high'));
const after = await combat();
console.log(
  'bomb',
  JSON.stringify({
    weapon: after.weapon,
    left: after.bombsRemaining,
    solved: Boolean(before.bombSolution),
    destroyed: after.groundDestroyed,
    bases: after.bases,
    score: after.blueScore,
    impactSeen: Boolean(impact),
  }),
);
console.log('player', JSON.stringify({ pos: (await state()).pos, damaged: (await state()).destroyed }));
await dumpErrors('bomb pass');

if (logs.length) console.log('console issues:\n' + logs.slice(0, 20).join('\n'));
await browser.close();
