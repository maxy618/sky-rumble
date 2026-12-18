// Live-site bug repro harness (v0.7.1 audit):
//  - reticle / nose cross screen positions (must be near centre in chase view)
//  - throttle slider geometry + brake below zero
//  - LaGG-3 tail vs runway height
//  - runway centreline z-offset
//  - mobile aim circle clamp (drag far outside, must stay inside radius)
// Usage: QA_URL=http://localhost:4173/ QA_CHROME="...chrome.exe" node tools/qa/livebugs.mjs [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/livebugs';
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

const logs = [];
const shot = async (page, name) => {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file, timeout: 120000, animations: 'disabled', caret: 'hide' });
  console.log('shot', file);
};

const reticleInfo = (page) =>
  page.evaluate(() => {
    const r = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return {
        x: Math.round(b.x + b.width / 2),
        y: Math.round(b.y + b.height / 2),
        hidden: el.classList.contains('hidden'),
        display: getComputedStyle(el).display,
      };
    };
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      cursor: r('#reticle-cursor'),
      nose: r('#reticle-nose'),
      hit: r('#reticle-hit'),
      state: window.__SKY_RUMBLE__.getAimDebug(),
    };
  });

// ---------- desktop ----------
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('console', (m) => {
  if (m.type() === 'error') logs.push(`[error] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await page.waitForTimeout(1000);

await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await page.waitForTimeout(1800);
await shot(page, '01-desktop-chase');
console.log('reticle-chase', JSON.stringify(await reticleInfo(page), null, 1));

await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
await page.waitForTimeout(900);
await shot(page, '02-desktop-cockpit');
console.log('reticle-cockpit', JSON.stringify(await reticleInfo(page), null, 1));

// Mouse aim toward the top-left corner: the aim ring must land there (it is
// the aim point), while the nose cross stays where the plane points.
await page.mouse.move(300, 200);
await page.waitForTimeout(900);
await shot(page, '03-desktop-aim-topleft');
console.log('reticle-aim-topleft', JSON.stringify(await reticleInfo(page), null, 1));

// LaGG-3 on the runway: tail height vs runway surface.
await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  api.selectAircraft('lagg3_11');
  api.startFlight();
});
await page.waitForTimeout(1500);
console.log('lagg-ground', JSON.stringify(await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  return { state: api.getState(), ground: api.getGroundHeight ? api.getGroundHeight(api.getState().pos.x, api.getState().pos.z) : null };
}), null, 1));
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('chase'));
await page.waitForTimeout(600);
await shot(page, '04-lagg-runway-chase');

// ---------- mobile ----------
const ctx = await browser.newContext({
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 1,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
});
const m = await ctx.newPage();
await m.addInitScript(() => {
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
});
m.on('console', (e) => {
  if (e.type() === 'error') logs.push(`[m-error] ${e.text()}`);
});
m.on('pageerror', (e) => logs.push(`[m-pageerror] ${e.message}`));
await m.goto(url, { waitUntil: 'load', timeout: 180000 });
await m.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await m.waitForTimeout(1200);
await m.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await m.waitForTimeout(1500);
await shot(m, '05-mobile-flight');

const joyInfo = () =>
  m.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      base: pick('.touch-stick-base') || pick('.touch-joy-base') || pick('.touch-aim-base'),
      knob: pick('.touch-stick-knob') || pick('.touch-joy-knob') || pick('.touch-aim-knob'),
      html: [...document.querySelectorAll('[class*="touch"]')].map((e) => e.className).slice(0, 20),
    };
  });
console.log('joy-before', JSON.stringify(await joyInfo(), null, 1));

// Drag the stick far past the screen edge, hold, and inspect the knob.
const base = await joyInfo();
if (base.base) {
  const cx = base.base.x + base.base.w / 2;
  const cy = base.base.y + base.base.h / 2;
  await m.touchscreen.tap(cx, cy);
  await m.mouse.move(cx, cy);
  await m.mouse.down();
  await m.mouse.move(5, 380, { steps: 8 });
  await m.waitForTimeout(500);
  await shot(m, '06-mobile-joy-dragged-out');
  console.log('joy-dragged', JSON.stringify(await joyInfo(), null, 1));
  await m.mouse.up();
  await m.waitForTimeout(400);
}

console.log(logs.length ? 'console issues:\n' + logs.slice(0, 20).join('\n') : 'console clean');
await browser.close();
