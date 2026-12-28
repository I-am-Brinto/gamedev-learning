import { clamp } from '../utils/math.js';

/**
 * Player vehicle input controller supporting Keyboard (WASD + Arrows + action hotkeys)
 * and the browser Gamepad API (analog triggers & left thumbstick + buttons).
 *
 * Implements smart brake/reverse in Automatic mode (S brakes while moving forward, shifts to
 * Reverse once stopped; W brakes while rolling backward, shifts to 1st once stopped) and direct
 * pedal control in Manual mode.
 */
export class VehicleController {
  constructor() {
    this.keys = new Set();
    this.actions = {
      onCameraCycle: null,
      onReset: null,
      onToggleTransmission: null,
      onToggleHeadlights: null,
      onIndicatorLeft: null,
      onIndicatorRight: null,
      onIndicatorHazard: null,
      onShiftUp: null,
      onShiftDown: null,
      onPause: null,
      onGarage: null,
    };
    this.enabled = true;
    this._prevPadButtons = [];
    this._throttleSmooth = 0;
    this._brakeSmooth = 0;

    this._onKeyDown = (e) => {
      if (!this.enabled && e.code !== 'Escape') return;
      // Ignore typing in inputs if any
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;

      const firstPress = !this.keys.has(e.code);
      this.keys.add(e.code);

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }

      if (!firstPress) return;
      switch (e.code) {
        case 'KeyC':
          this.actions.onCameraCycle?.();
          break;
        case 'KeyR':
          this.actions.onReset?.();
          break;
        case 'KeyM':
          this.actions.onToggleTransmission?.();
          break;
        case 'KeyL':
          this.actions.onToggleHeadlights?.();
          break;
        case 'KeyQ':
        case 'BracketLeft':
          this.actions.onIndicatorLeft?.();
          break;
        case 'BracketRight':
        case 'Period':
          this.actions.onIndicatorRight?.();
          break;
        case 'KeyH':
          this.actions.onIndicatorHazard?.();
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.actions.onShiftUp?.();
          break;
        case 'ControlLeft':
        case 'ControlRight':
          e.preventDefault();
          this.actions.onShiftDown?.();
          break;
        case 'KeyG':
          this.actions.onGarage?.();
          break;
        case 'Escape':
          this.actions.onPause?.();
          break;
      }
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this._onBlur = () => {
      this.keys.clear();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  isDown(...codes) {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  _readGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const deadzone = (v, dz = 0.12) => (Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz) / (1 - dz));
      const steer = deadzone(pad.axes[0] || 0);
      const rt = pad.buttons[7] ? pad.buttons[7].value : 0; // Right trigger: accelerate
      const lt = pad.buttons[6] ? pad.buttons[6].value : 0; // Left trigger: brake/reverse
      const hb = pad.buttons[0]?.pressed ? 1 : 0; // A / Cross: handbrake

      // Edge-triggered buttons
      const pressedOnce = (idx) => {
        const now = !!pad.buttons[idx]?.pressed;
        const was = !!this._prevPadButtons[idx];
        this._prevPadButtons[idx] = now;
        return now && !was;
      };
      if (pressedOnce(5)) this.actions.onShiftUp?.(); // RB
      if (pressedOnce(4)) this.actions.onShiftDown?.(); // LB
      if (pressedOnce(3)) this.actions.onCameraCycle?.(); // Y / Triangle
      if (pressedOnce(2)) this.actions.onToggleHeadlights?.(); // X / Square
      if (pressedOnce(1)) this.actions.onReset?.(); // B / Circle
      if (pressedOnce(9)) this.actions.onPause?.(); // Start

      if (Math.abs(steer) > 0 || rt > 0.02 || lt > 0.02 || hb > 0) {
        return { accel: rt, decel: lt, steer, handbrake: hb, active: true };
      }
      return { accel: 0, decel: 0, steer: 0, handbrake: 0, active: false };
    }
    return { accel: 0, decel: 0, steer: 0, handbrake: 0, active: false };
  }

  /**
   * Compute `{ throttle, brake, steer, handbrake }` for the given vehicle and timestep.
   */
  update(dt, vehicle) {
    if (!this.enabled || !vehicle) {
      return { throttle: 0, brake: 0.4, steer: 0, handbrake: 0 };
    }

    const kbAccel = this.isDown('KeyW', 'ArrowUp') ? 1 : 0;
    const kbDecel = this.isDown('KeyS', 'ArrowDown') ? 1 : 0;
    const kbLeft = this.isDown('KeyA', 'ArrowLeft') ? 1 : 0;
    const kbRight = this.isDown('KeyD', 'ArrowRight') ? 1 : 0;
    const kbHb = this.isDown('Space') ? 1 : 0;

    const pad = this._readGamepad();

    const rawAccel = Math.max(kbAccel, pad.accel);
    const rawDecel = Math.max(kbDecel, pad.decel);
    const steer = pad.active && Math.abs(pad.steer) > 0.01 ? pad.steer : kbRight - kbLeft;
    const handbrake = Math.max(kbHb, pad.handbrake);

    const dtn = vehicle.physics.drivetrain;
    const speed = vehicle.physics.speed; // m/s signed (+ forward)

    let throttle = 0;
    let brake = 0;

    if (dtn.mode === 'auto') {
      // Automatic smart reverse / forward switching
      if (dtn.gear >= 0) {
        if (rawDecel > 0.05 && rawAccel < 0.05) {
          if (speed > 1.1) {
            brake = rawDecel;
          } else {
            dtn.setGear(-1);
            throttle = rawDecel;
          }
        } else {
          if (dtn.gear === 0 && rawAccel > 0.05) dtn.setGear(1);
          throttle = rawAccel;
          brake = rawDecel;
        }
      } else {
        // Currently in Reverse (-1)
        if (rawAccel > 0.05 && rawDecel < 0.05) {
          if (speed < -1.1) {
            brake = rawAccel;
          } else {
            dtn.setGear(1);
            throttle = rawAccel;
          }
        } else {
          throttle = rawDecel; // S drives backward in Reverse
          brake = rawAccel;
        }
      }
    } else {
      // Manual mode: W is always throttle, S is always footbrake; Shift/Ctrl selects R, N, 1..n
      throttle = rawAccel;
      brake = rawDecel;
    }

    // Smooth keyboard pedal onset slightly for progressive weight transfer (analog gamepad stays direct)
    const rateUp = pad.active ? 22 : 11;
    const rateDown = 18;
    this._throttleSmooth += clamp(throttle - this._throttleSmooth, -rateDown * dt, rateUp * dt);
    this._brakeSmooth += clamp(brake - this._brakeSmooth, -rateDown * dt, rateUp * dt);

    return {
      throttle: clamp(this._throttleSmooth, 0, 1),
      brake: clamp(this._brakeSmooth, 0, 1),
      steer: clamp(steer, -1, 1),
      handbrake: clamp(handbrake, 0, 1),
    };
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
