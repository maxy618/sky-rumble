import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/aircraft-visual';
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

const errors = [];
const reports = [];
const aircraft = ['lagg3_11', 'i153', 'i16_type10'];

const makePage = async () => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('[console] ' + m.text());
  });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('requestfailed', (r) => {
    if (!r.url().includes('favicon')) errors.push('[requestfailed] ' + r.url() + ' :: ' + r.failure()?.errorText);
  });
  await page.addInitScript(() => {
    localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
      mouseSensitivity: 1,
      timeOfDay: 'day',
      customHour: 12,
      weather: 'clear',
      quality: 'low',
      showFps: true,
      touchMode: 'off',
    }));
  });
  await page.goto(url, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
  await page.waitForTimeout(1400);
  return page;
};

const shot = async (page, name, extra = {}) => {
  const file = path.join(outDir, name + '.png');
  await page.screenshot({ path: file, fullPage: false, timeout: 60000, animations: 'disabled' });
  const state = await page.evaluate(() => {
    const api = window.__SKY_RUMBLE__;
    return {
      selected: api.getSelectedAircraft?.(),
      flight: api.getState?.(),
      camera: api.getCameraDebug?.(),
    };
  });
  reports.push({ name, file, ...extra, state });
  console.log('shot', name, JSON.stringify({
    selected: state.selected,
    ias: state.flight?.iasKmh,
    gearDown: state.flight?.gearDown,
    flapsStage: state.flight?.flapsStage,
    aileron: state.flight?.aileronDeflect,
    elevator: state.flight?.elevatorDeflect,
    rudder: state.flight?.rudderDeflect,
    cameraYaw: state.camera?.freeWorldYaw,
    detached: state.flight?.wingLDetached,
  }));
};

for (const id of aircraft) {
  const page = await makePage();
  const api = () => page.evaluate(() => window.__SKY_RUMBLE__);

  const selected = await page.evaluate((aircraftId) => window.__SKY_RUMBLE__.selectAircraft(aircraftId), id);
  if (!selected) throw new Error('Could not select aircraft in hangar: ' + id);
  await page.waitForTimeout(1400);

  // The title camera orbits the aircraft. A complete four-quarter sample
  // checks nose, both sides, tail, landing gear and overall silhouette.
  for (let quarter = 0; quarter < 4; quarter++) {
    await page.waitForTimeout(7200);
    await shot(page, id + '-hangar-orbit-' + String(quarter + 1).padStart(2, '0'), { view: 'hangar-orbit', quarter });
  }

  await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const a = window.__SKY_RUMBLE__;
    a.teleportTo(0, 760, 5700, 0, 55);
    a.setThrottle(0.82);
    a.setCameraMode('chase');
  });
  await page.waitForTimeout(1800);
  await page.mouse.move(500, 288);
  await page.keyboard.down('KeyC');
  await page.waitForTimeout(180);
  const yawStart = await page.evaluate(() => window.__SKY_RUMBLE__.getCameraDebug().freeWorldYaw);

  // At the test sensitivity of 1.0, fifteen clamped 120 px deltas at 0.0036 rad/px make a measured complete 360° yaw sweep.
  // Capture every second delta (45° spacing) to limit expensive software-WebGL
  // screenshots while retaining front, side, rear and oblique views.
  let sweepDelta = 0;
  let previousYaw = yawStart;
  let accumulatedYaw = 0;
  for (let angle = 0; angle < 8; angle++) {
    const deltasThisShot = angle === 7 ? 1 : 2;
    for (let d = 0; d < deltasThisShot; d++) {
      sweepDelta++;
      const clientX = 500 + sweepDelta * 120;
      await page.evaluate((x) => {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 288, bubbles: true }));
      }, clientX);
    }
    await page.waitForTimeout(180);
    const currentYaw = await page.evaluate(() => window.__SKY_RUMBLE__.getCameraDebug().freeWorldYaw);
    const step = Math.atan2(Math.sin(currentYaw - previousYaw), Math.cos(currentYaw - previousYaw));
    accumulatedYaw += step;
    previousYaw = currentYaw;
    await shot(page, id + '-chase-360-' + String(angle + 1).padStart(2, '0'), {
      view: 'chase-free-look',
      angleDeg: Math.round(sweepDelta * 360 / 15),
      measuredYawDeg: Math.round(accumulatedYaw * 180 / Math.PI),
    });
  }
  await page.keyboard.up('KeyC');
  const yawEnd = await page.evaluate(() => window.__SKY_RUMBLE__.getCameraDebug().freeWorldYaw);
  console.log('360-sweep', id, JSON.stringify({ yawStart, yawEnd, accumulatedYaw }));
  if (Math.abs(accumulatedYaw) < 5.7 || Math.abs(accumulatedYaw) > 7.0) {
    throw new Error('Free-look did not complete a 360-degree visual sweep for ' + id + ': ' + accumulatedYaw);
  }

  // Control animation poses: gear transition and both flap stages.
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(1900);
  await shot(page, id + '-gear-down', { view: 'gear-animation' });
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(1200);
  await shot(page, id + '-flaps-combat', { view: 'flaps-combat' });
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(1200);
  await shot(page, id + '-flaps-landing', { view: 'flaps-landing' });

  // Exercise moving ailerons/elevators/rudder. Record the actual simulated
  // deflection values so a still image is not mistaken for an animation test.
  await page.evaluate(() => window.__SKY_RUMBLE__.setAimDir(0.58, 0.24, -0.78));
  await page.waitForTimeout(1800);
  await shot(page, id + '-control-surfaces-deflected', { view: 'control-surfaces' });

  // First-person interior with the aircraft's own cockpit layout.
  await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('cockpit'));
  await page.waitForTimeout(900);
  await shot(page, id + '-cockpit', { view: 'cockpit' });

  // Zoom is a separate camera state and should not introduce clipping.
  await page.evaluate(() => window.__SKY_RUMBLE__.setCameraMode('chase'));
  await page.mouse.move(512, 288);
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(650);
  await shot(page, id + '-chase-zoom', { view: 'zoom' });
  await page.mouse.up({ button: 'right' });

  // Structural visibility check: confirm the detached wing disappears
  // cleanly rather than leaving its control surfaces floating.
  await page.evaluate(() => window.__SKY_RUMBLE__.ripPlayerWing('wing_l'));
  await page.waitForTimeout(1000);
  await shot(page, id + '-wing-detached', { view: 'detached-wing' });

  await page.close();
}

fs.writeFileSync(path.join(outDir, 'aircraft-visual-report.json'), JSON.stringify({ reports, errors }, null, 2));
console.log('aircraft report', JSON.stringify({ shots: reports.length, errors: errors.length }));
if (errors.length) {
  console.error(errors.slice(0, 30).join('\n'));
  process.exitCode = 1;
}
await browser.close();
