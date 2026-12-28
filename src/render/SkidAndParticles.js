import * as THREE from 'three';
import { clamp } from '../utils/math.js';

/**
 * Pooled GPU Tire Skidmarks & Tire Smoke / Gravel Dust / Rain Spray particle system.
 * Zero per-frame object allocations.
 */
export class SkidAndParticles {
  constructor(scene) {
    this.scene = scene;

    // 1. Ring-buffered quad strip mesh for persistent asphalt tire skidmarks (up to 900 quad segments)
    this.maxSkids = 900;
    this.skidCursor = 0;
    const skidPos = new Float32Array(this.maxSkids * 4 * 3);
    const skidIdx = new Uint16Array(this.maxSkids * 6);
    for (let i = 0; i < this.maxSkids; i++) {
      const v = i * 4;
      const k = i * 6;
      skidIdx[k] = v;
      skidIdx[k + 1] = v + 1;
      skidIdx[k + 2] = v + 2;
      skidIdx[k + 3] = v + 1;
      skidIdx[k + 4] = v + 3;
      skidIdx[k + 5] = v + 2;
    }
    this.skidGeom = new THREE.BufferGeometry();
    this.skidGeom.setAttribute('position', new THREE.BufferAttribute(skidPos, 3));
    this.skidGeom.setIndex(new THREE.BufferAttribute(skidIdx, 1));
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x0d0e11,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.skidMesh = new THREE.Mesh(this.skidGeom, skidMat);
    this.skidMesh.frustumCulled = false;
    scene.add(this.skidMesh);

    this._lastWheelPts = [null, null, null, null];

    // 2. Pooled Smoke / Dust / Water Spray / Radiator Steam soft radial cloud sprites (160 billboarded puffs)
    this.maxPuffs = 160;
    this.puffCursor = 0;
    this.puffs = [];
    const puffCanvas = document.createElement('canvas');
    puffCanvas.width = 64;
    puffCanvas.height = 64;
    const pctx = puffCanvas.getContext('2d');
    const grad = pctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.65)');
    grad.addColorStop(0.42, 'rgba(245,248,252,0.32)');
    grad.addColorStop(0.75, 'rgba(235,240,246,0.09)');
    grad.addColorStop(1.0, 'rgba(235,240,246,0.0)');
    pctx.fillStyle = grad;
    pctx.fillRect(0, 0, 64, 64);
    const puffTex = new THREE.CanvasTexture(puffCanvas);

    for (let i = 0; i < this.maxPuffs; i++) {
      const mat = new THREE.SpriteMaterial({
        map: puffTex,
        color: 0xd8dde4,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Sprite(mat);
      mesh.visible = false;
      scene.add(mesh);
      this.puffs.push({ mesh, age: 99, maxAge: 1, vx: 0, vy: 0, vz: 0, startScale: 1 });
    }
    this._emitTimer = 0;
  }

  update(dt, playerVehicle, wetness = 0) {
    if (!playerVehicle) return;
    const phys = playerVehicle.physics;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(phys.quaternion);
    this._emitTimer -= dt;
    let shouldEmitPuff = false;
    if (this._emitTimer <= 0) {
      this._emitTimer = 0.032;
      shouldEmitPuff = true;
    }

    let skidDirty = false;
    const arr = this.skidGeom.attributes.position.array;

    for (let i = 0; i < 4; i++) {
      const w = phys.wheels[i];
      const paved = w.surface === 'asphalt' || w.surface === 'concrete';
      const skiddingOnPaved = w.grounded && paved && w.skid > 2.4 && wetness < 0.75;

      if (skiddingOnPaved) {
        const halfW = w.width * 0.46;
        const pL = new THREE.Vector3().copy(w.hitPoint).addScaledVector(right, -halfW);
        const pR = new THREE.Vector3().copy(w.hitPoint).addScaledVector(right, halfW);
        pL.y += 0.025;
        pR.y += 0.025;

        const prev = this._lastWheelPts[i];
        if (prev && prev.pL.distanceTo(pL) > 0.18 && prev.pL.distanceTo(pL) < 3.5) {
          const base = this.skidCursor * 12;
          arr[base] = prev.pL.x;
          arr[base + 1] = prev.pL.y;
          arr[base + 2] = prev.pL.z;
          arr[base + 3] = prev.pR.x;
          arr[base + 4] = prev.pR.y;
          arr[base + 5] = prev.pR.z;
          arr[base + 6] = pL.x;
          arr[base + 7] = pL.y;
          arr[base + 8] = pL.z;
          arr[base + 9] = pR.x;
          arr[base + 10] = pR.y;
          arr[base + 11] = pR.z;
          this.skidCursor = (this.skidCursor + 1) % this.maxSkids;
          skidDirty = true;
          this._lastWheelPts[i] = { pL, pR };
        } else if (!prev || prev.pL.distanceTo(pL) >= 3.5) {
          this._lastWheelPts[i] = { pL, pR };
        }
      } else {
        this._lastWheelPts[i] = null;
      }

      // Smoke (asphalt drift), Dust (gravel/dirt/sand/grass), or Water Spray (wet road at speed)
      if (shouldEmitPuff && w.grounded) {
        const offroad = !paved && phys.speedAbs > 5.5;
        const wetSpray = paved && wetness > 0.4 && phys.speedAbs > 10;
        const tireSmoke = paved && w.skid > 3.5 && wetness < 0.5;

        if (tireSmoke || offroad || wetSpray) {
          const col = offroad
            ? w.surface === 'grass'
              ? 0x7c6d52
              : 0xa68e6e
            : wetSpray
              ? 0xd6e6f5
              : 0xe6ebf0;
          const alpha = tireSmoke ? clamp(w.skid * 0.04, 0.12, 0.42) : wetSpray ? 0.2 : 0.26;
          this._spawnPuff(w.hitPoint, phys.velocity, col, alpha);
        }
      }
    }

    if (skidDirty) this.skidGeom.attributes.position.needsUpdate = true;

    // Advance live puffs
    for (const p of this.puffs) {
      if (!p.mesh.visible) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(p.startScale * (1 + t * 2.8));
      p.mesh.material.opacity = p.maxAlpha * (1 - t) * (1 - t);
    }
  }

  _spawnPuff(pt, vel, colorHex, maxAlpha) {
    const p = this.puffs[this.puffCursor];
    this.puffCursor = (this.puffCursor + 1) % this.maxPuffs;
    p.age = 0;
    p.maxAge = 0.55 + Math.random() * 0.4;
    p.maxAlpha = maxAlpha;
    p.startScale = 0.65 + Math.random() * 0.45;
    p.vx = vel.x * 0.18 + (Math.random() - 0.5) * 1.6;
    p.vy = 0.9 + Math.random() * 1.1;
    p.vz = vel.z * 0.18 + (Math.random() - 0.5) * 1.6;
    p.mesh.position.set(pt.x, pt.y + 0.18, pt.z);
    p.mesh.scale.setScalar(p.startScale);
    p.mesh.material.color.setHex(colorHex);
    p.mesh.material.opacity = maxAlpha;
    p.mesh.visible = true;
  }
}
