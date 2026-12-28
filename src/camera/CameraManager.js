import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '../utils/math.js';

export const CAMERA_MODES = [
  { id: 'chase', name: 'Third-Person Chase' },
  { id: 'chase_close', name: 'Close Chase' },
  { id: 'cockpit', name: 'First-Person Cockpit' },
  { id: 'hood', name: 'Hood Camera' },
  { id: 'bumper', name: 'Front Bumper' },
  { id: 'cinematic', name: 'Cinematic Camera' },
];

const _targetPos = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _lookAt = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _left = new THREE.Vector3();
const _shake = new THREE.Vector3();

/**
 * Multi-perspective camera controller with:
 * - 6 modes (Chase, Close Chase, Cockpit, Hood, Bumper, Cinematic)
 * - Smooth spring/damped chase follow & motion response to G-forces
 * - Dynamic speed-dependent FOV
 * - Speed-sensitive road micro-vibration + collision trauma shake
 * - Collision-aware raycast positioning against world obstacles
 * - Smooth camera transitions and mouse-drag free look
 */
export class CameraManager {
  constructor(camera, pw, domElement) {
    this.camera = camera;
    this.pw = pw;
    this.modeIndex = 0;
    this.mouseSensitivity = 1.0;

    this.currentPos = new THREE.Vector3(0, 3, -7);
    this.currentLook = new THREE.Vector3(0, 1, 5);
    this.followYaw = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.orbitIdleTimer = 3;

    this.trauma = 0; // 0..1 impact shake
    this.impactKick = new THREE.Vector3(); // directional 3D camera jolt on crash
    this._impactKickVel = new THREE.Vector3();
    this.transitionAlpha = 0; // smooth mode switch blend
    this._transFromPos = new THREE.Vector3();
    this._transFromQuat = new THREE.Quaternion();

    // Cinematic camera cut state
    this._cineTimer = 0;
    this._cineStyle = 0;
    this._cineAnchor = new THREE.Vector3();

    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    if (domElement) this._bindMouse(domElement);
  }

  _bindMouse(el) {
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      const sens = 0.0042 * this.mouseSensitivity;
      this.orbitYaw -= dx * sens;
      this.orbitPitch = clamp(this.orbitPitch + dy * sens, -0.35, 0.65);
      this.orbitIdleTimer = 0;
    });
    window.addEventListener('mouseup', () => {
      this._dragging = false;
    });
  }

  get mode() {
    return CAMERA_MODES[this.modeIndex];
  }

  setMode(index, snap = false) {
    const next = ((index % CAMERA_MODES.length) + CAMERA_MODES.length) % CAMERA_MODES.length;
    if (next === this.modeIndex && !snap) return;
    if (!snap) {
      this._transFromPos.copy(this.camera.position);
      this._transFromQuat.copy(this.camera.quaternion);
      this.transitionAlpha = 1.0;
    }
    this.modeIndex = next;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this._cineTimer = 0;
  }

  cycleMode() {
    this.setMode(this.modeIndex + 1, false);
    return this.mode;
  }

  addTrauma(amount) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Apply a directional physical camera jolt + structural ringing shake on collision. */
  addImpactImpulse(worldNormal, severity) {
    const s = clamp(severity, 0, 1.4);
    this.addTrauma(clamp(s * 0.9, 0.12, 1.0));
    if (worldNormal) {
      this._impactKickVel.addScaledVector(worldNormal, -s * 2.4);
      this._impactKickVel.y += s * 0.85;
    }
  }

  snapToVehicle(vehicle) {
    if (!vehicle) return;
    const p = vehicle.position;
    const f = vehicle.physics.forwardVec;
    this.followYaw = Math.atan2(f.x, f.z);
    this.currentPos.set(p.x - f.x * 6.5, p.y + 2.2, p.z - f.z * 6.5);
    this.currentLook.set(p.x + f.x * 4, p.y + 1.0, p.z + f.z * 4);
    this.transitionAlpha = 0;
  }

  update(dt, vehicle) {
    if (!vehicle) return;
    const phys = vehicle.physics;
    const b = vehicle.def.body;
    const pos = phys.position;
    const quat = phys.quaternion;
    _fwd.copy(phys.forwardVec);
    _up.copy(phys.upVec);
    _left.set(1, 0, 0).applyQuaternion(quat);

    const speedKmh = Math.abs(vehicle.speedKmh);
    const speedNorm = clamp(speedKmh / 280, 0, 1);

    // Return mouse orbit smoothly to center after user stops dragging
    if (!this._dragging) {
      this.orbitIdleTimer += dt;
      if (this.orbitIdleTimer > 1.6) {
        this.orbitYaw = damp(this.orbitYaw, 0, 3.2, dt);
        this.orbitPitch = damp(this.orbitPitch, 0, 3.2, dt);
      }
    }

    // Dynamic FOV: widens smoothly at high speed for visceral sense of velocity
    const baseFov = this.mode.id === 'cockpit' ? 66 : this.mode.id === 'cinematic' ? 50 : 60;
    const targetFov = baseFov + (this.mode.id === 'cinematic' ? 4 : speedNorm * 14);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = damp(this.camera.fov, targetFov, 5, dt);
      this.camera.updateProjectionMatrix();
    }

    // Speed-sensitive micro-vibration + directional impact jolt + structural trauma shake
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    // Damped spring return on directional impact kick
    this._impactKickVel.addScaledVector(this.impactKick, -85 * dt);
    this._impactKickVel.multiplyScalar(Math.exp(-11 * dt));
    this.impactKick.addScaledVector(this._impactKickVel, dt);
    if (this.impactKick.length() > 0.38) this.impactKick.setLength(0.38);

    const tNow = performance.now() * 0.001;
    const roadRough = phys.wheels.some((w) => w.grounded && w.surface !== 'asphalt' && w.surface !== 'concrete') ? 2.2 : 1.0;
    const vibAmp = speedNorm * speedNorm * 0.012 * roadRough + this.trauma * this.trauma * 0.16;
    _shake.set(
      Math.sin(tNow * 43.7) * vibAmp + this.impactKick.x,
      Math.cos(tNow * 57.1) * vibAmp * 0.85 + this.impactKick.y,
      Math.sin(tNow * 33.9) * vibAmp * 0.6 + this.impactKick.z
    );

    const id = this.mode.id;
    if (id === 'chase' || id === 'chase_close') {
      const close = id === 'chase_close';
      const baseDist = (close ? 4.3 : 6.1) + Math.max(0, b.length - 4.7) * 0.75;
      const baseHeight = (close ? 1.48 : 1.98) + Math.max(0, b.height - 1.35) * 0.7;

      // Follow velocity vector when moving fast, heading when slow/reversing
      const vel = phys.velocity;
      const planarSpd = Math.hypot(vel.x, vel.z);
      const targetYaw = planarSpd > 3.5 && phys.speed > -1
        ? Math.atan2(vel.x, vel.z)
        : Math.atan2(_fwd.x, _fwd.z);

      const yawDiff = wrapAngle(targetYaw - this.followYaw);
      this.followYaw += yawDiff * (1 - Math.exp(-(close ? 7.5 : 5.5) * dt));

      const totalYaw = this.followYaw + this.orbitYaw;
      const dist = baseDist + clamp(phys.gForce.long, -0.8, 1.0) * 0.38;
      const height = baseHeight + Math.sin(this.orbitPitch) * 2.4;
      const horizDist = dist * Math.cos(this.orbitPitch * 0.6);

      _desiredPos.set(
        pos.x - Math.sin(totalYaw) * horizDist,
        pos.y + height,
        pos.z - Math.cos(totalYaw) * horizDist
      );

      // Collision-aware camera raycast from vehicle roof center to desired camera position
      _targetPos.set(pos.x, pos.y + b.height * 0.82, pos.z);
      _rayDir.subVectors(_desiredPos, _targetPos);
      const rayLen = _rayDir.length();
      if (rayLen > 0.2) {
        _rayDir.divideScalar(rayLen);
        const hit = this.pw.castWorldRay(_targetPos, _rayDir, rayLen, phys.body);
        if (hit && hit.toi < rayLen) {
          const safeDist = Math.max(1.2, hit.toi - 0.32);
          _desiredPos.copy(_targetPos).addScaledVector(_rayDir, safeDist);
        }
      }

      const posLambda = close ? 18 : 13;
      this.currentPos.x = damp(this.currentPos.x, _desiredPos.x, posLambda, dt);
      this.currentPos.y = damp(this.currentPos.y, _desiredPos.y, posLambda * 0.85, dt);
      this.currentPos.z = damp(this.currentPos.z, _desiredPos.z, posLambda, dt);

      // When user orbits camera around vehicle, center lookAt directly on chassis so 360° inspection stays centered!
      const orbitBlend = clamp(Math.abs(this.orbitYaw) / 0.8, 0, 1);
      const aheadLook = lerp(close ? 3.4 : 2.9, 0.0, orbitBlend);
      _lookAt.set(
        pos.x + Math.sin(this.followYaw) * aheadLook,
        pos.y + b.height * (close ? 0.68 : 0.65),
        pos.z + Math.cos(this.followYaw) * aheadLook
      );
      this.currentLook.lerp(_lookAt, 1 - Math.exp(-18 * dt));

      this.camera.position.copy(this.currentPos).add(_shake);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.currentLook);
    } else if (id === 'cockpit' || id === 'hood' || id === 'bumper') {
      // Rigidly mounted to vehicle chassis with realistic G-force head lean
      if (id === 'cockpit' && vehicle.model.cockpit) {
        _desiredPos.copy(vehicle.model.cockpit.eyeLocal);
        // Subtle driver head G-force motion
        _desiredPos.x -= clamp(phys.gForce.lat * 0.035, -0.055, 0.055);
        _desiredPos.z -= clamp(phys.gForce.long * 0.03, -0.045, 0.045);
      } else if (id === 'hood') {
        _desiredPos.set(0, b.hoodH + 0.24, b.length * 0.12);
      } else {
        // Front bumper
        _desiredPos.set(0, b.clearance + 0.28, b.length * 0.51);
      }

      _desiredPos.applyQuaternion(quat).add(pos).add(_shake);
      this.camera.position.copy(_desiredPos);

      // Look forward along vehicle pitch/roll/yaw + mouse free-look
      const lookLocal = new THREE.Vector3(
        -Math.sin(this.orbitYaw) * 18,
        (id === 'cockpit' ? _desiredPos.y * 0 - 0.35 : -0.3) - Math.sin(this.orbitPitch) * 10,
        Math.cos(this.orbitYaw) * 18
      );
      _lookAt.copy(lookLocal).applyQuaternion(quat).add(_desiredPos);
      this.camera.up.copy(_up);
      this.camera.lookAt(_lookAt);
    } else if (id === 'cinematic') {
      this._cineTimer -= dt;
      if (this._cineTimer <= 0 || this._cineAnchor.distanceTo(pos) > 135) {
        this._cineStyle = (this._cineStyle + 1) % 3;
        this._cineTimer = 5.5;
        // Place roadside flyby camera ahead of vehicle
        const side = Math.random() > 0.5 ? 1 : -1;
        this._cineAnchor
          .copy(pos)
          .addScaledVector(_fwd, 38 + speedKmh * 0.32)
          .addScaledVector(_left, side * (6.5 + Math.random() * 5));
        this._cineAnchor.y = pos.y + 1.35 + Math.random() * 2.2;
      }

      if (this._cineStyle === 0) {
        // Roadside tripod tracking panning shot
        this.camera.position.copy(this._cineAnchor).addScaledVector(_shake, 0.4);
        this.camera.up.set(0, 1, 0);
        _lookAt.copy(pos).addScaledVector(_up, b.height * 0.55);
        this.camera.lookAt(_lookAt);
      } else if (this._cineStyle === 1) {
        // Low dramatic wheel-arch tracking rig
        _desiredPos.set(b.width * 0.85, b.clearance + 0.36, -b.length * 0.55).applyQuaternion(quat).add(pos);
        this.camera.position.lerp(_desiredPos, 1 - Math.exp(-10 * dt));
        this.camera.up.set(0, 1, 0);
        _lookAt.copy(pos).addScaledVector(_fwd, 6).addScaledVector(_up, 0.65);
        this.camera.lookAt(_lookAt);
      } else {
        // Sweeping helicopter orbit
        const a = tNow * 0.38;
        _desiredPos.set(pos.x + Math.cos(a) * 10.5, pos.y + 4.2, pos.z + Math.sin(a) * 10.5);
        this.camera.position.lerp(_desiredPos, 1 - Math.exp(-6 * dt));
        this.camera.up.set(0, 1, 0);
        _lookAt.copy(pos).addScaledVector(_up, 0.9);
        this.camera.lookAt(_lookAt);
      }
    }

    // Smooth transition interpolation when cycling cameras
    if (this.transitionAlpha > 0.001) {
      this.transitionAlpha = Math.max(0, this.transitionAlpha - dt * 4.2);
      const t = this.transitionAlpha * this.transitionAlpha;
      this.camera.position.lerp(this._transFromPos, t);
      this.camera.quaternion.slerp(this._transFromQuat, t);
    }
  }
}
