import { chromium } from 'playwright-core';
import fs from 'node:fs';
fs.mkdirSync('screenshots/final', { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-sandbox', '--no-sandbox'],
});
const errors = [];
for (const vp of [{ width: 844, height: 390 }, { width: 720, height: 360 }]) {
  const c = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const p = await c.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://localhost:4173/', { waitUntil: 'load', timeout: 180000 });
  await p.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
  await p.waitForTimeout(900);
  await p.screenshot({ path: `screenshots/final/mobile-${vp.width}-title.png`, timeout: 120000, animations: 'disabled' });
  await p.evaluate(() => window.__SKY_RUMBLE__.startFlight());
  await p.waitForTimeout(900);
  const before = await p.evaluate(() => {
    const b = document.querySelector('#weapon-panel').getBoundingClientRect();
    return { rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], guns: document.querySelector('#weapon-slot-guns').classList.contains('is-active') };
  });
  const wp = await p.evaluate(() => {
    const b = document.querySelector('#weapon-panel').getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + 16 };
  });
  await p.touchscreen.tap(wp.x, wp.y);
  await p.waitForFunction(() => document.querySelector('#weapon-slot-bombs')?.classList.contains('is-active'), null, { timeout: 30000 });
  const after = await p.evaluate(() => document.querySelector('#weapon-slot-bombs').classList.contains('is-active'));
  await p.screenshot({ path: `screenshots/final/mobile-${vp.width}-weapon.png`, timeout: 120000, animations: 'disabled' });
  console.log('MOBILE', vp.width, JSON.stringify({ before, after, errors: errors.length }));
  await c.close();
}
console.log('ERRORS', errors.length, errors.slice(0, 5).join(' | '));
await browser.close();
