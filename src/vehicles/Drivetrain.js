import { clamp, lerp, monoCubic } from '../utils/math.js';

const RPM2RAD = Math.PI / 30;
const RAD2RPM = 30 / Math.PI;

/**
 * Engine + clutch + gearbox simulation.
 * - Engine torque from an interpolated dyno curve, engine braking when off-throttle.
 * - Automatic clutch with slip phase for launches (prevents stalling, transmits engine torque while slipping).
 * - Automatic or manual (sequential) gear selection, shift time with torque cut, rev limiter.
 * gear: -1 = reverse, 0 = neutral, 1..n forward.
 */
export class Drivetrain {
  constructor(def) {
    this.def = def;
    this.engine = def.engine;
    this.gearbox = def.gearbox;
    this.torqueCurve = monoCubic(def.engine.torque);
    this.maxTorque = Math.max(...def.engine.torque.map((k) => k[1]));
    this.nGears = def.gearbox.ratios.length;
    this.mode = 'auto'; // 'auto' | 'manual'
    this.gear = 1;
    this.targetGear = 1;
    this.rpm = def.engine.idle;
    this.shiftTimer = 0;
    this.shiftCooldown = 0;
    this.limiterCut = 0;
    this.clutch = 1; // 1 = engaged
    this.clutchSlipping = false;
    this.throttle = 0;
    this.engineTorque = 0; // current engine output torque (Nm, crank)
    this.load = 0; // 0..1 engine load for audio
    this.powerMul = 1; // damage / overheating multiplier
    this.running = true;
    this.lastShift = { time: 0, up: true };
    this.boost = 0; // turbo spool 0..1
    this.onShift = null; // callback(gear, up)
  }

  ratio(gear = this.gear) {
    if (gear === 0) return 0;
    if (gear < 0) return -this.gearbox.reverse * this.gearbox.final;
    return this.gearbox.ratios[gear - 1] * this.gearbox.final;
  }

  engineTorqueAt(rpm, throttle) {
    const r = clamp(rpm, this.engine.torque[0][0], this.engine.limiter + 200);
    let t = this.torqueCurve(r);
    if (this.engine.turbo) t *= lerp(0.72, 1.0, this.boost);
    const drag = -this.engine.friction * (0.3 + 0.7 * (rpm / this.engine.redline));
    return throttle * t * this.powerMul + (1 - throttle) * drag;
  }

  requestShift(dir) {
    if (this.shiftTimer > 0) return false;
    const next = clamp(this.gear + dir, -1, this.nGears);
    if (next === this.gear) return false;
    this.beginShift(next);
    return true;
  }

  setGear(g) {
    this.gear = g;
    this.targetGear = g;
    this.shiftTimer = 0;
  }

  beginShift(next) {
    this.targetGear = next;
    this.shiftTimer = next === 0 || this.gear === 0 ? 0.05 : this.gearbox.shiftTime;
    this.shiftCooldown = 0.6 + this.gearbox.shiftTime;
    const up = next > this.gear;
    this.lastShift = { up, from: this.gear, to: next };
    if (this.onShift) this.onShift(next, up);
  }

  /**
   * @param dt timestep
   * @param throttle 0..1 effective throttle (after TCS/ESC)
   * @param wheelOmega average angular speed of driven wheels (rad/s, signed)
   * @param speed signed longitudinal vehicle speed (m/s)
   * @param slipping true if driven wheels are spinning (blocks auto upshift)
   * @param braking true if brakes applied
   * @param driverThrottle 0..1 raw driver pedal input for shift scheduling
   * @returns {{ torque:number, inertia:number, locked:boolean }} total torque at driven wheels and reflected inertia
   */
  update(dt, throttle, wheelOmega, speed, slipping, braking, driverThrottle = throttle) {
    const e = this.engine;
    this.throttle = throttle;
    if (!this.running) {
      throttle = 0;
      driverThrottle = 0;
    }

    // turbo spool
    if (e.turbo) {
      const target = throttle > 0.3 ? clamp((this.rpm - e.idle * 1.4) / (e.redline * 0.45), 0, 1) * throttle : 0;
      this.boost += (target - this.boost) * clamp(dt * (target > this.boost ? 2.2 : 5), 0, 1);
    }

    // shifting
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) {
        this.gear = this.targetGear;
        this.shiftTimer = 0;
      }
    }

    // automatic gear selection (uses raw driver pedal so TCS cuts don't cause gear hunting)
    if (this.mode === 'auto' && this.shiftTimer <= 0 && this.gear >= 1) {
      const wheelRpmInGear = (g) => Math.abs(wheelOmega * this.ratio(g)) * RAD2RPM;
      const cur = wheelRpmInGear(this.gear);
      const upRpm = lerp(0.58, 0.94, driverThrottle) * e.redline;
      const downRpm = lerp(0.28, 0.48, driverThrottle) * e.redline;
      if (this.shiftCooldown <= 0) {
        if (cur > upRpm && this.gear < this.nGears && !slipping && driverThrottle > 0.05) {
          this.beginShift(this.gear + 1);
        } else if (cur > e.redline * 0.985 && this.gear < this.nGears) {
          this.beginShift(this.gear + 1);
        } else if (this.gear > 1 && cur < downRpm && wheelRpmInGear(this.gear - 1) < e.redline * 0.85) {
          this.beginShift(this.gear - 1);
        } else if (this.gear > 1 && driverThrottle > 0.92 && cur < e.redline * 0.54 && wheelRpmInGear(this.gear - 1) < e.redline * 0.82) {
          this.beginShift(this.gear - 1); // kickdown
        }
      }
      // always drop to 1st when nearly stopped
      if (Math.abs(speed) < 1.5 && this.gear > 1 && this.shiftTimer <= 0) this.setGear(1);
    }

    const ratio = this.ratio(this.gear);
    const shifting = this.shiftTimer > 0;
    const wheelSideRpm = Math.abs(wheelOmega * ratio) * RAD2RPM; // engine rpm implied by wheels
    let torqueAtWheels = 0;
    let inertia = 0;
    let locked = false;

    if (this.gear === 0 || shifting || ratio === 0) {
      // free revving engine (neutral or clutch disengaged during shift)
      let target = e.idle + throttle * (e.limiter - e.idle);
      if (shifting && this.gear !== 0) {
        const nextRpm = Math.abs(wheelOmega * this.ratio(this.targetGear)) * RAD2RPM;
        target = Math.max(e.idle, nextRpm);
      }
      const rate = target > this.rpm ? 6 + 6 * throttle : 5;
      this.rpm += (target - this.rpm) * clamp(dt * rate, 0, 1);
      this.engineTorque = this.engineTorqueAt(this.rpm, throttle);
      this.clutch = 0;
      this.clutchSlipping = false;
    } else if (wheelSideRpm < e.idle * 1.02 && !braking) {
      // launch / creep: clutch slipping. Engine held near launch RPM, transmits torque.
      this.clutchSlipping = true;
      const launch = this.gearbox.launchRPM || e.idle * 3;
      const target = Math.max(wheelSideRpm, e.idle + throttle * (launch - e.idle));
      this.rpm += (target - this.rpm) * clamp(dt * 8, 0, 1);
      let t = this.engineTorqueAt(this.rpm, Math.max(throttle, 0)) ;
      const engage = clamp(throttle * 1.6, 0, 1);
      if (throttle < 0.02) {
        // creep torque (torque converter / clutch bite) in automatic mode
        t = this.mode === 'auto' ? this.maxTorque * 0.09 : 0;
        this.clutch = this.mode === 'auto' ? 0.15 : 0;
      } else {
        t = Math.max(0, t) * engage;
        this.clutch = engage;
      }
      this.engineTorque = t;
      torqueAtWheels = t * ratio * this.gearbox.efficiency;
      inertia = e.inertia * ratio * ratio * this.clutch * 0.5;
    } else if (wheelSideRpm < e.idle * 1.02 && braking) {
      // braking near standstill: clutch open, engine idles
      this.clutchSlipping = false;
      this.clutch = 0;
      this.rpm += (e.idle - this.rpm) * clamp(dt * 5, 0, 1);
      this.engineTorque = 0;
    } else {
      // clutch locked: engine rigidly coupled to driven wheels
      locked = true;
      this.clutch = 1;
      this.clutchSlipping = false;
      this.rpm = wheelSideRpm;
      let thr = throttle;
      if (this.limiterCut > 0) {
        this.limiterCut -= dt;
        thr = 0;
      } else if (this.rpm >= e.limiter) {
        this.limiterCut = 0.06;
        thr = 0;
      }
      this.engineTorque = this.engineTorqueAt(this.rpm, thr);
      torqueAtWheels = this.engineTorque * ratio * (this.engineTorque > 0 ? this.gearbox.efficiency : 1);
      inertia = e.inertia * ratio * ratio;
    }

    this.rpm = clamp(this.rpm, this.running ? e.idle * 0.92 : 0, e.limiter + 250);
    this.load = clamp(this.engineTorque / this.maxTorque, -0.3, 1);
    return { torque: torqueAtWheels, inertia, locked };
  }

  get rpmNorm() {
    return this.rpm / this.engine.redline;
  }

  get gearLabel() {
    if (this.gear < 0) return 'R';
    if (this.gear === 0) return 'N';
    return String(this.gear);
  }

  static rpmFromOmega(w) {
    return w * RAD2RPM;
  }
  static omegaFromRpm(r) {
    return r * RPM2RAD;
  }
}
