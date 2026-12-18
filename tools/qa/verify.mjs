// Runtime verification for R6 (AI runway takeoff from own airfields + 10 s ghost),
// R4.2 weapon toggle (X + click, GUNS <-> BOMBS) and mobile controls rect checks.
// Usage: QA_URL=http://localhost:4173/ QA_CHROME="...chrome.exe" node tools/qa/verify.mjs [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/verify';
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
const attachLogs = (page, tag) => {
  page.on('console', (m) => {
    if (m.type() === 'error') logs.push(`[${tag}-error] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[${tag}-pageerror] ${e.message}`));
};

const weaponInfo = (page) =>
  page.evaluate(() => {
    const p = document.querySelector('#weapon-panel');
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    return {
      text: p ? p.innerText.replace(/\s+/g, ' ').trim() : null,
      gunsActive: document.querySelector('#weapon-slot-guns')?.classList.contains('is-active') ?? null,
      bombsActive: document.querySelector('#weapon-slot-bombs')?.classList.contains('is-active') ?? null,
      rect: rect('#weapon-panel'),
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });

const windows = (page, sel) =>
  page.waitForFunction(
    (s) => Boolean(document.querySelector(s)?.classList.contains('is-active')),
    sel,
    { timeout: 30000 },
  ).then(() => true, () => false);

const aiSummary = (page) =>
  page.evaluate(() => {
    const list = window.__SKY_RUMBLE__.getAiDebug?.() ?? [];
    const byTeam = (t) => list.filter((s) => s.team === t);
    const sum = (arr) => ({
      n: arr.length,
      onGround: arr.filter((s) => s.onGround).length,
      queued: arr.filter((s) => s.phase === 'queued').length,
      roll: arr.filter((s) => s.phase === 'roll').length,
      flying: arr.filter((s) => s.phase === 'flying').length,
      destroyed: arr.filter((s) => s.destroyed).length,
      minGrace: arr.length ? Math.min(...arr.map((s) => s.graceSec)) : null,
      maxGrace: arr.length ? Math.max(...arr.map((s) => s.graceSec)) : null,
      zMin: arr.length ? Math.min(...arr.map((s) => s.z)) : null,
      zMax: arr.length ? Math.max(...arr.map((s) => s.z)) : null,
      xMin: arr.length ? Math.min(...arr.map((s) => s.x)) : null,
      xMax: arr.length ? Math.max(...arr.map((s) => s.x)) : null,
      sample: arr.slice(0, 2),
    });
    return { simT: Number((10 - Math.max(...list.map((s) => s.graceSec), 0)).toFixed(2)), blue: sum(byTeam('blue')), red: sum(byTeam('red')) };
  });

const waitAi = (page, mode, timeout = 180000) =>
  page.waitForFunction(
    (m) => {
      const list = window.__SKY_RUMBLE__.getAiDebug?.() ?? [];
      if (!list.length) return false;
      if (m === 'ready') return list.length === 19;
      const maxGrace = Math.max(...list.map((s) => s.graceSec));
      if (m === 't5') return maxGrace <= 5.1;
      if (m === 't10') return maxGrace <= 0.05;
      return false;
    },
    mode,
    { timeout },
  );

// ---------- desktop: blue takeoff timeline ----------
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
attachLogs(page, 'desktop');
await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await page.waitForTimeout(1000);

await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await waitAi(page, 'ready', 30000);
console.log('ai-t0', JSON.stringify(await aiSummary(page), null, 1));
await shot(page, '01-ai-takeoff-t0');

// Weapon panel: default guns -> X -> bombs -> mouse click -> guns.
console.log('weapon-default', JSON.stringify(await weaponInfo(page)));
await page.keyboard.press('KeyX');
const xOk = await windows(page, '#weapon-slot-bombs');
console.log('weapon-after-X', xOk, JSON.stringify(await weaponInfo(page)));
await shot(page, '02-weapon-bombs');
await page.evaluate(() => document.exitPointerLock?.());
await page.waitForTimeout(120);
const center = await page.evaluate(() => {
  const b = document.querySelector('#weapon-panel').getBoundingClientRect();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
});
await page.mouse.click(center.x, center.y);
const clickOk = await windows(page, '#weapon-slot-guns');
console.log('weapon-after-click', clickOk, JSON.stringify(await weaponInfo(page)));

// Wait until simulated takeoff time reaches ~5 s and ~10 s (grace ticks down on sim time).
await waitAi(page, 't5', 240000);
console.log('ai-t5', JSON.stringify(await aiSummary(page), null, 1));
await shot(page, '03-ai-takeoff-t5');
await waitAi(page, 't10', 300000);
await page.waitForTimeout(300);
console.log('ai-t10', JSON.stringify(await aiSummary(page), null, 1));
await shot(page, '04-ai-takeoff-t10');

// Red airfield view: teleport the player above the enemy approach and look north (+z).
await page.evaluate(() => window.__SKY_RUMBLE__.teleportTo(0, 150, -7750, Math.PI, 70));
await page.waitForTimeout(1200);
await shot(page, '05-red-airfield-airborne');

// ---------- desktop: red takeoff early view (t~0) ----------
const page2 = await browser.newPage({ viewport: { width: 1280, height: 720 } });
attachLogs(page2, 'desktop2');
await page2.goto(url, { waitUntil: 'load', timeout: 180000 });
await page2.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await page2.waitForTimeout(800);
await page2.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await page2.evaluate(() => window.__SKY_RUMBLE__.teleportTo(-35, 30, -7290, Math.PI + 0.35, 35));
await waitAi(page2, 'ready', 30000);
await page2.waitForTimeout(700);
console.log('red-early', JSON.stringify(await aiSummary(page2), null, 1));
await shot(page2, '06-red-takeoff-t0');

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
attachLogs(m, 'mobile');
await m.addInitScript(() => {
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
});
await m.goto(url, { waitUntil: 'load', timeout: 180000 });
await m.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
await m.waitForTimeout(1200);
await m.evaluate(() => window.__SKY_RUMBLE__.startFlight());
await m.waitForTimeout(1500);
await shot(m, '07-mobile-flight');
console.log('mobile-weapon', JSON.stringify(await weaponInfo(m)));

const mobileInfo = () =>
  m.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const r = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return {
        x: Math.round(b.x + b.width / 2),
        y: Math.round(b.y + b.height / 2),
        hidden: el.classList.contains('hidden'),
      };
    };
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      aimPad: rect('#touch-aim-pad'),
      throttle: rect('#touch-throttle'),
      brake: rect('#touch-brake'),
      weapon: rect('#weapon-panel'),
      cursor: r('#reticle-cursor'),
    };
  });
console.log('mobile-layout', JSON.stringify(await mobileInfo(), null, 1));

// Tap the weapon strip on touch (no X key): bombs -> tap again -> guns.
const mw = await weaponInfo(m);
const mx = mw.rect.x + mw.rect.w / 2;
const my = mw.rect.y + mw.rect.h / 2;
await m.touchscreen.tap(mx, my);
const tapOk = await windows(m, '#weapon-slot-bombs');
console.log('mobile-tap-weapon', tapOk, JSON.stringify(await weaponInfo(m)));
await shot(m, '08-mobile-weapon-bombs');
await m.touchscreen.tap(mx, my);
await windows(m, '#weapon-slot-guns');

// Drag aim far outside the top-left edge; cursor reticle must stay inside viewport.
await m.mouse.move(420, 170);
await m.mouse.down();
await m.mouse.move(2, 2, { steps: 8 });
await m.waitForTimeout(500);
await shot(m, '09-mobile-aim-out');
console.log('mobile-aim-out', JSON.stringify(await mobileInfo(), null, 1));
await m.mouse.up();
await m.waitForTimeout(400);

// 720x360 compact phone
await m.setViewportSize({ width: 720, height: 360 });
await m.waitForTimeout(500);
await shot(m, '10-mobile-720');
console.log('mobile-720', JSON.stringify(await mobileInfo(), null, 1));

console.log(logs.length ? 'console issues:\n' + logs.slice(0, 20).join('\n') : 'console clean');
await browser.close();
process.exit(logs.length ? 1 : 0);

