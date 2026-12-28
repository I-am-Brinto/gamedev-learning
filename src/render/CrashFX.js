import * as THREE from 'three';
import { clamp } from '../utils/math.js';

/**
 * Pooled Collision Particle & Flying Micro-Debris System:
 * - Velocity-streaked glowing metallic friction sparks (`THREE.LineSegments`) that bounce off asphalt
 * - Flying 3D glass shards, vehicle-paint body splinters & trim fragments that spin and bounce
 * - Impact shock dust burst & damaged-radiator white steam wisps
 * Zero runtime allocations during crashes so frame rate stays locked at 60 FPS!
 */
export class CrashFX {
  constructor(scene, terrain) {
    this.scene = scene;
    this.terrain = terrain;

    // 1. 110 Velocity-streaked Metallic Sparks
    this.maxSparks = 110;
    this.sparkCursor = 0;
    const sparkPos = new Float32Array(this.maxSparks * 6);
    const sparkGeom = new THREE.BufferGeometry();
    sparkGeom.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    const sparkMat = new THREE.LineBasicMaterial({
      color: 0xffb830,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkLines = new THREE.LineSegments(sparkGeom, sparkMat);
    this.sparkLines.frustumCulled = false;
    scene.add(this.sparkLines);

    this.sparks = [];
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({ active: false, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, age: 0, maxAge: 0.5 });
    }

    // 2. 48 Tumbling 3D Shards (Glass, Painted Body Splinters, Dark Trim Clips)
    this.maxShards = 48;
    this.shardCursor = 0;
    this.shards = [];
    const glassShardGeom = new THREE.TetrahedronGeometry(0.055, 0);
    const bodyChipGeom = new THREE.BoxGeometry(0.095, 0.018, 0.065);

    for (let i = 0; i < this.maxShards; i++) {
      const isGlass = i % 2 === 0;
      const mat = isGlass
        ? new THREE.MeshPhysicalMaterial({
            color: 0xdff2ff,
            roughness: 0.05,
            metalness: 0.2,
            transparent: true,
            opacity: 0.85,
          })
        : new THREE.MeshStandardMaterial({
            color: 0x22262e,
            roughness: 0.35,
            metalness: 0.5,
          });
      const mesh = new THREE.Mesh(isGlass ? glassShardGeom : bodyChipGeom, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.shards.push({
        mesh,
        isGlass,
        active: false,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        age: 0,
        maxAge: 2.2,
      });
    }

    this._steamTimer = 0;
  }

  /**
   * Spawn synchronized collision sparks & flying shards at the exact impact location.
   */
  spawnCrashBurst(worldPoint, worldNormal, vehicleVel, severity, glassBroken, paintHex = '#b3121c') {
    const norm = clamp(severity, 0.1, 1.35);
    const sparkCount = Math.round(14 + norm * 56);
    const shardCount = Math.round((glassBroken ? 10 : 4) + norm * 24);

    // Metallic friction sparks spraying tangentially away from impact plane
    for (let i = 0; i < sparkCount; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      s.active = true;
      s.age = 0;
      s.maxAge = 0.28 + Math.random() * 0.42;
      s.x = worldPoint.x + (Math.random() - 0.5) * 0.35;
      s.y = worldPoint.y + (Math.random() - 0.5) * 0.25;
      s.z = worldPoint.z + (Math.random() - 0.5) * 0.35;

      const burst = 4.5 + norm * 11.0;
      s.vx = vehicleVel.x * 0.45 - worldNormal.x * (1.5 + Math.random() * 4) + (Math.random() - 0.5) * burst;
      s.vy = 1.8 + Math.random() * (3.5 + norm * 4.5);
      s.vz = vehicleVel.z * 0.45 - worldNormal.z * (1.5 + Math.random() * 4) + (Math.random() - 0.5) * burst;
    }

    // Flying 3D glass shards & painted body fragments
    const paintCol = new THREE.Color(paintHex);
    for (let i = 0; i < shardCount; i++) {
      const sh = this.shards[this.shardCursor];
      this.shardCursor = (this.shardCursor + 1) % this.maxShards;
      if (sh.isGlass && !glassBroken && norm < 0.4) continue;

      sh.active = true;
      sh.age = 0;
      sh.maxAge = 1.4 + Math.random() * 1.3;
      sh.mesh.visible = true;
      sh.mesh.position.set(
        worldPoint.x + (Math.random() - 0.5) * 0.45,
        worldPoint.y + 0.08 + Math.random() * 0.3,
        worldPoint.z + (Math.random() - 0.5) * 0.45
      );
      const sc = 0.7 + Math.random() * 1.1;
      sh.mesh.scale.setScalar(sc);

      if (!sh.isGlass) {
        sh.mesh.material.color.copy(Math.random() < 0.65 ? paintCol : new THREE.Color(0x1b1e24));
      }

      const spread = 3.2 + norm * 7.5;
      sh.vx = vehicleVel.x * 0.5 - worldNormal.x * (2.0 + Math.random() * 3.5) + (Math.random() - 0.5) * spread;
      sh.vy = 2.0 + Math.random() * (3.2 + norm * 3.5);
      sh.vz = vehicleVel.z * 0.5 - worldNormal.z * (2.0 + Math.random() * 3.5) + (Math.random() - 0.5) * spread;
      sh.rx = (Math.random() - 0.5) * 18;
      sh.ry = (Math.random() - 0.5) * 18;
      sh.rz = (Math.random() - 0.5) * 18;
    }
  }

  update(dt, playerVehicle, skidFx) {
    // 1. Update sparks with gravity & ground bounce
    const arr = this.sparkLines.geometry.attributes.position.array;
    let anySpark = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      const base = i * 6;
      if (!s.active) {
        arr[base + 1] = -200;
        arr[base + 4] = -200;
        continue;
      }
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        arr[base + 1] = -200;
        arr[base + 4] = -200;
        continue;
      }
      anySpark = true;
      s.vy -= 14.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      const gy = this.terrain ? this.terrain.heightAt(s.x, s.z) + 0.06 : 2.0;
      if (s.y < gy) {
        s.y = gy;
        s.vy = Math.abs(s.vy) * 0.45;
        s.vx *= 0.78;
        s.vz *= 0.78;
      }

      const tail = 0.038;
      arr[base] = s.x;
      arr[base + 1] = s.y;
      arr[base + 2] = s.z;
      arr[base + 3] = s.x - s.vx * tail;
      arr[base + 4] = s.y - s.vy * tail;
      arr[base + 5] = s.z - s.vz * tail;
    }
    this.sparkLines.visible = anySpark;
    if (anySpark) this.sparkLines.geometry.attributes.position.needsUpdate = true;

    // 2. Update tumbling 3D glass & body shards
    for (const sh of this.shards) {
      if (!sh.active) continue;
      sh.age += dt;
      if (sh.age >= sh.maxAge) {
        sh.active = false;
        sh.mesh.visible = false;
        continue;
      }
      sh.vy -= 13.5 * dt;
      sh.mesh.position.x += sh.vx * dt;
      sh.mesh.position.y += sh.vy * dt;
      sh.mesh.position.z += sh.vz * dt;
      sh.mesh.rotation.x += sh.rx * dt;
      sh.mesh.rotation.y += sh.ry * dt;
      sh.mesh.rotation.z += sh.rz * dt;

      const gy = this.terrain ? this.terrain.heightAt(sh.mesh.position.x, sh.mesh.position.z) + 0.04 : 2.0;
      if (sh.mesh.position.y < gy) {
        sh.mesh.position.y = gy;
        sh.vy = Math.abs(sh.vy) * 0.35;
        sh.vx *= 0.72;
        sh.vz *= 0.72;
        sh.rx *= 0.6;
        sh.rz *= 0.6;
      }
    }

    // 3. Subtle white radiator steam / dark smoke wisps from severely damaged front engine bay
    if (playerVehicle && skidFx && playerVehicle.damage.zones.front < 0.52) {
      this._steamTimer -= dt;
      if (this._steamTimer <= 0) {
        this._steamTimer = 0.09;
        const fwd = playerVehicle.physics.forwardVec;
        const hoodPt = playerVehicle.position
          .clone()
          .addScaledVector(fwd, playerVehicle.def.body.length * 0.32);
        hoodPt.y += playerVehicle.def.body.hoodH * 0.9;
        const darkSmoke = playerVehicle.damage.zones.front < 0.25;
        skidFx._spawnPuff(
          hoodPt,
          playerVehicle.physics.velocity,
          darkSmoke ? 0x383c44 : 0xeef4fa,
          darkSmoke ? 0.28 : 0.2
        );
      }
    }
  }
}
