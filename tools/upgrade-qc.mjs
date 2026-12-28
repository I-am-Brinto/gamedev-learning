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
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(`[console.error] ${msg.text()}`);
});
page.on('pageerror', (err) => {
  consoleErrors.push(`[pageerror] ${err.stack || err.message}`);
});

await page.goto('http://localhost:5173/', { waitUntil: 'networkidle0', timeout: 30000 });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await sleep(2000);

// Enable F3 perf overlay
await page.keyboard.press('F3');
await sleep(400);

// 1. CLEAR DAYTIME CLARITY & DISTANT VISIBILITY
console.log('1. Testing Clear Daytime Clarity...');
const dayClarity = await page.evaluate(() => {
  const g = window.__GAME__;
  g.weather.setWeatherById('clear', false);
  g.weather.fogDensity = 0.000025;
  g.dayNight.setManualTime(10.5);
  return {
    fogDensity: g.sceneManager.scene.fog.density,
    cameraFar: g.sceneManager.camera.far,
    fps: +g.loop.fps.toFixed(1),
    drawCalls: g.sceneManager.drawCalls,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
  };
});
console.log('Daytime clarity metrics:', JSON.stringify(dayClarity));
await sleep(300);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_01_clear_daytime.png') });

// 2. DETAILED PLAYER CAR MODEL (Front-3/4 Close Chase + Functional Turn Indicators & Brakes)
console.log('2. Inspecting Detailed Car Surfacing, Wheels, Rotors & Turn Indicators...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  pv.lights.toggleIndicator('hazard');
  g.cameraManager.setMode(1, true); // Close Chase
  g.cameraManager.orbitYaw = 2.38; // Front-left 3/4 beauty angle
  g.cameraManager.orbitPitch = 0.08;
  g.cameraManager.orbitIdleTimer = 0;
});
await sleep(120);
await page.evaluate(() => {
  const pv = window.__GAME__.playerVehicle;
  pv.lights._blinkClock = 0.05;
  pv.lights.blinkOnL = true;
  pv.lights.blinkOnR = true;
  pv.lights.refresh();
});
await sleep(40);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_02_car_detail_3quarter.png') });

// Helper to measure panel-by-panel deformed vertex counts
async function inspectDamageState() {
  return page.evaluate(() => {
    const g = window.__GAME__;
    const pv = g.playerVehicle;
    const dmg = pv.damage;
    const perPanel = {};
    let totalDeformed = 0;
    let maxDisp = 0;
    for (const [name, info] of Object.entries(pv.model.panels)) {
      const snap = dmg.snapshots.get(name);
      if (!snap) continue;
      const arr = info.mesh.geometry.attributes.position.array;
      let count = 0;
      for (let i = 0; i < arr.length; i += 3) {
        const d = Math.hypot(
          arr[i] - snap.origPos[i],
          arr[i + 1] - snap.origPos[i + 1],
          arr[i + 2] - snap.origPos[i + 2]
        );
        if (d > 0.003) {
          count++;
          totalDeformed++;
          if (d > maxDisp) maxDisp = d;
        }
      }
      if (count > 0) perPanel[name] = count;
    }
    return {
      zones: dmg.zones,
      overallHealth: +dmg.overallHealth.toFixed(3),
      detached: [...dmg.detached],
      brokenLights: dmg.brokenLights,
      windshieldCrack: +dmg.windshieldCrack.toFixed(2),
      windowCracks: dmg.windowCracks,
      totalDeformed,
      maxDispMeters: +maxDisp.toFixed(3),
      perPanel,
      timeScale: +g.loop.timeScale.toFixed(2),
    };
  });
}

// 3. FRONTAL COLLISION (Minor vs Severe + Cinematic Slow-Motion + Sparks + Accordion Hood Crumple!)
console.log('3a. Testing Minor Frontal Impact (~24 km/h fender-bender)...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  pv.lights.toggleIndicator('off');
  // Downtown building west wall is at x ≈ 34, z = -132
  pv.reset({ x: 30.2, y: 2.35, z: -132 }, Math.PI / 2);
  pv.physics.body.setLinvel({ x: 6.8, y: 0, z: 0 }, true);
});
await sleep(650);
const minorFront = await inspectDamageState();
console.log('Minor frontal report:', JSON.stringify(minorFront));

console.log('3b. Testing Major Frontal Crash (~95 km/h) + Slow-Motion & Sparks...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  pv.repair();
  pv.reset({ x: 22, y: 2.35, z: -132 }, Math.PI / 2);
  pv.physics.body.setLinvel({ x: 26.5, y: 0, z: 1.5 }, true);
  g.cameraManager.setMode(1, true);
  g.cameraManager.snapToVehicle(pv);
});
// Poll right until impact triggers so we capture live slow-mo (0.28x), sparks & flying shards!
let slowMoCheck = null;
for (let poll = 0; poll < 35; poll++) {
  await sleep(35);
  const state = await page.evaluate(() => ({
    damaged: window.__GAME__.playerVehicle.damage.isDamaged,
    timeScaleDuringCrash: +window.__GAME__.loop.timeScale.toFixed(2),
    activeSparks: window.__GAME__.crashFx.sparks.filter((s) => s.active).length,
    activeShards: window.__GAME__.crashFx.shards.filter((s) => s.active).length,
  }));
  if (state.damaged) {
    slowMoCheck = state;
    await sleep(35); // advance 1-2 frames into slow-mo so sparks streak outward
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_03a_crash_sparks_slowmo.png') });
    break;
  }
}
console.log('Cinematic crash slow-mo & FX check:', JSON.stringify(slowMoCheck));

// Wait for slow-motion to recover smoothly back to 1.0x and progressive deformation to finish
await sleep(1100);
const majorFront = await inspectDamageState();
console.log('Major frontal report (after settle):', JSON.stringify(majorFront));

// Helper to stage vehicle on unobstructed asphalt lane for crystal-clear damage photography
async function stageForPhoto(orbitYaw, orbitPitch = 0.12) {
  await page.evaluate(
    ({ yaw, pitch }) => {
      const g = window.__GAME__;
      const pv = g.playerVehicle;
      // Direct morning-sunlit boulevard lane clear of event cylinder so sheet-metal crumples & glass cracks shine!
      const stagePos = { x: 3.75, y: 2.15, z: -115 };
      // Move any nearby NPC out of the photo frame so the damaged bodywork is 100% unobstructed
      if (g.traffic && g.traffic.pool) {
        for (const tv of g.traffic.pool) {
          if (!tv.active) continue;
          const p = tv.vehicle.position;
          if (Math.hypot(p.x - stagePos.x, p.z - stagePos.z) < 22) {
            tv.vehicle.physics.body.setTranslation({ x: p.x, y: p.y, z: p.z + 45 }, true);
          }
        }
      }
      pv.physics.body.setTranslation(stagePos, true);
      pv.physics.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      pv.physics.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      pv.physics.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      pv.physics.readState();
      g.cameraManager.setMode(1, true);
      g.cameraManager.followYaw = 0;
      g.cameraManager.orbitYaw = yaw;
      g.cameraManager.orbitPitch = pitch;
      g.cameraManager.orbitIdleTimer = 0;
    },
    { yaw: orbitYaw, pitch: orbitPitch }
  );
  await sleep(280);
}

// Frame front-3/4 view on open asphalt to inspect crumpled hood, bent bumper, cracked windshield & broken lights!
await stageForPhoto(2.42, 0.14);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_03_frontal_crash.png') });

// 4. SIDE T-BONE COLLISION (Left Door Dent, Cracked Side Window, Detached Left Mirror, Untouched Rear/Right!)
console.log('4. Testing Side Collision (Left Door T-Bone ~75 km/h)...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  pv.repair();
  // Face North (yaw=0) so Left side (+X? Wait: facing +Z, left is +X! Wall is at x ≈ 34 -> slide toward +X at 21 m/s!)
  pv.reset({ x: 24, y: 2.35, z: -132 }, 0);
  pv.physics.body.setLinvel({ x: 21.0, y: 0, z: 1.0 }, true);
});
await sleep(1200);
const sideReport = await inspectDamageState();
console.log('Side crash report:', JSON.stringify(sideReport));

await stageForPhoto(-1.92, 0.14); // Impacted Left-Side (+X driver side) 3/4 profile showing concave door dent, detached mirror & cracked glass!
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_04_side_crash.png') });

// 5. REAR COLLISION (Compressed Trunk, Bent Rear Bumper, Broken Taillights, Untouched Front Hood!)
console.log('5. Testing Rear Collision (~72 km/h reverse slam)...');
await page.evaluate(() => {
  const g = window.__GAME__;
  const pv = g.playerVehicle;
  pv.repair();
  // Face -X (yaw = -PI/2) so rear (-Z local -> +X world) slams backward into wall at x ≈ 34!
  pv.reset({ x: 23, y: 2.35, z: -132 }, -Math.PI / 2);
  pv.physics.body.setLinvel({ x: 20.5, y: 0, z: 0 }, true);
});
await sleep(1200);
const rearReport = await inspectDamageState();
console.log('Rear crash report:', JSON.stringify(rearReport));

await stageForPhoto(0.54, 0.13); // Rear-left 3/4 view of crumpled trunk & rear bumper!
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_05_rear_crash.png') });

// 6. VERIFY GARAGE REPAIR TO 0 DEFORMED VERTICES + ALL 6 CAMERAS + CLEAR NIGHTTIME LIGHTING
console.log('6. Verifying 100% Garage Repair, all 6 Camera Modes, and Nighttime Lighting...');
await page.keyboard.press('KeyG');
await sleep(350);
await page.click('#gar-btn-repair');
await sleep(250);
const repairedCheck = await inspectDamageState();
console.log('Post-Garage Repair check:', JSON.stringify({
  overallHealth: repairedCheck.overallHealth,
  totalDeformed: repairedCheck.totalDeformed,
  detached: repairedCheck.detached.length,
}));
await page.click('#gar-close');
await sleep(250);

const camModesTested = [];
for (let c = 0; c < 6; c++) {
  const modeName = await page.evaluate((idx) => {
    window.__GAME__.cameraManager.setMode(idx, true);
    return window.__GAME__.cameraManager.mode.id;
  }, c);
  camModesTested.push(modeName);
  await sleep(120);
  if (modeName === 'cockpit') {
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_06_cockpit_day.png') });
  }
}
console.log('Cameras verified:', camModesTested.join(', '));

// Switch to Aurora V10 Supercar at Clear Nighttime (21:45) with headlights & brake lights!
await page.evaluate(() => {
  const g = window.__GAME__;
  g.save.progression.unlockedVehicles.push('aurora');
  g._spawnPlayerVehicle('aurora', { x: 3.75, y: 2.35, z: -135 }, 0);
  g.dayNight.setManualTime(21.75);
  g.weather.setWeatherById('clear', false);
  g.weather.fogDensity = 0.00004;
  g.cameraManager.setMode(1, true);
  g.cameraManager.snapToVehicle(g.playerVehicle);
});
await page.keyboard.down('KeyS'); // illuminate bright LED brake light blades!
await sleep(450);
await page.screenshot({ path: path.join(ARTIFACT_DIR, 'qc_07_night_supercar.png') });
await page.keyboard.up('KeyS');

const finalStats = await page.evaluate(() => {
  const g = window.__GAME__;
  return {
    fps: +g.loop.fps.toFixed(1),
    frameMs: +g.loop.frameTimeMs.toFixed(2),
    physicsMs: +g.loop.physicsTimeMs.toFixed(2),
    drawCalls: g.sceneManager.drawCalls,
    timeScale: +g.loop.timeScale.toFixed(2),
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
  };
});
console.log('Final performance & memory:', JSON.stringify(finalStats));
console.log('Console errors:', consoleErrors.length, consoleErrors);

await browser.close();
