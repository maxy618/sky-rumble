// v0.7.0 ground roster QA: hangar GROUND tab, per-vehicle apron preview,
// reserved slots, mobile layout, and restoring the aircraft preview.
// Usage: node tools/qa/ground.mjs [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/ground';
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

const attachLogs = (page) => {
  const pageLogs = [];
  page.on('console', (m) => {
    if (m.type() === 'error') pageLogs.push(`[error] ${m.text()}`);
  });
  page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));
  return pageLogs;
};

const waitReady = async (page) => {
  await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
  await page.waitForTimeout(1200);
};

// ---- Desktop 1600×900 ------------------------------------------------------
const page = await browser.newPage({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });
const logs = attachLogs(page);
await page.addInitScript(() => {
  localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
    timeOfDay: 'day', customHour: 12, weather: 'clear', quality: 'low',
    showFps: false, touchMode: 'off',
  }));
});
const shot = async (target, name) => {
  const file = path.join(outDir, `${name}.png`);
  await target.screenshot({ path: file, timeout: 60000, animations: 'disabled' });
  console.log('shot', file);
};

await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await waitReady(page);
await shot(page, '00-aircraft-tab');
await page.click('#hangar-tabs [data-tab="ground"]');
await page.waitForTimeout(700);
await shot(page, '01-ground-roster');
console.log('state-ground-tab', JSON.stringify(await page.evaluate(() => window.__SKY_RUMBLE__.getHangarState())));
console.log(
  'reserved-slots',
  JSON.stringify(await page.locator('#reserved-slots .reserved-slot').evaluateAll((els) => els.map((e) => e.dataset.reserved))),
);

for (const [id, name] of [
  ['bt7', '02-ground-bt7'],
  ['t28', '03-ground-t28'],
  ['t35', '04-ground-t35'],
  ['gaz_aaa_4m', '05-ground-gaz-aaa'],
]) {
  await page.click(`#hangar-cards [data-ground="${id}"]`);
  await page.waitForTimeout(500);
  await shot(page, name + '-orbit-front');
  // Three clean samples ~120° apart cover front, side/rear obliques and rear.
  for (let quarter = 2; quarter <= 3; quarter++) {
    await page.waitForTimeout(9500);
    await shot(page, name + (quarter === 2 ? '-orbit-side' : '-orbit-rear'));
  }
  console.log(id, JSON.stringify(await page.evaluate(() => window.__SKY_RUMBLE__.getGroundPreview())));
}
console.log('subtitle', JSON.stringify(await page.locator('#plane-subtitle').textContent()));

// Back to the aircraft tab: apron preview must restore the aircraft.
await page.click('#hangar-tabs [data-tab="aircraft"]');
await page.waitForTimeout(600);
console.log('back-to-aircraft', JSON.stringify(await page.evaluate(() => window.__SKY_RUMBLE__.getGroundPreview())));
console.log('errors after desktop', logs.length);
for (const l of logs.slice(0, 10)) console.log(l);

// ---- Mobile 844×390 with touch --------------------------------------------
const mobile = await browser.newPage({
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
await mobile.addInitScript(() => {
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
});
await mobile.addInitScript(() => {
  localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
    timeOfDay: 'day', customHour: 12, weather: 'clear', quality: 'low',
    showFps: false, touchMode: 'on',
  }));
});
const mobileLogs = attachLogs(mobile);
await mobile.goto(url, { waitUntil: 'load', timeout: 180000 });
await waitReady(mobile);
await mobile.waitForTimeout(800);
console.log(
  'mobile-debug',
  JSON.stringify(
    await mobile.evaluate(() => ({
      hasApi: Boolean(window.__SKY_RUMBLE__),
      tabs: document.querySelectorAll('#hangar-tabs .hangar-tab').length,
      tabHtml: document.querySelector('#hangar-tabs')?.outerHTML?.slice(0, 120) ?? null,
      overlayClass: document.querySelector('.title-overlay')?.className ?? 'no-overlay',
      bodyClass: document.body.className,
      w: window.innerWidth,
      h: window.innerHeight,
    })),
  ),
);
try {
  await mobile.tap('#hangar-tabs [data-tab="ground"]');
} catch (e) {
  console.log('mobile tap failed:', String(e).split('\n')[0], 'logs', mobileLogs.length);
  for (const l of mobileLogs.slice(0, 10)) console.log(l);
  await shot(mobile, '06-mobile-debug');
  await browser.close();
  process.exit(1);
}
await mobile.waitForTimeout(700);
await shot(mobile, '06-mobile-ground-roster');
const overflow = await mobile.evaluate(() => {
  const fly = document.querySelector('#btn-fly')?.getBoundingClientRect();
  const cards = document.querySelector('#hangar-cards')?.getBoundingClientRect();
  const reserved = document.querySelector('#reserved-slots')?.getBoundingClientRect();
  return {
    vw: window.innerWidth,
    vh: window.innerHeight,
    flyBottom: fly ? Math.round(fly.bottom) : null,
    cards: cards ? { top: Math.round(cards.top), bottom: Math.round(cards.bottom), width: Math.round(cards.width) } : null,
    reserved: reserved ? { top: Math.round(reserved.top), bottom: Math.round(reserved.bottom) } : null,
    scrollH: document.documentElement.scrollHeight,
  };
});
console.log('mobile-overflow', JSON.stringify(overflow));
await mobile.tap('#hangar-cards [data-ground="t35"]');
await mobile.waitForTimeout(900);
await shot(mobile, '07-mobile-ground-t35');
console.log('mobile-errors', mobileLogs.length);
for (const l of mobileLogs.slice(0, 10)) console.log(l);

await browser.close();
