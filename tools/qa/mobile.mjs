// Mobile (phone landscape) visual QA: title, in-flight HUD, touch controls, damage doll.
// Usage: QA_URL=http://localhost:4173/ QA_CHROME="...chrome.exe" node tools/qa/mobile.mjs [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/mobile';
const url = process.env.QA_URL || 'http://localhost:4173/';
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
const context = await browser.newContext({
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
});
const page = await context.newPage();
await page.addInitScript(() => {
  localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
    timeOfDay: 'day', customHour: 12, weather: 'clear', quality: 'low',
    showFps: false, touchMode: 'on',
  }));
});
await page.addInitScript(() => {
  // Force touch mode even if Chromium headless hides ontouchstart.
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
});
const logs = [];
page.on('console', (m) => {
  if (m.type() === 'error') logs.push(`[error] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

const shot = async (name) => {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file, timeout: 60000, animations: 'disabled' });
  console.log('shot', file);
};

const combatField = (key) =>
  page.evaluate((k) => window.__SKY_RUMBLE__.getCombatState()[k], key);

const rects = async () =>
  page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        bg: cs.backgroundColor,
        display: cs.display,
      };
    };
    return {
      mobileActive: document.body.classList.contains('mobile-active'),
      viewport: { w: window.innerWidth, h: window.innerHeight },
      throttle: pick('.touch-throttle'),
      wep: pick('.touch-wep-btn'),
      brake: pick('#m-brake'),
      roll: pick('.touch-roll-cluster'),
      rollL: pick('#m-roll-l'),
      rollR: pick('#m-roll-r'),
      util: pick('.touch-util-cluster'),
      fire: pick('.toy-fire-btn'),
      doll: pick('.damage-doll'),
      dollSvg: pick('.damage-doll svg'),
      telemetry: pick('.wt-telemetry'),
      weaponPanel: pick('.weapon-panel'),
      teamBar: pick('.team-score-bar'),
      toast: pick('.hud-toast'),
      centerStack: pick('.wt-top-center-stack'),
      hudTopRight: pick('.hud-top-right'),
      radar: pick('.mini-radar'),
    };
  });

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await page.waitForTimeout(1200);
await shot('01-mobile-title');

await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await page.waitForTimeout(1400);
await shot('02-mobile-flight-chase');
console.log('rects-chase', JSON.stringify(await rects(), null, 1));

// Wheel brakes are integrated into the throttle rail: dragging below 0%
// must brake only while the aircraft is on the runway; no brake button exists.
const brakeControlState = await page.evaluate(async () => {
  const api = window.__SKY_RUMBLE__;
  const rail = document.querySelector('#touch-throttle');
  if (!rail) throw new Error('Throttle rail is missing');
  if (document.querySelector('#m-brake')) throw new Error('Unexpected separate wheel-brake button remains');
  const r = rail.getBoundingClientRect();
  const common = { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', buttons: 1 };
  rail.dispatchEvent(new PointerEvent('pointerdown', { ...common, clientY: r.bottom - 2 }));
  rail.dispatchEvent(new PointerEvent('pointermove', { ...common, clientY: r.bottom + 18 }));
  await new Promise((resolve) => setTimeout(resolve, 220));
  const held = api.getState().brake;
  rail.dispatchEvent(new PointerEvent('pointerup', { ...common, clientY: r.bottom + 18, buttons: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 180));
  return { onGround: api.getState().onGround, held, released: api.getState().brake };
});
console.log('mobile-throttle-below-zero-brake', JSON.stringify(brakeControlState));
if (brakeControlState.onGround && brakeControlState.held < 0.9) {
  throw new Error('Dragging throttle below zero did not engage wheel brakes on the ground');
}
if (brakeControlState.released > 0.1) {
  throw new Error('Wheel brakes did not release when throttle returned above zero');
}

await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
await page.waitForTimeout(700);
await shot('03-mobile-flight-cockpit');

// Enemy critical-hit confirmation: white, centred, on the hit cross.
await page.evaluate(() => window.__SKY_RUMBLE__.hitConfirmForTest('CRITICAL HIT', 'critical'));
await page.waitForTimeout(250);
await shot('03b-mobile-hit-confirm');

// Tap the GUNS | BOMBS strip: must switch to bombs on touch.
const wpRect = await page.locator('#weapon-panel').boundingBox();
await page.touchscreen.tap(wpRect.x + wpRect.width / 2, wpRect.y + wpRect.height / 2);
await page.waitForTimeout(300);
console.log('weapon-after-tap', JSON.stringify(await combatField('weapon')));

// Damage the player's wing so the paper doll shows damaged/detached state.
await page.evaluate(() => window.__SKY_RUMBLE__.ripPlayerWing('wing_l'));
await page.waitForTimeout(600);
await shot('04-mobile-damaged');
console.log('rects-damaged', JSON.stringify(await rects(), null, 1));

// Small 20:9 phone too (720x360 logical).
await page.setViewportSize({ width: 720, height: 360 });
await page.waitForTimeout(500);
await shot('05-mobile-small-720');
console.log('rects-small', JSON.stringify(await rects(), null, 1));

if (logs.length) console.log('console issues:\n' + logs.slice(0, 20).join('\n'));
await browser.close();
