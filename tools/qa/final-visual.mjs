import { chromium } from 'playwright-core';
import fs from 'node:fs';

const out = 'screenshots/final';
fs.mkdirSync(out, { recursive: true });
const url = process.env.QA_URL || 'http://localhost:4173/';
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.QA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-sandbox', '--no-sandbox'],
});
const errors = [];
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.addInitScript(() => {
  localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
    mouseSensitivity: 1, timeOfDay: 'day', customHour: 12, weather: 'clear',
    quality: 'low', showFps: false, touchMode: 'off',
  }));
});
await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await page.waitForTimeout(2500);

const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.png`, timeout: 120000, animations: 'disabled' });
  console.log('SHOT', name);
};

// 1. Hangar/title: AI must stay parked, aircraft idles on the apron.
const aiTitle = await page.evaluate(() => window.__SKY_RUMBLE__.getAiDebug());
console.log('TITLE_AI', JSON.stringify({
  count: aiTitle.length,
  phases: aiTitle.reduce((a, s) => { a[s.phase] = (a[s.phase] || 0) + 1; return a; }, {}),
  maxIas: Math.max(...aiTitle.map((s) => s.iasKmh)),
}));
await shot('01-title-hangar');
await page.click('#btn-roster');
await page.waitForTimeout(400);
console.log('ROSTER_COLLAPSED', await page.evaluate(() => document.querySelector('#hangar').classList.contains('is-collapsed')));
await shot('02-title-roster-collapsed');
await page.click('#btn-roster');
await page.click('.hangar-tab[data-tab="ground"]');
await page.waitForTimeout(450);
await shot('03-title-ground-roster');

// 2. Camera zoom follows exhibit size.
for (const id of ['i16_type10', 'i153', 'lagg3_11']) {
  await page.evaluate((x) => window.__SKY_RUMBLE__.selectAircraft(x), id);
  await page.waitForTimeout(800);
  const g = await page.evaluate(() => window.__SKY_RUMBLE__.getVisualQaGeometry());
  console.log('SIZE', id, JSON.stringify(g.size));
}
await page.evaluate(() => window.__SKY_RUMBLE__.setHangarTab('ground'));
await page.evaluate(() => window.__SKY_RUMBLE__.selectGroundVehicle('t35'));
await page.waitForTimeout(800);
console.log('SIZE_T35', JSON.stringify((await page.evaluate(() => window.__SKY_RUMBLE__.getVisualQaGeometry())).size));
await shot('04-title-ground-t35');

// 3. Deterministic model orbit while still in hangar mode.
await page.evaluate(() => {
  for (const s of ['#menu-root', '#hud-root', '#mobile-root', '#cloud-mist']) {
    const e = document.querySelector(s);
    if (e) e.style.display = 'none';
  }
});
const angles = [0, 90, 180, 270, 45];
for (const id of ['i153', 'lagg3_11', 'i16_type10']) {
  await page.evaluate(() => window.__SKY_RUMBLE__.setHangarTab('aircraft'));
  await page.evaluate((x) => window.__SKY_RUMBLE__.selectAircraft(x), id);
  await page.waitForTimeout(400);
  const g = await page.evaluate(() => window.__SKY_RUMBLE__.getVisualQaGeometry());
  for (const a of angles) {
    const rad = a * Math.PI / 180;
    const r = Math.max(g.size.x, g.size.z) * 1.35 + 3;
    const pos = [g.center.x + Math.sin(rad) * r, g.center.y + r * 0.22, g.center.z - Math.cos(rad) * r];
    await page.evaluate(({ pos, center }) => window.__SKY_RUMBLE__.setVisualQaCamera(pos, [center.x, center.y, center.z]), { pos, center: g.center });
    await page.waitForTimeout(260);
    await shot(`model-${id}-${a}`);
  }
}
await page.evaluate(() => window.__SKY_RUMBLE__.setVisualQaCamera(null));

// 4. Flight HUD: left WT weapon list, X cycling, cockpit placard/reticle.
await page.evaluate(() => {
  for (const s of ['#menu-root', '#hud-root', '#mobile-root', '#cloud-mist']) {
    const e = document.querySelector(s);
    if (e) e.style.display = '';
  }
});
await page.evaluate(() => window.__SKY_RUMBLE__.selectAircraft('lagg3_11'));
await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await page.waitForFunction(() => document.querySelector('#weapon-slot-guns')?.classList.contains('is-active'), null, { timeout: 30000 });
await page.waitForTimeout(500);
console.log('WEAPON_BEFORE', JSON.stringify(await page.evaluate(() => {
  const p = document.querySelector('#weapon-panel').getBoundingClientRect();
  return { rect: [Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height)], text: document.querySelector('#weapon-panel').textContent.replace(/\s+/g, ' ').trim() };
})));
await shot('05-flight-weapon-guns');
await page.keyboard.press('KeyX');
await page.waitForFunction(() => document.querySelector('#weapon-slot-bombs')?.classList.contains('is-active'), null, { timeout: 30000 });
console.log('WEAPON_AFTER_X', JSON.stringify(await page.evaluate(() => ({
  arrow: getComputedStyle(document.querySelector('#weapon-slot-bombs .wt-weapon-arrow')).opacity,
  text: document.querySelector('#weapon-panel').textContent.replace(/\s+/g, ' ').trim(),
}))));
await shot('06-flight-weapon-bombs');
await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
await page.waitForTimeout(600);
await shot('07-cockpit-lagg3');

console.log('ERRORS', errors.length, errors.slice(0, 8).join(' | '));
await browser.close();
