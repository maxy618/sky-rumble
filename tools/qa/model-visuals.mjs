import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/model-visuals';
const videoDir = path.join(outDir, 'videos');
const url = process.env.QA_URL || 'http://127.0.0.1:4173/';
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(videoDir, { recursive: true });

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
const ground = ['bt7', 't28', 't35', 'gaz_aaa_4m'];
const width = 1024;
const height = 576;

const createPage = async (recordVideo = true) => {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    ...(recordVideo ? { recordVideo: { dir: videoDir, size: { width, height } } } : {}),
  });
  const page = await context.newPage();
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
      showFps: false,
      touchMode: 'off',
    }));
  });
  await page.goto(url, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });
  await page.waitForTimeout(900);
  return { context, page };
};

const hideUi = async (page) => page.evaluate(() => {
  for (const selector of ['#menu-root', '#hud-root', '#mobile-root', '#cloud-mist']) {
    const element = document.querySelector(selector);
    if (element) element.style.display = 'none';
  }
  document.body.classList.remove('mobile-active');
});

const getGeometry = async (page) => page.evaluate(() => window.__SKY_RUMBLE__.getVisualQaGeometry());

const rotateOffset = (x, z, yaw) => ({
  x: x * Math.cos(yaw) + z * Math.sin(yaw),
  z: -x * Math.sin(yaw) + z * Math.cos(yaw),
});

const setCamera = async (page, geometry, angleDeg, radius, elevation, up = [0, 1, 0]) => {
  const angle = angleDeg * Math.PI / 180;
  const offset = rotateOffset(Math.sin(angle) * radius, -Math.cos(angle) * radius, geometry.yaw || 0);
  const position = [
    geometry.center.x + offset.x,
    geometry.center.y + elevation,
    geometry.center.z + offset.z,
  ];
  const target = [geometry.center.x, geometry.center.y, geometry.center.z];
  await page.evaluate(({ position, target, up }) => {
    window.__SKY_RUMBLE__.setVisualQaCamera(position, target, up);
  }, { position, target, up });
};

const screenshot = async (page, modelId, name, details = {}) => {
  const file = path.join(outDir, modelId + '-' + name + '.png');
  await page.screenshot({ path: file, timeout: 60000, animations: 'disabled' });
  const state = await page.evaluate(() => {
    const api = window.__SKY_RUMBLE__;
    return { selected: api.getSelectedAircraft?.(), flight: api.getState?.(), ground: api.getGroundPreview?.() };
  });
  reports.push({ modelId, name, file, details, state });
  console.log('SHOT', modelId, name, JSON.stringify({
    ias: state.flight?.iasKmh,
    gearDown: state.flight?.gearDown,
    flaps: state.flight?.flapsStage,
    aileron: state.flight?.aileronDeflect,
    elevator: state.flight?.elevatorDeflect,
    yaw: details.yaw,
    meshes: details.meshes,
  }));
};

const captureVehicle = async (kind, id) => {
  const { context, page } = await createPage(true);
  try {
    if (kind === 'aircraft') {
      const ok = await page.evaluate((aircraftId) => window.__SKY_RUMBLE__.selectAircraft(aircraftId), id);
      if (!ok) throw new Error('Failed to select aircraft ' + id);
    } else {
      await page.evaluate(() => window.__SKY_RUMBLE__.setHangarTab('ground'));
      const ok = await page.evaluate((vehicleId) => window.__SKY_RUMBLE__.selectGroundVehicle(vehicleId), id);
      if (!ok) throw new Error('Failed to select ground vehicle ' + id);
    }
    await page.waitForTimeout(1200);
    await hideUi(page);
    const geometry = await getGeometry(page);
    if (!geometry.visible || geometry.meshes < 3 || !Number.isFinite(geometry.size.x)) {
      throw new Error('Invalid model geometry for ' + id + ': ' + JSON.stringify(geometry));
    }
    if (kind === 'aircraft') {
      const expectedBlades = { lagg3_11: 3, i153: 2, i16_type10: 2 }[id];
      if (geometry.propellerBladeCount !== expectedBlades) {
        throw new Error(
          'Visible propeller count mismatch for ' + id +
          ': expected ' + expectedBlades + ', got ' + geometry.propellerBladeCount +
          ' (' + JSON.stringify(geometry.propellerBladeNames) + ')',
        );
      }
    }
    const extent = Math.max(geometry.size.x, geometry.size.z);
    const radius = Math.max(10, extent * 1.55 + 3);
    const elev = Math.max(1.3, geometry.size.y * 0.20);
    const views = [
      ['front', 0, radius, elev],
      ['front-quarter-right', 45, radius, elev],
      ['right-side', 90, radius, elev],
      ['rear-quarter-right', 135, radius, elev],
      ['rear', 180, radius, elev],
      ['rear-quarter-left', 225, radius, elev],
      ['left-side', 270, radius, elev],
      ['front-quarter-left', 315, radius, elev],
      ['close-side', 90, Math.max(7, extent * 1.05), Math.max(0.7, geometry.size.y * 0.12)],
      ['far-side', 90, radius * 2.4, elev * 1.8],
    ];
    for (const [name, angle, distance, heightOffset] of views) {
      await setCamera(page, geometry, angle, distance, heightOffset);
      await page.waitForTimeout(180);
      await screenshot(page, id, name, { angle, distance: Number(distance.toFixed(2)), meshes: geometry.meshes });
    }
    // A clean top view catches wing/turret layout, asymmetry and intersections.
    await page.evaluate(({ position, target }) => {
      window.__SKY_RUMBLE__.setVisualQaCamera(position, target, [0, 0, -1]);
    }, {
      position: [geometry.center.x, geometry.center.y + radius * 1.35, geometry.center.z],
      target: [geometry.center.x, geometry.center.y, geometry.center.z],
    });
    await page.waitForTimeout(180);
    await screenshot(page, id, 'top', { meshes: geometry.meshes });

    // Smooth six-second 360-degree video orbit; no menu or HUD blocks the model.
    const video = page.video();
    const frames = 100;
    for (let frame = 0; frame < frames; frame++) {
      await setCamera(page, geometry, frame * 360 / frames, radius, elev);
      await page.waitForTimeout(60);
    }

    if (kind === 'aircraft') {
      // Enter airborne mode and photograph the actual retractable gear, flaps,
      // control-surface deflection and cockpit view on the same aircraft.
      await page.evaluate(() => window.__SKY_RUMBLE__.setVisualQaCamera(null));
      await page.evaluate(() => window.__SKY_RUMBLE__.startFlight());
      await page.waitForTimeout(600);
      await page.evaluate(() => {
        const api = window.__SKY_RUMBLE__;
        api.teleportTo(0, 760, 5700, 0, 55);
        api.setCameraMode('chase');
      });
      await page.waitForTimeout(900);
      const flightGeometry = await getGeometry(page);
      await setCamera(page, flightGeometry, 90, Math.max(16, Math.max(flightGeometry.size.x, flightGeometry.size.z) * 1.7), 2.0);
      await page.waitForTimeout(200);
      await screenshot(page, id, 'flight-gear-retracted', { onGround: (await page.evaluate(() => window.__SKY_RUMBLE__.getState().onGround)) });

      await page.keyboard.press('KeyG');
      await page.waitForTimeout(1900);
      await screenshot(page, id, 'flight-gear-extended');
      await page.keyboard.press('KeyF');
      await page.waitForTimeout(1200);
      await screenshot(page, id, 'flight-flaps-combat');
      await page.keyboard.press('KeyF');
      await page.waitForTimeout(1200);
      await screenshot(page, id, 'flight-flaps-landing');
      await page.evaluate(() => window.__SKY_RUMBLE__.setVisualQaCamera(null));
      await page.evaluate(() => window.__SKY_RUMBLE__.setAimDir(0.62, 0.10, -0.78));
      await page.waitForTimeout(500);
      const reticleAlignment = await page.evaluate(() => {
        const hudRoot = document.querySelector('#hud-root');
        if (hudRoot) hudRoot.style.display = '';
        const hud = document.querySelector('.hud-layer');
        hud?.classList.remove('hidden');
        if (hud) hud.style.display = '';
        const nose = document.querySelector('#reticle-nose');
        const cursor = document.querySelector('#reticle-cursor');
        nose?.classList.remove('hidden');
        const noseRect = nose?.getBoundingClientRect();
        const cursorRect = cursor?.getBoundingClientRect();
        const centerX = window.innerWidth * 0.5;
        const centerY = window.innerHeight * 0.5;
        const noseErrorPx = noseRect
          ? Math.hypot(noseRect.left + noseRect.width * 0.5 - centerX, noseRect.top + noseRect.height * 0.5 - centerY)
          : Infinity;
        const cursorOffsetPx = cursorRect
          ? Math.hypot(cursorRect.left + cursorRect.width * 0.5 - centerX, cursorRect.top + cursorRect.height * 0.5 - centerY)
          : 0;
        return { noseErrorPx, cursorOffsetPx, aim: window.__SKY_RUMBLE__.getAimDebug() };
      });
      console.log('RETICLE ALIGNMENT', id, JSON.stringify(reticleAlignment));
      if (reticleAlignment.noseErrorPx > 28) {
        throw new Error('Aircraft nose reticle is off screen-centre for ' + id + ': ' + JSON.stringify(reticleAlignment));
      }
      await screenshot(page, id, 'flight-control-surfaces-deflected');
      await screenshot(page, id, 'aim-direction-alignment', reticleAlignment);
      await page.evaluate(() => {
        window.__SKY_RUMBLE__.setVisualQaCamera(null);
        window.__SKY_RUMBLE__.setCameraMode('cockpit');
      });
      await page.waitForTimeout(700);
      await screenshot(page, id, 'cockpit');
    }
    if (video) {
      await context.close();
      const videoPath = path.join(videoDir, id + '-360-orbit.webm');
      await video.saveAs(videoPath);
      console.log('VIDEO', videoPath);
    } else {
      await context.close();
    }
    reports.push({ modelId: id, geometry, kind });
  } catch (error) {
    errors.push('[model ' + id + '] ' + (error?.stack || String(error)));
    await context.close().catch(() => {});
  }
};

for (const id of aircraft) await captureVehicle('aircraft', id);
for (const id of ground) await captureVehicle('ground', id);

fs.writeFileSync(path.join(outDir, 'model-visual-report.json'), JSON.stringify({ reports, errors }, null, 2));
console.log('MODEL VISUAL REPORT', JSON.stringify({
  aircraft: aircraft.length,
  ground: ground.length,
  images: reports.filter((r) => r.file).length,
  videos: fs.readdirSync(videoDir).filter((f) => f.endsWith('.webm')).length,
  errors: errors.length,
}));
if (errors.length) {
  console.error(errors.slice(0, 30).join('\n'));
  process.exitCode = 1;
}
await browser.close();
