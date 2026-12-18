import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'screenshots/atmosphere-visual';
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
const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
await page.addInitScript(() => {
  localStorage.setItem('sky_rumble_settings_v4', JSON.stringify({
    mouseSensitivity: 1,
    timeOfDay: 'day',
    customHour: 12.8,
    weather: 'clear',
    quality: 'high',
    showFps: false,
    touchMode: 'off',
  }));
});
await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => Boolean(window.__SKY_RUMBLE__), null, { timeout: 240000 });

const views = [
  { name: 'clear-day-12km', hour: 12.8, weather: 'clear', position: [0, 2450, 5700], target: [0, 1450, -6300], maxFog: 0.00009, minExposure: 1.0 },
  { name: 'clear-day-18km', hour: 12.8, weather: 'clear', position: [0, 3400, 8000], target: [0, 1300, -10000], maxFog: 0.00009, minExposure: 1.0 },
  { name: 'clear-night-12km', hour: 23.0, weather: 'clear', position: [0, 2450, 5700], target: [0, 1450, -6300], maxFog: 0.00013, minExposure: 0.75 },
  { name: 'clear-night-18km', hour: 23.0, weather: 'clear', position: [0, 3400, 8000], target: [0, 1300, -10000], maxFog: 0.00023, minExposure: 0.75 },
  { name: 'storm-day', hour: 14.0, weather: 'storm', position: [0, 2450, 5700], target: [0, 1450, -6300], maxFog: 0.002, minExposure: 0.3 },
  { name: 'clear-dawn', hour: 5.85, weather: 'clear', position: [0, 2450, 5700], target: [0, 1450, -6300], maxFog: 0.00018, minExposure: 0.7 },
];

await page.evaluate(() => {
  const a = window.__SKY_RUMBLE__;
  a.setQuality('high');
  a.startFlight();
  a.teleportTo(0, 1500, 5700, 0, 0);
  a.setCameraMode('chase');
  for (const selector of ['#menu-root', '#hud-root', '#mobile-root', '#cloud-mist']) {
    const element = document.querySelector(selector);
    if (element) element.style.display = 'none';
  }
});

const report = [];
for (const view of views) {
  await page.evaluate(({ hour, weather, position, target }) => {
    const a = window.__SKY_RUMBLE__;
    a.setWeather(weather);
    a.setHour(hour);
    a.setVisualQaCamera(position, target, [0, 1, 0]);
  }, view);
  await page.waitForTimeout(view.weather === 'storm' ? 5200 : 2800);

  const telemetry = await page.evaluate(() => {
    const a = window.__SKY_RUMBLE__;
    return { sky: a.getSkyDebug(), flight: a.getState(), camera: a.getCameraDebug() };
  });
  const imagePath = path.join(outDir, view.name + '.png');
  await page.screenshot({ path: imagePath, timeout: 60000, animations: 'disabled' });
  report.push({ name: view.name, file: imagePath, telemetry });
  console.log('ATMOSPHERE SHOT', view.name, JSON.stringify({
    hour: telemetry.sky.hour,
    night: telemetry.sky.night,
    fogDensity: telemetry.sky.fogDensity,
    fogColor: telemetry.sky.fogColor,
    far: telemetry.sky.cameraFar,
    exposure: telemetry.sky.exposure,
    immersion: telemetry.sky.cloudImmersion,
  }));

  if (telemetry.sky.fogDensity > view.maxFog) {
    throw new Error('Unexpected fog density in ' + view.name + ': ' + telemetry.sky.fogDensity);
  }
  if (telemetry.sky.exposure < view.minExposure) {
    throw new Error('Exposure is too low in ' + view.name + ': ' + telemetry.sky.exposure);
  }
  if (telemetry.sky.cameraFar < 28000) {
    throw new Error('High quality camera far plane is too short: ' + telemetry.sky.cameraFar);
  }
}

fs.writeFileSync(path.join(outDir, 'atmosphere-report.json'), JSON.stringify({ report, errors }, null, 2));
if (errors.length) throw new Error(errors.join('\\n'));
await browser.close();
