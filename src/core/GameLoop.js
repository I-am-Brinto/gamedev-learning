import { clamp, lerp } from '../utils/math.js';

/**
 * Fixed-timestep physics accumulator (120 Hz, max 5 substeps) decoupled from render frame rate,
 * with cinematic crash time-scale dilation (`timeScale`) and smoothed FPS / timing telemetry.
 */
export class GameLoop {
  constructor({ fixedStep = 1 / 120, maxSubSteps = 5, onFixedUpdate, onRender }) {
    this.fixedStep = fixedStep;
    this.maxSubSteps = maxSubSteps;
    this.onFixedUpdate = onFixedUpdate;
    this.onRender = onRender;

    this.running = false;
    this.paused = false;
    this.accumulator = 0;
    this.lastTime = 0;
    this._raf = 0;

    // Cinematic slow-motion state (updated in real unscaled seconds so it ALWAYS recovers smoothly!)
    this.timeScale = 1.0;
    this._slowMoMin = 1.0;
    this._slowMoHold = 0;
    this._slowMoRecover = 0;
    this._slowMoRecoverDur = 0.5;
    this._slowMoCooldown = 0;

    // Performance metrics
    this.fps = 60;
    this.frameTimeMs = 16.67;
    this.physicsTimeMs = 0;
    this._frames = 0;
    this._fpsWindowStart = 0;
  }

  /**
   * Trigger a brief cinematic slow-motion window on major high-energy collisions,
   * followed by a smooth ease-out recovery back to 1.0x gameplay speed.
   */
  triggerSlowMotion(minScale = 0.28, holdRealSec = 0.36, recoverRealSec = 0.55) {
    if (this._slowMoCooldown > 0) return false;
    this._slowMoMin = clamp(minScale, 0.18, 0.85);
    this.timeScale = this._slowMoMin;
    this._slowMoHold = holdRealSec;
    this._slowMoRecover = recoverRealSec;
    this._slowMoRecoverDur = Math.max(0.05, recoverRealSec);
    this._slowMoCooldown = 3.6;
    return true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this._fpsWindowStart = this.lastTime;
    const tick = (now) => {
      if (!this.running) return;
      this._raf = requestAnimationFrame(tick);

      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const frameMs = rawDt * 1000;
      this.frameTimeMs = this.frameTimeMs * 0.9 + Math.min(frameMs, 100) * 0.1;

      this._frames++;
      if (now - this._fpsWindowStart >= 400) {
        this.fps = (this._frames * 1000) / (now - this._fpsWindowStart);
        this._frames = 0;
        this._fpsWindowStart = now;
      }

      const realDt = Math.min(rawDt, 0.08);
      if (this._slowMoCooldown > 0) this._slowMoCooldown -= realDt;

      // Advance cinematic time-scale envelope using real wall-clock dt
      if (this._slowMoHold > 0) {
        this._slowMoHold -= realDt;
        this.timeScale = this._slowMoMin;
      } else if (this._slowMoRecover > 0) {
        this._slowMoRecover = Math.max(0, this._slowMoRecover - realDt);
        const progress = 1 - this._slowMoRecover / this._slowMoRecoverDur;
        const smooth = progress * progress * (3 - 2 * progress);
        this.timeScale = lerp(this._slowMoMin, 1.0, smooth);
      } else {
        this.timeScale = 1.0;
      }

      const simDt = realDt * this.timeScale;
      if (!this.paused) {
        this.accumulator += simDt;
        const maxAccum = this.fixedStep * this.maxSubSteps;
        if (this.accumulator > maxAccum) this.accumulator = maxAccum;

        const pStart = performance.now();
        let steps = 0;
        while (this.accumulator >= this.fixedStep && steps < this.maxSubSteps) {
          this.onFixedUpdate(this.fixedStep);
          this.accumulator -= this.fixedStep;
          steps++;
        }
        const pElapsed = performance.now() - pStart;
        if (steps > 0) this.physicsTimeMs = this.physicsTimeMs * 0.85 + pElapsed * 0.15;
      }

      this.onRender(simDt, this.accumulator / this.fixedStep, realDt);
    };
    this._raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
  }
}
