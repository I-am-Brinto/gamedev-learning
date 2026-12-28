import * as THREE from 'three';
import { Drivetrain } from './Drivetrain.js';
import { SURFACES, TIRE_TYPES } from './VehicleDefs.js';
import { GROUPS } from '../physics/PhysicsWorld.js';
import { clamp, lerp } from '../utils/math.js';

const RHO = 1.225;
const G = 9.81;
const KAPPA_PEAK = 0.1; // longitudinal slip ratio at peak grip

const _q = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _lv = new THREE.Vector3();
const _av = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _left = new THREE.Vector3();
const _com = new THREE.Vector3();
const _A = new THREE.Vector3();
const _P = new THREE.Vector3();
const _r = new THREE.Vector3();
const _vP = new THREE.Vector3();
const _fw = new THREE.Vector3();
const _side = new THREE.Vector3();
const _n = new THREE.Vector3();
const _F = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _Ftot = new THREE.Vector3();
const _Ttot = new THREE.Vector3();
const _down = new THREE.Vector3();

/**
 * Raycast-wheel vehicle simulation on a Rapier rigid body.
 *
 * Per fixed step (120 Hz):
 *  1. Raycast suspension per wheel -> spring/damper/bump-stop + anti-roll bar -> normal load Fz.
 *     Weight transfer under acceleration/braking/cornering emerges from the body pitching/rolling on its springs.
 *  2. Drivetrain (engine curve, clutch, gearbox, differential) -> drive torque per wheel.
 *  3. Tire model per wheel:
 *     - Longitudinal: semi-implicit "grip constraint". The force needed to make the wheel roll is computed;
 *       if it exceeds the available friction (mu * Fz, load sensitive, surface/wetness dependent), the tire
 *       slides and produces a Pacejka-like falloff force along the combined slip vector (wheelspin / lockup).
 *     - Lateral: magic-formula curve of slip angle; friction ellipse with the longitudinal force.
 *  4. Aerodynamic drag + downforce per axle, rolling resistance.
 *  5. Driver aids: ABS (brake modulation on lockup), TCS (torque reduction on wheelspin), ESC (yaw control).
 */
export class VehiclePhysics {
  constructor(pw, def, opts = {}) {
    const R = pw.RAPIER;
    this.pw = pw;
    this.def = def;
    this.mass = def.mass;
    this.assists = { abs: true, tcs: true, esc: false, steering: true, ...(opts.assists || {}) };
    this.wetness = 0;
    this.enabled = true;

    const b = def.body;
    const L = b.length;
    const W = b.width;
    const H = b.height;
    this.zf = def.wheelbase / 2 + def.axleShift;
    this.zr = -def.wheelbase / 2 + def.axleShift;
    const comZ = this.zr + def.weightFront * (this.zf - this.zr);
    this.comLocal = new THREE.Vector3(0, def.cgHeight, comZ);

    const m = def.mass;
    const s = def.inertiaScale;
    const hh = H * 0.7;
    const Ix = (m / 12) * (hh * hh + L * L) * s;
    const Iy = (m / 12) * (W * W + L * L) * s;
    const Iz = (m / 12) * (W * W + hh * hh) * s;
    const p = opts.position || { x: 0, y: 1, z: 0 };
    const yaw = opts.yaw || 0;
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
      .setCanSleep(false)
      .setCcdEnabled(!!opts.ccd)
      .setAdditionalMassProperties(m, { x: 0, y: def.cgHeight, z: comZ }, { x: Ix, y: Iy, z: Iz }, { x: 0, y: 0, z: 0, w: 1 })
      .setAngularDamping(0.12)
      .setLinearDamping(0.0);
    this.body = pw.world.createRigidBody(desc);

    this.colliders = [];
    for (const bx of VehiclePhysics.colliderBoxes(def)) {
      const cd = R.ColliderDesc.cuboid(bx.hx, bx.hy, bx.hz)
        .setTranslation(bx.x, bx.y, bx.z)
        .setDensity(0)
        .setFriction(0.35)
        .setRestitution(0.08)
        .setCollisionGroups(GROUPS.vehicle)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(m * 45);
      const c = pw.world.createCollider(cd, this.body);
      pw.register(c, { kind: 'vehicle', owner: opts.owner || this });
      this.colliders.push(c);
    }

    // ---- wheels ----
    const tireType = TIRE_TYPES[def.tires.type] || TIRE_TYPES.street;
    this.tireType = tireType;
    this.latB = tireType.B;
    this.latC = tireType.C;
    this.latPeak = Math.atan(Math.tan(Math.PI / (2 * this.latC)) / this.latB);
    const sus = def.suspension;
    this.wheels = [];
    const cornerF = (m * def.weightFront) / 2;
    const cornerR = (m * (1 - def.weightFront)) / 2;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const left = i % 2 === 0;
      const mc = front ? cornerF : cornerR;
      const f = front ? sus.freqF : sus.freqR;
      let k = mc * (2 * Math.PI * f) ** 2;
      let x0 = (mc * G) / k;
      if (x0 > sus.travel * 0.7) {
        k = (mc * G) / (sus.travel * 0.7);
        x0 = sus.travel * 0.7;
      }
      const cc = 2 * Math.sqrt(k * mc);
      const track = front ? def.trackF : def.trackR;
      const radius = def.tires.radius;
      const driven = def.drive === 'AWD' || (def.drive === 'RWD' && !front) || (def.drive === 'FWD' && front);
      this.wheels.push({
        index: i,
        front,
        left,
        driven,
        radius,
        width: def.tires.width,
        inertia: def.tires.inertia,
        k,
        cBump: sus.dampBump * cc,
        cRebound: sus.dampRebound * cc,
        arb: (front ? sus.arbF : sus.arbR) * k,
        travel: sus.travel,
        restX: x0,
        cornerMass: mc,
        attach: new THREE.Vector3((left ? 1 : -1) * (track / 2), radius + (sus.travel - x0), front ? this.zf : this.zr),
        x: x0,
        xPrev: x0,
        offset: sus.travel - x0, // distance from attach point down to wheel center
        grounded: false,
        hitPoint: new THREE.Vector3(),
        hitNormal: new THREE.Vector3(0, 1, 0),
        hitCollider: null,
        surface: 'asphalt',
        Fz: 0,
        Fx: 0,
        Fy: 0,
        omega: 0,
        spin: 0,
        steer: 0,
        slipRatio: 0,
        slipAngle: 0,
        skid: 0,
        sliding: false,
        absFactor: 1,
        absActive: false,
        driveTorque: 0,
        brakeTorque: 0,
        compressionVel: 0,
        // damage state
        toe: 0,
        gripMul: 1,
        suspMul: 1,
        detached: false,
      });
    }
    this.Fz0 = (m * G) / 4;

    this.drivetrain = new Drivetrain(def);
    this.steerInput = 0;
    this.steerAngle = 0;
    this.tcsFactor = 1;
    this.tcsActive = false;
    this.escActive = false;
    this.absActive = false;
    this.speed = 0; // signed longitudinal m/s
    this.speedAbs = 0;
    this.lateralSpeed = 0;
    this.yawRate = 0;
    this.accel = new THREE.Vector3();
    this.gForce = { long: 0, lat: 0 };
    this._prevVel = new THREE.Vector3();
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    this.powerMul = 1;
    this.steeringPull = 0;
    this.groundedCount = 0;
    this.airTime = 0;
    this.suspensionHits = 0; // accumulates hard compression events (audio)
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
    this.forwardVec = new THREE.Vector3(0, 0, 1);
    this.upVec = new THREE.Vector3(0, 1, 0);
    this.readState();
  }

  /** Chassis collision boxes in body-local space (origin = ground under car centre at rest). */
  static colliderBoxes(def) {
    const b = def.body;
    const L = b.length;
    const W = b.width;
    const boxes = [];
    if (b.truck || b.bus) {
      boxes.push({ x: 0, y: (b.clearance + b.height) / 2 + 0.05, z: 0, hx: W / 2 * 0.98, hy: (b.height - b.clearance) / 2 - 0.05, hz: L / 2 * 0.98 });
      return boxes;
    }
    const lowTop = Math.max(b.beltH, b.hoodH);
    boxes.push({ x: 0, y: (b.clearance + lowTop) / 2 + 0.02, z: 0, hx: (W / 2) * 0.97, hy: (lowTop - b.clearance) / 2 - 0.02, hz: (L / 2) * 0.985 });
    const z0 = -L / 2 + b.tRear * L;
    const z1 = -L / 2 + b.tCowl * L;
    const cabH = b.roofH - lowTop;
    if (cabH > 0.05) {
      boxes.push({ x: 0, y: lowTop + cabH / 2, z: (z0 + z1) / 2, hx: (W / 2) * b.tumble * 0.95, hy: cabH / 2, hz: (z1 - z0) / 2 * 0.85 });
    }
    return boxes;
  }

  readState() {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.position.set(t.x, t.y, t.z);
    this.quaternion.set(r.x, r.y, r.z, r.w);
    const v = this.body.linvel();
    this.velocity.set(v.x, v.y, v.z);
    this.forwardVec.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.upVec.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.speed = this.velocity.dot(this.forwardVec);
    this.speedAbs = this.velocity.length();
  }

  setAssists(a) {
    Object.assign(this.assists, a);
  }

  /** Teleport and zero all motion. */
  reset(position, yaw) {
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body.setTranslation(position, true);
    this.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) {
      w.omega = 0;
      w.x = w.restX;
      w.xPrev = w.restX;
      w.absFactor = 1;
    }
    this.drivetrain.setGear(this.drivetrain.mode === 'auto' ? 1 : this.drivetrain.gear < 0 ? 1 : this.drivetrain.gear);
    this.drivetrain.rpm = this.def.engine.idle;
    this.steerInput = 0;
    this.readState();
  }

  setEnabled(on) {
    this.enabled = on;
    this.body.setEnabled(on);
  }

  /**
   * Advance the vehicle simulation by dt. controls: {throttle 0..1, brake 0..1, steer -1..1 (right +), handbrake 0..1}
   */
  step(dt, controls) {
    if (!this.enabled) return;
    const def = this.def;
    const body = this.body;
    const c = controls;
    this.controls = c;

    const t = body.translation();
    const rq = body.rotation();
    const lv = body.linvel();
    const av = body.angvel();
    _pos.set(t.x, t.y, t.z);
    _q.set(rq.x, rq.y, rq.z, rq.w);
    _lv.set(lv.x, lv.y, lv.z);
    _av.set(av.x, av.y, av.z);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    _left.set(1, 0, 0).applyQuaternion(_q);
    _com.copy(this.comLocal).applyQuaternion(_q).add(_pos);
    _down.copy(_up).negate();

    const vLong = _lv.dot(_fwd);
    const vLat = _lv.dot(_left);
    const spd = _lv.length();
    this.speed = vLong;
    this.speedAbs = spd;
    this.lateralSpeed = vLat;
    this.yawRate = _av.dot(_up);

    // ---------------- steering ----------------
    const st = def.steering;
    const vRef = this.assists.steering ? 24 : 38;
    const minFrac = this.assists.steering ? 0.16 : 0.28;
    const maxAngle = st.maxAngle * Math.max(minFrac, 1 / (1 + (spd / vRef) ** 2));
    const steerRate = st.rate * (Math.abs(c.steer) < Math.abs(this.steerInput) ? 1.6 : 1);
    this.steerInput += clamp(c.steer - this.steerInput, -steerRate * dt, steerRate * dt);
    let delta = -this.steerInput * maxAngle;
    if (this.assists.steering && spd > 4 && vLong > 0) {
      // counter-steer assist: steer into the slide based on body slip angle
      const beta = Math.atan2(vLat, Math.abs(vLong));
      delta += clamp(beta, -0.45, 0.45) * 0.55 * (1 - 0.5 * Math.abs(this.steerInput));
    }
    delta += this.steeringPull;
    delta = clamp(delta, -st.maxAngle, st.maxAngle);
    this.steerAngle = delta;
    // Ackermann
    const wbLen = this.zf - this.zr;
    for (const w of this.wheels) {
      if (!w.front) {
        w.steer = w.toe;
        continue;
      }
      let a = delta;
      if (Math.abs(delta) > 1e-4) {
        const Rturn = wbLen / Math.tan(Math.abs(delta));
        const half = def.trackF / 2;
        const inner = (delta > 0) === w.left; // turning left -> left wheel is inner
        const ack = Math.atan(wbLen / (Rturn + (inner ? -half : half)));
        a = Math.sign(delta) * lerp(Math.abs(delta), ack, st.ackermann);
      }
      w.steer = a + w.toe;
    }

    // ---------------- suspension (pass 1) ----------------
    let sumFz = 0;
    let grounded = 0;
    const wheels = this.wheels;
    for (const w of wheels) {
      _A.copy(w.attach).applyQuaternion(_q).add(_pos);
      const maxLen = w.travel + w.radius;
      const hit = w.detached ? null : this.pw.castWorldRay(_A, _down, maxLen, body);
      w.xPrev = w.x;
      if (hit) {
        const d = hit.toi;
        w.grounded = true;
        w.x = maxLen - d; // compression, 0 = full droop
        w.offset = clamp(d - w.radius, 0, w.travel);
        w.hitPoint.set(hit.point.x, hit.point.y, hit.point.z);
        w.hitNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
        w.hitCollider = hit.collider;
        grounded++;
      } else {
        w.grounded = false;
        w.x = 0;
        w.offset = Math.min(w.travel, w.offset + dt * 2.5);
        w.hitCollider = null;
      }
    }
    this.groundedCount = grounded;
    this.airTime = grounded === 0 ? this.airTime + dt : 0;

    // spring + damper + bump stop
    for (const w of wheels) {
      if (!w.grounded) {
        w.Fz = 0;
        w.compressionVel = 0;
        continue;
      }
      const xv = (w.x - w.xPrev) / dt;
      w.compressionVel = xv;
      const k = w.k * w.suspMul;
      let F = k * w.x + (xv > 0 ? w.cBump : w.cRebound) * xv;
      if (w.x > w.travel) F += k * 12 * (w.x - w.travel) + w.cBump * 2 * Math.max(0, xv);
      if (xv > 1.6) this.suspensionHits += Math.min(1, (xv - 1.6) * 0.3);
      w.Fz = F;
    }
    // anti-roll bars
    for (let a = 0; a < 2; a++) {
      const wl = wheels[a * 2];
      const wr = wheels[a * 2 + 1];
      if (!wl.grounded && !wr.grounded) continue;
      const diff = wl.x - wr.x;
      const f = diff * wl.arb;
      if (wl.grounded) wl.Fz += f;
      if (wr.grounded) wr.Fz -= f;
    }
    for (const w of wheels) {
      if (w.grounded) {
        w.Fz = clamp(w.Fz, 0, this.mass * G * 3);
        sumFz += w.Fz;
      }
    }

    // ---------------- drivetrain ----------------
    const dtn = this.drivetrain;
    let throttle = clamp(c.throttle, 0, 1);
    if (def.topSpeedLimit && Math.abs(vLong) > def.topSpeedLimit) throttle *= clamp(1 - (Math.abs(vLong) - def.topSpeedLimit) * 0.5, 0, 1);
    let drivenOmega = 0;
    let nDriven = 0;
    let maxDrivenSlip = 0;
    for (const w of wheels) {
      if (!w.driven) continue;
      drivenOmega += w.omega;
      nDriven++;
      if (w.grounded) maxDrivenSlip = Math.max(maxDrivenSlip, w.slipRatio * Math.sign(dtn.gear || 1));
    }
    drivenOmega /= Math.max(1, nDriven);

    // TCS
    if (this.assists.tcs && maxDrivenSlip > 0.14 && throttle > 0.05) {
      this.tcsFactor = Math.max(0.12, this.tcsFactor - dt * 7);
      this.tcsActive = true;
    } else {
      this.tcsFactor = Math.min(1, this.tcsFactor + dt * 2.5);
      if (this.tcsFactor > 0.98) this.tcsActive = false;
    }
    dtn.powerMul = this.powerMul;
    const braking = c.brake > 0.1 || c.handbrake > 0.5;
    const out = dtn.update(dt, throttle * this.tcsFactor * this._escThrottle(), drivenOmega, vLong, maxDrivenSlip > 0.25, braking, throttle);

    // distribute torque: AWD split, then per-axle differential
    const T = out.torque;
    const frontShare = def.drive === 'AWD' ? def.awdFront : def.drive === 'FWD' ? 1 : 0;
    const axleT = [T * frontShare, T * (1 - frontShare)];
    const diff = def.diff || { type: 'open', lock: 0 };
    for (let a = 0; a < 2; a++) {
      const wl = wheels[a * 2];
      const wr = wheels[a * 2 + 1];
      const Ta = axleT[a];
      if (!wl.driven) {
        wl.driveTorque = 0;
        wr.driveTorque = 0;
        continue;
      }
      let bias = 0;
      if (diff.type !== 'open') {
        const stiff = diff.type === 'locked' ? 600 : 160;
        const maxBias = diff.lock * Math.abs(Ta) * 0.5 + (diff.type === 'locked' ? 400 : 40);
        bias = clamp((wr.omega - wl.omega) * stiff, -maxBias, maxBias);
      }
      wl.driveTorque = Ta / 2 + bias;
      wr.driveTorque = Ta / 2 - bias;
    }
    const reflectedInertia = out.inertia / Math.max(1, nDriven);

    // ---------------- brakes & ESC ----------------
    const absOn = this.assists.abs && spd > 2.0;
    const escBrake = this._escBrake(dt, delta, vLong, spd);
    this.absActive = false;
    for (const w of wheels) {
      let Tb = c.brake * (w.front ? def.brakes.front : def.brakes.rear);
      if (absOn && Tb > 0) {
        Tb *= w.absFactor;
        if (w.absFactor < 0.95) this.absActive = true;
      }
      if (!w.front && c.handbrake > 0) Tb += c.handbrake * def.brakes.handbrake; // handbrake bypasses ABS
      Tb += escBrake[w.index];
      w.brakeTorque = Tb;
    }

    // ---------------- tire forces (pass 2) ----------------
    _Ftot.set(0, 0, 0);
    _Ttot.set(0, 0, 0);
    const rc = def.suspension.rcHeight;
    const wetness = this.wetness;
    for (const w of wheels) {
      const I = w.inertia + (w.driven ? reflectedInertia : 0);
      if (!w.grounded || w.Fz <= 0) {
        // airborne wheel: free spin with drive torque, brakes, bearing drag
        let om = w.omega + (w.driveTorque * dt) / I;
        const db = ((w.brakeTorque + 5) * dt) / I;
        om = Math.abs(om) <= db ? 0 : om - Math.sign(om) * db;
        w.omega = om;
        w.spin += om * dt;
        w.skid = 0;
        w.sliding = false;
        w.slipRatio = 0;
        w.Fx = 0;
        w.Fy = 0;
        continue;
      }

      // suspension force along chassis up at the attach point
      _A.copy(w.attach).applyQuaternion(_q).add(_pos);
      _F.copy(_up).multiplyScalar(w.Fz);
      this._accum(_F, _A);

      // wheel heading on the ground plane
      _n.copy(w.hitNormal);
      const ca = Math.cos(w.steer);
      const sa = Math.sin(w.steer);
      _fw.copy(_fwd).multiplyScalar(ca).addScaledVector(_left, sa);
      _fw.addScaledVector(_n, -_fw.dot(_n)).normalize();
      _side.crossVectors(_n, _fw).normalize(); // points to vehicle left

      _P.copy(w.hitPoint).addScaledVector(_up, rc);
      _r.subVectors(_P, _com);
      _vP.crossVectors(_av, _r).add(_lv);
      const vx = _vP.dot(_fw);
      const vy = _vP.dot(_side);

      // friction coefficient
      const surfName = this.pw.surfaceAt(w.hitCollider, _P.x, _P.z);
      w.surface = surfName;
      const surf = SURFACES[surfName] || SURFACES.asphalt;
      const tireMul = this.tireType[surfName] ?? 1;
      const wetMul = 1 - wetness * (1 - surf.wet);
      let mu = surf.mu * tireMul * wetMul * w.gripMul;
      mu *= clamp(1 - def.tires.loadSens * (w.Fz / this.Fz0 - 1), 0.75, 1.15);
      const Fmax = mu * w.Fz;
      const mEff = Math.max(this.mass * 0.08, (this.mass * w.Fz) / Math.max(1, sumFz));
      const R = w.radius;

      // wheel torques: drive, then brake + rolling resistance (oppose rotation, cannot reverse it)
      let om1 = w.omega + (w.driveTorque * dt) / I;
      const Troll = surf.rolling * w.Fz * R;
      const dB = ((w.brakeTorque + Troll) * dt) / I;
      let lockedByBrake = false;
      if (Math.abs(om1) <= dB) {
        om1 = 0;
        lockedByBrake = w.brakeTorque > Troll * 2;
      } else om1 -= Math.sign(om1) * dB;

      // longitudinal force needed to make the tire roll without slip this step
      const denom = dt * ((R * R) / I + 1 / mEff);
      const FxReq = (om1 * R - vx) / denom;

      // lateral force from slip angle (low-speed regularised)
      const absVx = Math.abs(vx);
      const alpha = Math.atan2(vy, Math.max(absVx, 3.0));
      const B = this.latB;
      const C = this.latC;
      let Fy = -Fmax * Math.sin(C * Math.atan(B * alpha));
      const vPlanar = Math.hypot(vx, vy);
      if (vPlanar < 2.5) {
        const FyStatic = clamp((-vy * mEff) / dt * 0.5, -Fmax, Fmax);
        Fy = lerp(FyStatic, Fy, vPlanar / 2.5);
      }

      let Fx;
      if (Math.abs(FxReq) <= Fmax) {
        // gripping: exact rolling constraint, lateral limited by friction ellipse
        Fx = FxReq;
        const fyMax = Fmax * Math.sqrt(Math.max(0, 1 - (Fx / Fmax) ** 2));
        if (Math.abs(Fy) > fyMax) Fy = Math.sign(Fy) * fyMax;
        w.sliding = false;
        w.slipRatio = 0;
        const overPeak = Math.abs(alpha) > this.latPeak * 1.05 && vPlanar > 3;
        w.skid = overPeak ? Math.abs(vy) * clamp((Math.abs(alpha) - this.latPeak) * 6, 0, 1) : 0;
      } else {
        // sliding: combined slip vector, force falls off past peak
        const vs = om1 * R - vx;
        const den = Math.max(absVx, 1.0);
        const kappa = vs / den;
        const a = kappa / KAPPA_PEAK;
        const b = -(vy / den) / Math.tan(this.latPeak);
        const s = Math.hypot(a, b) || 1;
        const sat = surf.rough > 0.2 ? 0.86 : 0.72;
        const curve = s <= 1 ? 1 : sat + (1 - sat) * Math.exp(-(s - 1) * 0.35);
        const Fmag = Fmax * curve;
        Fx = (Fmag * a) / s;
        if (Math.abs(Fx) > Math.abs(FxReq)) Fx = FxReq;
        Fy = (Fmag * b) / s;
        w.sliding = true;
        w.slipRatio = clamp(kappa, -1, 5);
        w.skid = Math.hypot(vs, vy);
      }
      w.slipAngle = alpha;

      // ABS: release brake on lockup, recover otherwise
      if (absOn && c.brake > 0) {
        if ((w.sliding && w.slipRatio < -0.12) || (lockedByBrake && absVx > 2)) w.absFactor = Math.max(0.15, w.absFactor * 0.6);
        else w.absFactor = Math.min(1, w.absFactor + dt * 6);
      } else w.absFactor = 1;

      // integrate wheel spin with the reaction torque of the tire force
      w.omega = om1 - (Fx * R * dt) / I;
      w.spin += w.omega * dt;
      w.Fx = Fx;
      w.Fy = Fy;

      _F.copy(_fw).multiplyScalar(Fx).addScaledVector(_side, Fy);
      this._accum(_F, _P);
    }

    // ---------------- aerodynamics ----------------
    const aero = def.aero;
    if (spd > 0.5) {
      _F.copy(_lv).multiplyScalar(-0.5 * RHO * aero.cdA * spd);
      this._accum(_F, _com);
      const q = 0.5 * RHO * vLong * vLong;
      if (aero.clF > 0) {
        _tmp.set(0, def.cgHeight, this.zf).applyQuaternion(_q).add(_pos);
        _F.copy(_up).multiplyScalar(-q * aero.clF);
        this._accum(_F, _tmp);
      }
      if (aero.clR > 0) {
        _tmp.set(0, def.cgHeight, this.zr).applyQuaternion(_q).add(_pos);
        _F.copy(_up).multiplyScalar(-q * aero.clR);
        this._accum(_F, _tmp);
      }
    }

    body.applyImpulse({ x: _Ftot.x * dt, y: _Ftot.y * dt, z: _Ftot.z * dt }, true);
    body.applyTorqueImpulse({ x: _Ttot.x * dt, y: _Ttot.y * dt, z: _Ttot.z * dt }, true);

    // telemetry
    this.accel.subVectors(_lv, this._prevVel).divideScalar(dt);
    this._prevVel.copy(_lv);
    this.gForce.long = lerp(this.gForce.long, this.accel.dot(_fwd) / G, 0.05);
    this.gForce.lat = lerp(this.gForce.lat, this.accel.dot(_left) / G, 0.05);
  }

  _accum(F, point) {
    _Ftot.add(F);
    _r.subVectors(point, _com);
    _tmp.crossVectors(_r, F);
    _Ttot.add(_tmp);
  }

  _escThrottle() {
    return this.escActive ? 0.5 : 1;
  }

  /** Electronic stability control: brake individual wheels to correct yaw error. */
  _escBrake(dt, delta, vLong, spd) {
    const out = [0, 0, 0, 0];
    this.escActive = false;
    if (!this.assists.esc || spd < 8 || vLong < 0) return out;
    const wb = this.zf - this.zr;
    let rExp = (vLong * Math.tan(delta)) / wb;
    const rMax = (0.95 * G) / Math.max(spd, 1);
    rExp = clamp(rExp, -rMax, rMax);
    const err = this.yawRate - rExp;
    if (Math.abs(err) < 0.1) return out;
    this.escActive = true;
    const amt = clamp((Math.abs(err) - 0.1) * 5000, 0, this.def.brakes.front * 0.7);
    if (Math.abs(this.yawRate) > Math.abs(rExp)) {
      // oversteer: brake outer front. yawRate>0 => turning left => outer = right front (index 1)
      out[this.yawRate > 0 ? 1 : 0] = amt;
    } else {
      // understeer: brake inner rear
      out[rExp > 0 ? 2 : 3] = amt * 0.6;
    }
    return out;
  }

  /** Wheel center in body-local space (for visuals). */
  wheelLocalCenter(w, target) {
    return target.set(w.attach.x, w.attach.y - w.offset, w.attach.z);
  }

  dispose() {
    for (const c of this.colliders) this.pw.unregister(c);
    this.pw.world.removeRigidBody(this.body);
  }
}
