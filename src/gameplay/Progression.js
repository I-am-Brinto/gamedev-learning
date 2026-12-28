import { clamp } from '../utils/math.js';

/**
 * Tracks Free Roam skill chains (Drift combos, High-Speed streaks, Air Jumps),
 * cumulative driving statistics, and challenge rewards / vehicle unlock progression.
 */
export class ProgressionManager {
  constructor(saveSystem) {
    this.save = saveSystem;
    this.liveSkill = null; // { type: 'DRIFT' | 'HIGH SPEED' | 'AIR', points: number, timer: number }
    this.onToast = null; // (title, subtitle, accent) => void

    this._driftHold = 0;
    this._jumpStartPos = null;
    this._saveTimer = 10;
  }

  update(dt, vehicle) {
    if (!vehicle) return;
    const stats = this.save.progression.stats;
    const phys = vehicle.physics;
    const speedKmh = Math.abs(vehicle.speedKmh);

    // Cumulative driving stats
    stats.driveTimeSeconds += dt;
    stats.totalDistanceMeters += phys.speedAbs * dt;
    if (speedKmh > stats.topSpeedKmh) stats.topSpeedKmh = speedKmh;

    // 1. Live Drift Detection (body slip angle > 12° while moving > 32 km/h on ground)
    let drifting = false;
    if (phys.groundedCount >= 2 && speedKmh > 32 && phys.speed > 4) {
      const slipAngle = Math.abs(Math.atan2(phys.lateralSpeed, Math.abs(phys.speed)));
      if (slipAngle > 0.21 && slipAngle < 1.35) {
        drifting = true;
        this._driftHold += dt;
        if (this._driftHold > 0.25) {
          const pts = dt * speedKmh * slipAngle * 5.2;
          stats.totalDriftScore += pts;
          this._accumulateSkill('DRIFT', pts);
        }
      }
    }
    if (!drifting) this._driftHold = 0;

    // 2. Air / Jump Distance Tracking
    if (phys.groundedCount === 0 && phys.airTime > 0.22) {
      if (!this._jumpStartPos) this._jumpStartPos = vehicle.position.clone();
    } else if (this._jumpStartPos && phys.groundedCount >= 2) {
      const jumpDist = vehicle.position.distanceTo(this._jumpStartPos);
      this._jumpStartPos = null;
      if (jumpDist > 12) {
        if (jumpDist > (stats.LongestJumpMeters || 0)) stats.LongestJumpMeters = jumpDist;
        const reward = Math.round(jumpDist * 15);
        this.save.addCredits(reward);
        this.onToast?.(`GREAT JUMP • ${jumpDist.toFixed(1)} m`, `+${reward} CR`, '#00d2ff');
      }
    }

    // 3. Bank live skill chain when timer expires cleanly
    if (this.liveSkill) {
      this.liveSkill.timer -= dt;
      if (this.liveSkill.timer <= 0) {
        if (this.liveSkill.points >= 250) {
          const cr = Math.round(clamp(this.liveSkill.points * 0.35, 80, 3500));
          this.save.addCredits(cr);
          this.onToast?.(`${this.liveSkill.type} SKILL • ${Math.round(this.liveSkill.points)} PTS`, `+${cr} CR`, '#ff9d1c');
        }
        this.liveSkill = null;
      }
    }

    this._saveTimer -= dt;
    if (this._saveTimer <= 0) {
      this._saveTimer = 12;
      this.save.save();
    }
  }

  _accumulateSkill(type, pts) {
    if (!this.liveSkill || this.liveSkill.type !== type) {
      this.liveSkill = { type, points: pts, timer: 2.2 };
    } else {
      this.liveSkill.points += pts;
      this.liveSkill.timer = 2.2;
    }
  }

  onCollision(severity) {
    this.save.progression.stats.collisions++;
    // Hard crash breaks active drift chain!
    if (severity > 6 && this.liveSkill) {
      this.onToast?.('SKILL CHAIN BROKEN', 'Collision!', '#ff3b47');
      this.liveSkill = null;
    }
  }
}
