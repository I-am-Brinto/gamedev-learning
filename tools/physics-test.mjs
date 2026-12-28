// Headless vehicle physics benchmark: node tools/physics-test.mjs [vehicleId]
// Validates acceleration, top speed, braking distance, cornering grip and stability on flat asphalt.
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../src/physics/PhysicsWorld.js';
import { VehiclePhysics } from '../src/vehicles/VehiclePhysics.js';
import { PLAYER_VEHICLES, NPC_VEHICLES, estimatePerformance } from '../src/vehicles/VehicleDefs.js';

const pw = new PhysicsWorld();
await pw.init();
pw.addStaticBox(0, -1, 0, 20000, 1, 20000, { kind: 'road', surface: 'asphalt' });
pw.addStaticBox(0, 2, 30000, 50, 2, 1, { kind: 'static', surface: 'concrete' });

const DT = 1 / 120;
const only = process.argv[2];
const list = [...PLAYER_VEHICLES, ...NPC_VEHICLES].filter((d) => !only || d.id === only);

function settle(v, n = 240) {
  for (let i = 0; i < n; i++) {
    v.step(DT, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
    pw.step();
  }
}

for (const def of list) {
  const v = new VehiclePhysics(pw, def, { position: { x: 0, y: 0.6, z: 0 }, yaw: 0 });
  settle(v);
  v.readState();
  const rideY = v.position.y;
  const restOffsets = v.wheels.map((w) => w.offset.toFixed(3)).join(',');
  // --- acceleration ---
  let t = 0;
  let t100 = null;
  let t200 = null;
  let tq = null;
  let maxSpeed = 0;
  const start = v.position.clone();
  let maxPitch = 0;
  let gears = '';
  let lastGear = 1;
  while (t < 70) {
    v.step(DT, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
    pw.step();
    v.readState();
    t += DT;
    const kmh = v.speed * 3.6;
    maxSpeed = Math.max(maxSpeed, kmh);
    if (!t100 && kmh >= 100) t100 = t;
    if (!t200 && kmh >= 200) t200 = t;
    if (!tq && v.position.distanceTo(start) >= 402) tq = t;
    if (v.drivetrain.gear !== lastGear) {
      gears += `${lastGear}->${v.drivetrain.gear}@${kmh.toFixed(0)} `;
      lastGear = v.drivetrain.gear;
    }
    const pitch = Math.asin(Math.max(-1, Math.min(1, v.forwardVec.y)));
    maxPitch = Math.max(maxPitch, Math.abs(pitch));
  }
  const lateralDrift = Math.abs(v.position.x);
  // --- braking from 100 km/h ---
  v.reset({ x: 50, y: rideY + 0.02, z: 0 }, 0);
  settle(v, 60);
  v.body.setLinvel({ x: 0, y: 0, z: 100 / 3.6 }, true);
  for (const w of v.wheels) w.omega = 100 / 3.6 / w.radius;
  v.drivetrain.setGear(4);
  v.readState();
  const b0 = v.position.clone();
  let bt = 0;
  while (v.speed > 0.05 && bt < 15) {
    v.step(DT, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
    pw.step();
    v.readState();
    bt += DT;
  }
  const brakeDist = v.position.distanceTo(b0);
  // --- steady cornering at ~80 km/h, increasing steer ---
  v.reset({ x: -500, y: rideY + 0.02, z: 0 }, 0);
  settle(v, 60);
  v.body.setLinvel({ x: 0, y: 0, z: 80 / 3.6 }, true);
  for (const w of v.wheels) w.omega = 80 / 3.6 / w.radius;
  v.drivetrain.setGear(3);
  let maxLatG = 0;
  let spun = false;
  let rolled = false;
  for (let i = 0; i < 120 * 8; i++) {
    // simple cruise control to hold 80 km/h
    const thr = v.speed < 80 / 3.6 ? 0.5 : 0;
    v.step(DT, { throttle: thr, brake: 0, steer: Math.min(1, i / 600), handbrake: 0 });
    pw.step();
    v.readState();
    maxLatG = Math.max(maxLatG, Math.abs(v.gForce.lat));
    if (v.upVec.y < 0.3) rolled = true;
    const velDir = Math.atan2(v.velocity.x, v.velocity.z);
    const head = Math.atan2(v.forwardVec.x, v.forwardVec.z);
    let slip = Math.abs(velDir - head);
    if (slip > Math.PI) slip = 2 * Math.PI - slip;
    if (slip > 0.6 && v.speedAbs > 5) spun = true;
  }
  const est = estimatePerformance(def);
  console.log(
    `${def.name.padEnd(14)} ride=${rideY.toFixed(3)} off=[${restOffsets}] 0-100=${t100?.toFixed(2)}s (est ${est.zeroTo100.toFixed(1)}) 0-200=${t200?.toFixed(2) ?? '-'}s 1/4mi=${tq?.toFixed(2)}s top=${maxSpeed.toFixed(0)}km/h (est ${est.topSpeedKmh.toFixed(0)}) ` +
      `brake100=${brakeDist.toFixed(1)}m latG=${maxLatG.toFixed(2)} spun=${spun} rolled=${rolled} drift=${lateralDrift.toFixed(2)} pitch=${(maxPitch * 57.3).toFixed(1)}°`,
  );
  console.log('   gears:', gears);
  v.dispose();
}
