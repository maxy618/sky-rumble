// QA screenshot harness for Sky Rumble (uses the project's playwright-core + cached chromium).
// Usage: node tools/qa/capture.mjs <outDir> [shotsJson]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/qa';
const url = process.env.QA_URL || 'http://localhost:5173/';
fs.mkdirSync(outDir, { recursive: true });

const shots = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8').replace(/^\uFEFF/, '')) : [
  { name: 'overview', cam: [0, 14000, 0], noFog: true },
];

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
const page = await browser.newPage({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

console.log('open', url);
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 180000 });
// Lower post-processing and shadow cost for the large static survey scene.
// Geometry and world placement remain unchanged; this keeps software WebGL
// screenshot capture responsive on hosted CI runners.
await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  api.setQuality?.('low');
  for (const sel of ['#menu-root', '#hud-root', '#mobile-root']) {
    const el = document.querySelector(sel);
    if (el) el.style.display = 'none';
  }
});
// Allow terrain, instancing and shader variants to finish their first frame
// before capturing the large overview.
await page.waitForTimeout(2200);

for (const s of shots) {
  await page.evaluate((s) => {
    const api = window.__SKY_RUMBLE__;
    if (s.hour !== undefined) api.setHour(s.hour);
    if (s.weather) api.setWeather(s.weather);
    if (s.quality) api.setQuality(s.quality);
    if (s.cam) api.setOverviewCamera(s.cam[0], s.cam[1], s.cam[2], Boolean(s.noFog));
    if (s.teleport) api.teleportTo(s.teleport[0], s.teleport[1], s.teleport[2], s.teleport[3] || 0, s.teleport[4] ?? 0);
    if (s.eval) { try { new Function('api', s.eval)(api); } catch (e) { console.error('eval failed', e); } }
  }, s);
  await page.waitForTimeout(s.wait ?? 900);
  const file = path.join(outDir, `${s.name}.png`);
  await page.screenshot({ path: file, timeout: 60000, animations: 'disabled' });
  console.log('shot', file);
}

const state = await page.evaluate(() => {
  const api = window.__SKY_RUMBLE__;
  return api.getState ? api.getState() : null;
});
console.log('state', JSON.stringify({ drawCalls: state?.drawCalls, triangles: state?.triangles, fps: state?.fps, hour: state?.hour }));
if (logs.length) console.log('console issues:\n' + logs.slice(0, 30).join('\n'));
await browser.close();
