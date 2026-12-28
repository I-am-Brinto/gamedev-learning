import puppeteer from 'puppeteer-core';
import path from 'node:path';

const ARTIFACT_DIR = '/Users/itz_brinto/.gemini/antigravity/brain/75728bd5-ff2b-4c2e-9fbd-8fcb915e4895';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME_PATH,
  headless: 'new',
  defaultViewport: { width: 1440, height: 860, deviceScaleFactor: 1 },
  args: [
    '--use-angle=metal',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    '--autoplay-policy=no-user-gesture-required',
  ],
});

const page = await browser.newPage();
const consoleErrors = [];
const consoleLogs = [];

page.on('console', (msg) => {
  const txt = `[${msg.type()}] ${msg.text()}`;
  if (msg.type() === 'error') consoleErrors.push(txt);
  else consoleLogs.push(txt);
});
page.on('pageerror', (err) => {
  consoleErrors.push(`[pageerror] ${err.stack || err.message}`);
});

console.log('1. Navigating to http://localhost:5173/ ...');
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle0', timeout: 30000 });
await sleep(2200);

// Turn on F3 performance monitor
await page.keyboard.press('F3');
await sleep(400);

const bootMetrics = await page.evaluate(() => {
  const g = window.__GAME__;
  return {
    loaded: !!g && g.loop?.running,
    fps: g.loop.fps,
    frameMs: g.loop.frameTimeMs,
    physicsMs: g.loop.physicsTimeMs,
    drawCalls: g.sceneManager.drawCalls,
    triangles: g.sceneManager.triangles,
    activeNpcs: g.traffic.activeCount,
    car: g.playerVehicle.def.name,
    pos: g.playerVehicle.position,
  };
});
console.log('Boot metrics:', JSON.stringify(bootMetrics));

await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_01_downtown_day.png') });

// 2. Drive forward down Central Boulevard for 3.2s
console.log('2. Driving forward & steering...');
await page.keyboard.down('KeyW');
await sleep(2800);
await page.keyboard.down('KeyD');
await sleep(350);
await page.keyboard.up('KeyD');
await sleep(400);
await page.keyboard.up('KeyW');

const driveMetrics = await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  return {
    speedKmh: pv.speedKmh,
    gear: pv.physics.drivetrain.gearLabel,
    rpm: Math.round(pv.physics.drivetrain.rpm),
    odometer: pv.odometerMeters,
    fuel: pv.fuel,
    fps: g.loop.fps,
    drawCalls: g.sceneManager.drawCalls,
  };
});
console.log('Drive metrics:', JSON.stringify(driveMetrics));

// 3. Test high-speed collision & localized 3D mesh deformation!
console.log('3. Testing collision & localized 3D mesh deformation...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  // Aim directly toward a downtown skyscraper at (48, 2.5, -132) at ~110 km/h!
  pv.reset({ x: 20, y: 2.55, z: -132 }, Math.PI / 2);
  pv.physics.body.setLinvel({ x: 31, y: 0, z: 2 }, true);
});
await page.keyboard.down('KeyW');
await sleep(1600);
await page.keyboard.up('KeyW');
await sleep(600);

const damageReport = await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  const dmg = pv.damage;
  let deformedVerts = 0;
  let maxDisp = 0;
  for (const [name, info] of Object.entries(pv.model.panels)) {
    const snap = dmg.snapshots.get(name);
    if (!snap) continue;
    const arr = info.mesh.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      const dx = arr[i] - snap.origPos[i];
      const dy = arr[i + 1] - snap.origPos[i + 1];
      const dz = arr[i + 2] - snap.origPos[i + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d > 0.002) {
        deformedVerts++;
        if (d > maxDisp) maxDisp = d;
      }
    }
  }
  // Move damaged car back onto open avenue (preserving 100% of mesh deformation!) to photograph front-3/4 damage clearly
  pv.reset({ x: 3.75, y: 2.55, z: -115 }, 0);
  g.cameraManager.setMode(1, true); // Close Chase
  g.cameraManager.snapToVehicle(pv);
  g.cameraManager.orbitYaw = 2.45;
  g.cameraManager.orbitPitch = 0.14;
  g.cameraManager.orbitIdleTimer = 0;
  return {
    overallHealth: dmg.overallHealth,
    zones: dmg.zones,
    detached: [...dmg.detached],
    brokenLights: dmg.brokenLights,
    windshieldCrack: dmg.windshieldCrack,
    deformedVerts,
    maxDispMeters: +maxDisp.toFixed(3),
    steeringPull: +pv.physics.steeringPull.toFixed(4),
    powerMul: +pv.physics.powerMul.toFixed(3),
  };
});
console.log('Damage report:', JSON.stringify(damageReport));
await sleep(500);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_02_damage_closeup.png') });

// 4. First-Person Cockpit camera inspection (with live digital gauge + steering wheel + cracked glass!)
console.log('4. Inspecting First-Person Cockpit Camera...');
await page.evaluate(() => {
  const g = window.__GAME__;
  g.cameraManager.setMode(2, true); // Cockpit
  g.cameraManager.orbitYaw = 0;
  g.cameraManager.orbitPitch = 0;
});
await sleep(450);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_03_cockpit_view.png') });

// 5. Reset onto road, open 3D Showroom Garage, Repair vehicle (verify deformedVerts -> 0!), customize & unlock car
console.log('5. Testing 3D Garage, Repair, Customization & Vehicle Unlock...');
await page.keyboard.press('KeyR');
await sleep(250);
await page.evaluate(() => {
  window.__GAME__.cameraManager.setMode(0, true);
});
await page.keyboard.press('KeyG');
await sleep(500);

// Click Repair button
await page.click('#gar-btn-repair');
await sleep(250);

const afterRepair = await page.evaluate(() => {
  const pv = window.__GAME__.playerVehicle;
  const dmg = pv.damage;
  let deformedVerts = 0;
  for (const [name, info] of Object.entries(pv.model.panels)) {
    const snap = dmg.snapshots.get(name);
    if (!snap) continue;
    const arr = info.mesh.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      const d = Math.hypot(arr[i] - snap.origPos[i], arr[i + 1] - snap.origPos[i + 1], arr[i + 2] - snap.origPos[i + 2]);
      if (d > 0.001) deformedVerts++;
    }
  }
  return { overallHealth: dmg.overallHealth, deformedVerts, detachedCount: dmg.detached.size };
});
console.log('After repair:', JSON.stringify(afterRepair));

// Preview & unlock Kestrel RS, apply Electric Cyan paint & Turbine wheels
await page.evaluate(() => {
  const tiles = [...document.querySelectorAll('.car-tile')];
  const kestrelTile = tiles.find((t) => t.textContent.includes('Kestrel RS'));
  kestrelTile?.click();
});
await sleep(300);
await page.click('#gar-btn-select'); // Unlock (18,000 CR)
await sleep(250);
await page.evaluate(() => {
  const swatches = [...document.querySelectorAll('#gar-paints .color-swatch')];
  swatches[6]?.click(); // Electric Cyan
  const wheels = [...document.querySelectorAll('#gar-wheels .wheel-btn')];
  wheels[3]?.click(); // Turbine
});
await sleep(500);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_04_garage_3d.png') });
await page.click('#gar-close');
await sleep(300);

// 6. Test Nighttime + Rain + Headlights + Glowing Windows + Streetlights on Cable-Stayed River Bridge & City!
console.log('6. Testing Nighttime + Rain + Wet Reflections + Headlights...');
await page.evaluate(() => {
  const g = window.__GAME__;
  // Switch to Aurora V10 or Vespera GT for sleek night reflection shot approaching downtown / bridge
  g.dayNight.setManualTime(21.5);
  g.weather.setWeatherById('rain', false);
  g.weather.rainIntensity = 0.85;
  g.weather.wetness = 0.92;
  g.weather.cloud = 0.88;
  g.dayNight.forceEnvBake();
  g.playerVehicle.reset({ x: -245, y: 5.5, z: 1.8 }, Math.PI / 2); // Coming off Cable-Stayed Bridge toward lit Downtown skyline!
  g.cameraManager.snapToVehicle(g.playerVehicle);
});
await page.keyboard.down('KeyW');
await sleep(1200);
await page.keyboard.up('KeyW');
await sleep(400);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_05_night_rain.png') });

// 7. Test Sunset + Mountain Tunnel Speed Trap Challenge!
console.log('7. Testing Sunset + Mountain Tunnel Speed Trap Challenge...');
await page.evaluate(() => {
  const g = window.__GAME__;
  g.dayNight.setManualTime(18.1); // Golden sunset!
  g.weather.setWeatherById('clear', false);
  g.weather.rainIntensity = 0;
  g.weather.wetness = 0.15;
  g.weather.cloud = 0.15;
  g.dayNight.forceEnvBake();
  g.challenges.startChallenge('tunnel_speed_trap', g.playerVehicle);
  // Position right on approach into East Portal of the 300m Mountain Tunnel facing the radar checkpoint!
  g.playerVehicle.reset({ x: 185, y: 11.6, z: 761.8 }, -Math.PI / 2);
  g.cameraManager.snapToVehicle(g.playerVehicle);
});
await page.keyboard.down('KeyW');
await sleep(900);
await page.keyboard.up('KeyW');
await sleep(300);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qa_06_mountain_tunnel_challenge.png') });

const finalPerf = await page.evaluate(() => {
  const g = window.__GAME__;
  return {
    fps: +g.loop.fps.toFixed(1),
    frameTimeMs: +g.loop.frameTimeMs.toFixed(2),
    physicsTimeMs: +g.loop.physicsTimeMs.toFixed(2),
    drawCalls: g.sceneManager.drawCalls,
    activeNpcs: g.traffic.activeCount,
    credits: g.save.progression.credits,
    unlocked: g.save.progression.unlockedVehicles,
  };
});
console.log('Final performance & state:', JSON.stringify(finalPerf));
console.log('Console errors count:', consoleErrors.length);
if (consoleErrors.length) console.log('Console errors:', consoleErrors);

await browser.close();
