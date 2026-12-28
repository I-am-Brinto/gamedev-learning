import * as THREE from 'three';
import { GROUPS } from '../physics/PhysicsWorld.js';
import { createCrackedGlassTexture } from '../render/ProceduralTextures.js';
import { clamp, damp, hashPos } from '../utils/math.js';

const _invQ = new THREE.Quaternion();
const _localPt = new THREE.Vector3();
const _localDir = new THREE.Vector3();
const _v = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _worldQ = new THREE.Quaternion();

// Shared physical debris pool for detached mirrors, spoilers, bumpers, and hoods
const activeDebris = [];
const pendingDebris = [];
const MAX_DEBRIS = 20;

export function updateDebrisPool(dt, pw, scene) {
  // Safely instantiate queued Rapier debris bodies outside narrow-phase contact callbacks!
  while (pendingDebris.length > 0) {
    const job = pendingDebris.shift();
    if (activeDebris.length >= MAX_DEBRIS) {
      const oldest = activeDebris.shift();
      scene.remove(oldest.mesh);
      oldest.mesh.geometry.dispose();
      pw.unregister(oldest.collider);
      pw.world.removeRigidBody(oldest.body);
    }
    scene.add(job.mesh);
    const R = pw.RAPIER;
    const rbDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(job.pos.x, job.pos.y + 0.1, job.pos.z)
      .setRotation({ x: job.quat.x, y: job.quat.y, z: job.quat.z, w: job.quat.w })
      .setLinvel(job.linvel.x, job.linvel.y, job.linvel.z)
      .setAngvel(job.angvel.x, job.angvel.y, job.angvel.z)
      .setLinearDamping(0.25)
      .setAngularDamping(0.35);
    const body = pw.world.createRigidBody(rbDesc);
    const colDesc = R.ColliderDesc.cuboid(job.halfExtents.x, job.halfExtents.y, job.halfExtents.z)
      .setMass(10)
      .setFriction(0.55)
      .setRestitution(0.22)
      .setCollisionGroups(GROUPS.debris);
    const collider = pw.world.createCollider(colDesc, body);
    pw.register(collider, { kind: 'debris', surface: 'concrete' });
    activeDebris.push({ mesh: job.mesh, body, collider, age: 0, maxAge: 14 });
  }

  for (let i = activeDebris.length - 1; i >= 0; i--) {
    const d = activeDebris[i];
    d.age += dt;
    if (d.age > d.maxAge) {
      scene.remove(d.mesh);
      d.mesh.geometry.dispose();
      pw.unregister(d.collider);
      pw.world.removeRigidBody(d.body);
      activeDebris.splice(i, 1);
      continue;
    }
    const t = d.body.translation();
    const r = d.body.rotation();
    d.mesh.position.set(t.x, t.y, t.z);
    d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
  }
}

/**
 * Advanced Localized & Smoothly Animated 3D Vehicle Deformation System.
 *
 * Features:
 * - Calculates localized deformation from impact position, direction, collision angle, impulse,
 *   force, and closing velocity — NEVER shrinks or deforms the entire car uniformly.
 * - Smooth progressive vertex & panel bending animation (`update(dt)`): vertices buckle into
 *   their crumpled target pose with realistic elastic-plastic spring overshoot over ~160ms,
 *   clearly visible in both real-time and cinematic crash slow-motion!
 * - Angle-specific structural crumpling:
 *   * FRONTAL: bumper caves/tilts inward, hood accordion-folds upward in transverse waves & pops latch,
 *     grille bends inward, corner headlights crack/break, front fenders flare around wheel arches.
 *   * REAR: rear bumper compresses & unclips, trunk folds upward, rear LED taillights break, quarter panels crease.
 *   * SIDE: doors develop deep localized concave intrusion dents & bow slightly ajar, side mirrors bend or snap off
 *     into flying physical debris, side windows develop spiderweb cracks or shatter out.
 *   * WHEEL: suspension bends (static camber + toe misalignment + rolling rim wobble), steering pulls.
 * - 100% reversible back to factory pristine geometry in the Garage (`repair()`).
 */
export class VehicleDamage {
  constructor(vehicle) {
    this.vehicle = vehicle;
    this.def = vehicle.def;
    this.panels = vehicle.model.panels;
    this.snapshots = new Map();
    this.panelStress = new Map();
    this.detached = new Set();
    this.brokenLights = { l: false, r: false, tailL: false, tailR: false };
    this.windshieldCrack = 0;
    this.windowCracks = { window_l: 0, window_r: 0, window_rear: 0 };
    this.brokenWindows = new Set();

    this.zones = {
      front: 1,
      rear: 1,
      left: 1,
      right: 1,
      engine: 1,
      suspension: 1,
    };
    this.totalImpactEnergy = 0;
    this.lastImpactReport = null;
    this._cooldown = 0;
    this._animatingPanels = new Set();

    // Snapshot pristine factory vertex positions, colors, and transforms for every panel
    for (const [name, info] of Object.entries(this.panels)) {
      const geom = info.mesh.geometry;
      const pos = geom.attributes.position;
      const col = geom.attributes.color;
      geom.computeBoundingBox();
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      geom.boundingBox.getCenter(center);
      geom.boundingBox.getSize(size);
      this.snapshots.set(name, {
        origPos: new Float32Array(pos.array),
        targetPos: new Float32Array(pos.array),
        velPos: new Float32Array(pos.array.length), // spring-plastic buckling velocity
        origCol: col ? new Float32Array(col.array) : null,
        targetCol: col ? new Float32Array(col.array) : null,
        origPosition: info.mesh.position.clone(),
        origRotation: info.mesh.rotation.clone(),
        targetPosition: info.mesh.position.clone(),
        targetRotation: new THREE.Vector3(info.mesh.rotation.x, info.mesh.rotation.y, info.mesh.rotation.z),
        center,
        size,
        animTimeLeft: 0,
      });
      this.panelStress.set(name, 0);
    }
  }

  /**
   * Smoothly animate progressive vertex crumpling, paint scratch blending, and panel bending!
   */
  update(dt) {
    if (this._cooldown > 0) this._cooldown -= dt;
    if (this._animatingPanels.size === 0 || dt <= 0) return;

    const stepDt = Math.min(dt, 0.05);
    const stiffness = 260; // rapid metallic plastic snap with subtle spring settle
    const damping = 24;

    for (const name of [...this._animatingPanels]) {
      const info = this.panels[name];
      const snap = this.snapshots.get(name);
      if (!info || !snap || this.detached.has(name)) {
        this._animatingPanels.delete(name);
        continue;
      }

      snap.animTimeLeft -= stepDt;
      const geom = info.mesh.geometry;
      const pos = geom.attributes.position;
      const col = geom.attributes.color;
      const arr = pos.array;
      const tgt = snap.targetPos;
      const vel = snap.velPos;
      let maxErr = 0;

      for (let i = 0; i < arr.length; i++) {
        const diff = tgt[i] - arr[i];
        if (Math.abs(diff) > 1e-4 || Math.abs(vel[i]) > 1e-4) {
          vel[i] += (diff * stiffness - vel[i] * damping) * stepDt;
          arr[i] += vel[i] * stepDt;
          const rem = Math.abs(tgt[i] - arr[i]);
          if (rem > maxErr) maxErr = rem;
        }
      }
      pos.needsUpdate = true;

      if (col && snap.targetCol) {
        const cArr = col.array;
        const cTgt = snap.targetCol;
        const cAlpha = 1 - Math.exp(-22 * stepDt);
        for (let i = 0; i < cArr.length; i++) {
          cArr[i] += (cTgt[i] - cArr[i]) * cAlpha;
        }
        col.needsUpdate = true;
      }

      geom.computeVertexNormals();

      // Smoothly animate panel hinge / ajar displacement (hood folding up, bumper drooping, door bowing)
      info.mesh.position.x = damp(info.mesh.position.x, snap.targetPosition.x, 18, stepDt);
      info.mesh.position.y = damp(info.mesh.position.y, snap.targetPosition.y, 18, stepDt);
      info.mesh.position.z = damp(info.mesh.position.z, snap.targetPosition.z, 18, stepDt);
      info.mesh.rotation.x = damp(info.mesh.rotation.x, snap.targetRotation.x, 18, stepDt);
      info.mesh.rotation.y = damp(info.mesh.rotation.y, snap.targetRotation.y, 18, stepDt);
      info.mesh.rotation.z = damp(info.mesh.rotation.z, snap.targetRotation.z, 18, stepDt);

      if (snap.animTimeLeft <= 0 && maxErr < 0.0015) {
        arr.set(tgt);
        vel.fill(0);
        if (col && snap.targetCol) col.array.set(snap.targetCol);
        pos.needsUpdate = true;
        if (col) col.needsUpdate = true;
        geom.computeVertexNormals();
        info.mesh.position.copy(snap.targetPosition);
        info.mesh.rotation.set(snap.targetRotation.x, snap.targetRotation.y, snap.targetRotation.z);
        this._animatingPanels.delete(name);
      }
    }
  }

  get overallHealth() {
    const z = this.zones;
    return (z.front + z.rear + z.left + z.right + z.engine + z.suspension) / 6;
  }

  get isDamaged() {
    return this.overallHealth < 0.992 || this.detached.size > 0 || this.windshieldCrack > 0;
  }

  get repairCost() {
    if (!this.isDamaged) return 0;
    return Math.max(150, Math.round((1 - this.overallHealth) * 4500 + this.detached.size * 380));
  }

  /**
   * Apply localized collision impact.
   * Accepts either a full `ImpactReport` from `CollisionSystem` or legacy `(worldPoint, worldNormal, impulseMag)`.
   * Returns enriched event details `{ severity, glassBroken, worldPoint, worldNormal, region }` or `null`.
   */
  applyImpact(reportOrPt, legacyNormal = null, legacyMag = 0) {
    let worldPoint;
    let worldNormal;
    let impactEnergy;
    let angleDeg = 0;

    if (reportOrPt && reportOrPt.worldPoint) {
      worldPoint = reportOrPt.worldPoint;
      worldNormal = reportOrPt.worldNormal;
      impactEnergy = reportOrPt.impactEnergy;
      angleDeg = reportOrPt.collisionAngleDeg || 0;
      this.lastImpactReport = reportOrPt;
    } else {
      worldPoint = reportOrPt;
      worldNormal = legacyNormal;
      impactEnergy = legacyMag;
    }

    if (impactEnergy < 1.15 || (this._cooldown > 0 && impactEnergy < this._lastCooldownEnergy * 1.25)) return null;
    this._cooldown = 0.14;
    this._lastCooldownEnergy = impactEnergy;

    const phys = this.vehicle.physics;
    _invQ.copy(phys.quaternion).invert();
    _localPt.copy(worldPoint).sub(phys.position).applyQuaternion(_invQ);
    _localDir.copy(worldNormal).applyQuaternion(_invQ).normalize();

    const b = this.def.body;
    const L = b.length;
    const W = b.width;
    const H = b.height;

    // Clamp impact anchor onto exterior vehicle shell
    _localPt.x = clamp(_localPt.x, -W * 0.53, W * 0.53);
    _localPt.y = clamp(_localPt.y, b.clearance + 0.04, H * 1.0);
    _localPt.z = clamp(_localPt.z, -L * 0.53, L * 0.53);

    const normZ = _localPt.z / (L * 0.5); // -1 rear .. +1 front
    const normX = _localPt.x / (W * 0.5); // -1 right .. +1 left
    const absAngle = Math.abs(angleDeg);

    // Determine primary crash region strictly from impact location & angle
    let region = 'side';
    if (normZ > 0.42 || (normZ > 0.15 && absAngle < 58)) region = 'front';
    else if (normZ < -0.42 || (normZ < -0.15 && absAngle > 122)) region = 'rear';
    else region = normX >= 0 ? 'left' : 'right';

    // Blend push direction inward toward local structural rails so panels crumple authentically
    const toCore = _v
      .set(-_localPt.x * 0.65, (b.clearance + H * 0.42 - _localPt.y) * 0.25, -_localPt.z * 0.6)
      .normalize();
    _localDir.lerp(toCore, 0.38).normalize();

    // Normalized severity: ~0.12 minor bump, ~0.45 medium crash, ~0.85..1.35 major high-speed wreck
    const sev = clamp((impactEnergy - 0.95) / 17.5, 0.06, 1.35);
    // Localized crumple radius: deep enough to crumple bumper + hood/trunk or door, NEVER spanning the whole car!
    const radius = clamp(0.58 + sev * 1.05, 0.55, L * 0.36);
    const maxDepth = clamp(sev * 0.36, 0.025, 0.4);

    // Inner safety cage so passenger cabin cannot invert inside-out while allowing deep door & nose/tail crumple!
    const minCoreX = W * 0.16;
    const minCoreZ = L * 0.25;
    const minCoreY = b.clearance + 0.05;

    let glassBroken = false;
    let deformedCount = 0;

    // 1. Compute localized target vertex positions & crumple folds on nearby panels
    for (const [name, info] of Object.entries(this.panels)) {
      if (this.detached.has(name) || !info.mesh.visible) continue;
      const snap = this.snapshots.get(name);
      if (!snap) continue;

      if (snap.center.distanceTo(_localPt) > radius + snap.size.length() * 0.58) continue;

      const isGlass = name.startsWith('window') || name === 'windshield';
      const isHood = name === 'hood';
      const isTrunk = name === 'trunk';
      const isDoor = name.startsWith('door_');
      const isFender = name.startsWith('fender_');

      const tgt = snap.targetPos;
      const colTgt = snap.targetCol;
      const vertCount = tgt.length / 3;
      let touched = false;
      let panelHitSum = 0;

      for (let i = 0; i < vertCount; i++) {
        const idx = i * 3;
        const vx = tgt[idx];
        const vy = tgt[idx + 1];
        const vz = tgt[idx + 2];

        // Anisotropic distance:
        // - Side impacts stay tightly below the roofline (dy * 1.75) so roof/hood stay clean while doors dent deeply!
        // - Frontal/rear impacts propagate longitudinally (dz * 0.62) into the hood/trunk crumple zone!
        const dx = vx - _localPt.x;
        const dy = (vy - _localPt.y) * (region === 'left' || region === 'right' ? 1.75 : 1.05);
        const dz = (vz - _localPt.z) * (region === 'front' || region === 'rear' ? 0.62 : 0.95);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const effRadius = (isHood && region === 'front') || (isTrunk && region === 'rear') ? radius * 1.18 : radius;
        if (d >= effRadius) continue;

        const falloff = 1 - d / effRadius;
        const smooth = falloff * falloff * (3 - 2 * falloff);
        const ox = snap.origPos[idx];
        const oy = snap.origPos[idx + 1];
        const oz = snap.origPos[idx + 2];
        const microNoise = 0.76 + 0.48 * hashPos(ox, oy, oz);
        const disp = maxDepth * smooth * microNoise * (isGlass ? 0.22 : 1.0);

        let nx = vx + _localDir.x * disp;
        let ny = vy + _localDir.y * disp * 0.55;
        let nz = vz + _localDir.z * disp;

        // --- Authentic Structural Buckling Patterns ---
        if (isHood && region === 'front') {
          // Hood accordion-folds upward in transverse waves while compressing backward!
          const hoodWave = Math.sin(oz * 14.5 + ox * 3.0) * 0.5 + 0.5;
          const archLift = Math.sin(clamp((L * 0.45 - oz) / (L * 0.28), 0, 1) * Math.PI);
          ny += disp * (0.42 * hoodWave + 0.52 * archLift);
        } else if (isTrunk && region === 'rear') {
          // Trunk lid buckles upward as rear compresses forward
          const trunkWave = Math.sin(oz * 15.0) * 0.5 + 0.5;
          ny += disp * (0.48 + 0.35 * trunkWave);
        } else if (isDoor && (region === 'left' || region === 'right')) {
          // Deep concave T-bone door intrusion cave-in + vertical sheet-metal buckling folds around impact point
          const crease = Math.cos(clamp((vz - _localPt.z) / (effRadius * 0.55), -1, 1) * Math.PI);
          const wave = Math.sin(oz * 16.0 + oy * 9.0) * 0.26;
          nx += (name.endsWith('_l') ? -1 : 1) * disp * (0.48 * Math.max(0, crease) + wave * 0.35);
          ny += (microNoise - 0.96 + wave * 0.45) * disp * 0.55;
        } else if (isFender && (region === 'front' || region === 'rear')) {
          // Front/rear fenders flare outward slightly around the wheel arch under longitudinal crush!
          const sideSign = ox >= 0 ? 1 : -1;
          nx += sideSign * disp * 0.26 * Math.sin(falloff * Math.PI);
          ny += (microNoise - 0.92) * disp * 0.35;
        } else {
          ny += (microNoise - 0.95) * disp * 0.35;
        }

        // Structural cage bounds & max total displacement clamp
        if (Math.abs(ox) > minCoreX && Math.abs(nx) < minCoreX) nx = Math.sign(ox) * minCoreX;
        if (Math.abs(oz) > minCoreZ && Math.abs(nz) < minCoreZ) nz = Math.sign(oz) * minCoreZ;
        ny = Math.max(minCoreY, ny);

        const maxTotal = 0.44;
        const tdx = nx - ox;
        const tdy = ny - oy;
        const tdz = nz - oz;
        const td = Math.sqrt(tdx * tdx + tdy * tdy + tdz * tdz);
        if (td > maxTotal) {
          const s = maxTotal / td;
          nx = ox + tdx * s;
          ny = oy + tdy * s;
          nz = oz + tdz * s;
        }

        tgt[idx] = nx;
        tgt[idx + 1] = ny;
        tgt[idx + 2] = nz;
        touched = true;
        deformedCount++;
        panelHitSum += smooth;

        // Localized paint abrasion, scratches & bare-metal gouges
        if (colTgt && !isGlass) {
          const scratch = clamp(smooth * sev * (0.7 + microNoise * 0.65), 0, 0.82);
          const metalGouge = microNoise > 1.05 ? 0.85 : 0.25;
          colTgt[idx] = clamp(colTgt[idx] * (1 - scratch) + metalGouge * scratch, 0.18, 1);
          colTgt[idx + 1] = clamp(colTgt[idx + 1] * (1 - scratch) + metalGouge * scratch, 0.18, 1);
          colTgt[idx + 2] = clamp(colTgt[idx + 2] * (1 - scratch) + (metalGouge + 0.03) * scratch, 0.18, 1);
        }
      }

      if (touched) {
        snap.animTimeLeft = 0.28;
        this._animatingPanels.add(name);

        const addedStress = sev * clamp(panelHitSum / Math.max(8, vertCount * 0.2), 0.14, 1.3);
        const stress = (this.panelStress.get(name) || 0) + addedStress;
        this.panelStress.set(name, stress);
        if (this._handlePanelState(name, info, snap, stress, worldNormal, normX)) {
          glassBroken = true;
        }
      }
    }

    // 2. Region-specific component breakage: lights, glass cracks, wheels/suspension, engine
    if (region === 'front' || normZ > 0.28) {
      this.zones.front = Math.max(0, this.zones.front - sev * 0.55);
      this.zones.engine = Math.max(0.36, this.zones.engine - sev * 0.3);
      if (sev > 0.2 && normX >= -0.3) {
        if (this._breakHeadlight('l')) glassBroken = true;
      }
      if (sev > 0.2 && normX <= 0.3) {
        if (this._breakHeadlight('r')) glassBroken = true;
      }
      if (sev > 0.28) {
        const nextCrack = clamp(this.windshieldCrack + sev * 0.68, 0, 1);
        if (nextCrack > this.windshieldCrack + 0.06) {
          this.windshieldCrack = nextCrack;
          this._applyGlassCrack('windshield', this.windshieldCrack);
          glassBroken = true;
        }
      }
    }

    if (region === 'rear' || normZ < -0.28) {
      this.zones.rear = Math.max(0, this.zones.rear - sev * 0.55);
      if (sev > 0.22 && normX >= -0.3) {
        if (this._breakTaillight('l')) glassBroken = true;
      }
      if (sev > 0.22 && normX <= 0.3) {
        if (this._breakTaillight('r')) glassBroken = true;
      }
      if (sev > 0.35) {
        this.windowCracks.window_rear = clamp(this.windowCracks.window_rear + sev * 0.62, 0, 1);
        if (this.windowCracks.window_rear > 0.98) this._breakWindow('window_rear');
        else this._applyGlassCrack('window_rear', this.windowCracks.window_rear);
        glassBroken = true;
      }
    }

    if (region === 'left' || normX > 0.25) {
      this.zones.left = Math.max(0, this.zones.left - sev * 0.52);
      if (sev > 0.2) {
        this.windowCracks.window_l = clamp(this.windowCracks.window_l + sev * 0.65, 0, 1);
        if (this.windowCracks.window_l > 0.98) this._breakWindow('window_l');
        else this._applyGlassCrack('window_l', this.windowCracks.window_l);
        glassBroken = true;
      }
    }

    if (region === 'right' || normX < -0.25) {
      this.zones.right = Math.max(0, this.zones.right - sev * 0.52);
      if (sev > 0.2) {
        this.windowCracks.window_r = clamp(this.windowCracks.window_r + sev * 0.65, 0, 1);
        if (this.windowCracks.window_r > 0.98) this._breakWindow('window_r');
        else this._applyGlassCrack('window_r', this.windowCracks.window_r);
        glassBroken = true;
      }
    }

    // 3. Wheel, Suspension, Rim Runout & Steering Alignment Damage
    for (let wi = 0; wi < phys.wheels.length; wi++) {
      const w = phys.wheels[wi];
      const wd = _localPt.distanceTo(w.attach);
      if (wd < w.radius * 2.65 && sev > 0.18) {
        const wHit = sev * (1 - wd / (w.radius * 2.75));
        this.zones.suspension = Math.max(0.22, this.zones.suspension - wHit * 0.48);
        const dirSign = w.left ? 1 : -1;
        w.toe = clamp(w.toe + dirSign * wHit * 0.065 * (hashPos(wi, impactEnergy, wd) - 0.35), -0.13, 0.13);
        w.camberDamage = clamp((w.camberDamage || 0) + dirSign * wHit * 0.16, -0.24, 0.24);
        w.rimWobble = clamp((w.rimWobble || 0) + wHit * 0.045, 0, 0.08);
        w.suspMul = clamp(w.suspMul - wHit * 0.25, 0.5, 1);
        w.gripMul = clamp(w.gripMul - wHit * 0.2, 0.6, 1);
      }
    }

    phys.powerMul = clamp(0.45 + 0.55 * this.zones.engine, 0.45, 1.0);
    phys.steeringPull = clamp((phys.wheels[0].toe + phys.wheels[1].toe) * 0.68, -0.085, 0.085);
    this.vehicle.model.mats.paint.clearcoatRoughness = clamp(0.05 + (1 - this.overallHealth) * 0.35, 0.05, 0.42);
    this.totalImpactEnergy += impactEnergy;

    return {
      severity: sev,
      impactEnergy,
      collisionAngleDeg: angleDeg,
      region,
      glassBroken,
      deformedCount,
      worldPoint: worldPoint.clone(),
      worldNormal: worldNormal.clone(),
    };
  }

  _handlePanelState(name, info, snap, stress, worldNormal, normX) {
    if (!info.detachable || this.detached.has(name)) return false;
    // Mirrors & spoilers/bullbars snap off into flying physical debris on hard impacts;
    // Bumpers, hood, trunk, doors, and fenders stay attached unless subjected to repeated extreme wrecks (>3.6)
    // so their progressive crumpling, folding, and unclipped hanging animation remains visibly showcase-grade!
    const detachThreshold = name.startsWith('mirror')
      ? 0.32
      : name === 'spoiler' || name === 'bullbar'
        ? 0.95
        : name.startsWith('bumper')
          ? 3.6
          : 4.5;
    const ajarThreshold = name.startsWith('mirror') ? 0.12 : 0.22;

    if (stress >= detachThreshold) {
      this._detachPanel(name, info, snap, worldNormal);
      return name.startsWith('mirror');
    } else if (stress >= ajarThreshold) {
      const amt = clamp((stress - ajarThreshold) / (detachThreshold - ajarThreshold), 0, 1);
      const b = this.def.body;
      if (name === 'hood') {
        // Front latch pops: rotate around rear cowl hinge so cowl stays pinned while front edge lifts!
        const rx = -amt * 0.15;
        const py = b.hoodH;
        const pz = (b.tCowl - 0.5) * b.length;
        snap.targetRotation.x = rx;
        snap.targetRotation.z = normX * amt * 0.045;
        snap.targetPosition.y = py - (py * Math.cos(rx) - pz * Math.sin(rx)) + amt * 0.015;
        snap.targetPosition.z = pz - (py * Math.sin(rx) + pz * Math.cos(rx));
      } else if (name === 'trunk') {
        // Trunk latch pops: rotate around rear-window deck hinge so trunk never floats off the body!
        const rx = -amt * 0.17;
        const py = b.deckH;
        const pz = (b.tRear - 0.5) * b.length;
        snap.targetRotation.x = rx;
        snap.targetPosition.y = py - (py * Math.cos(rx) - pz * Math.sin(rx)) + amt * 0.012;
        snap.targetPosition.z = pz - (py * Math.sin(rx) + pz * Math.cos(rx));
      } else if (name === 'bumper_front') {
        // Bumper unclips and hangs lower on the impacted corner!
        snap.targetPosition.y = snap.origPosition.y - amt * 0.075;
        snap.targetPosition.z = snap.origPosition.z - amt * 0.045;
        snap.targetRotation.z = (normX >= 0 ? -1 : 1) * amt * 0.07;
        snap.targetRotation.x = amt * 0.04;
      } else if (name === 'bumper_rear') {
        snap.targetPosition.y = snap.origPosition.y - amt * 0.07;
        snap.targetPosition.z = snap.origPosition.z + amt * 0.04;
        snap.targetRotation.z = (normX >= 0 ? 1 : -1) * amt * 0.065;
      } else if (name.startsWith('door_')) {
        const sx = name.endsWith('_l') ? 1 : -1;
        // Hinge around front door edge (z = zf - wheelArch) so door bows slightly ajar without floating
        const ry = sx * amt * 0.08;
        const px = sx * b.width * 0.48;
        const pz = b.length * 0.18;
        snap.targetRotation.y = ry;
        snap.targetPosition.x = px - (px * Math.cos(ry) + pz * Math.sin(ry));
        snap.targetPosition.z = pz - (-px * Math.sin(ry) + pz * Math.cos(ry));
      } else if (name.startsWith('mirror_')) {
        const sx = name.endsWith('_l') ? 1 : -1;
        snap.targetRotation.z = -sx * amt * 0.18;
      }
      this._animatingPanels.add(name);
    }
    return false;
  }

  _detachPanel(name, info, snap, worldNormal) {
    this.detached.add(name);
    this._animatingPanels.delete(name);
    info.mesh.visible = false;
    if (info.subMeshes) {
      for (const sm of info.subMeshes) sm.visible = false;
    }
    if (name === 'bumper_front') {
      this._breakHeadlight('l');
      this._breakHeadlight('r');
      if (this.panels.headlight_l) this.panels.headlight_l.mesh.visible = false;
      if (this.panels.headlight_r) this.panels.headlight_r.mesh.visible = false;
      if (this.panels.indicator_fl) this.panels.indicator_fl.mesh.visible = false;
      if (this.panels.indicator_fr) this.panels.indicator_fr.mesh.visible = false;
      if (this.panels.grille) this.panels.grille.mesh.visible = false;
      if (this.panels.splitter) this.panels.splitter.mesh.visible = false;
    }
    if (name === 'bumper_rear') {
      this._breakTaillight('l');
      this._breakTaillight('r');
      if (this.panels.taillight_l) this.panels.taillight_l.mesh.visible = false;
      if (this.panels.taillight_r) this.panels.taillight_r.mesh.visible = false;
      if (this.panels.indicator_rl) this.panels.indicator_rl.mesh.visible = false;
      if (this.panels.indicator_rr) this.panels.indicator_rr.mesh.visible = false;
    }
    if (name.includes('front') || name === 'hood' || name === 'bullbar') this.zones.front = Math.max(0, this.zones.front - 0.25);
    if (name.includes('rear') || name === 'trunk' || name === 'spoiler') this.zones.rear = Math.max(0, this.zones.rear - 0.25);
    if (name.endsWith('_l')) this.zones.left = Math.max(0, this.zones.left - 0.2);
    if (name.endsWith('_r')) this.zones.right = Math.max(0, this.zones.right - 0.2);

    const scene = this.vehicle.scene;
    const pw = this.vehicle.pw;
    if (!scene || !pw) return;

    const debrisGeom = info.mesh.geometry.clone();
    debrisGeom.attributes.position.array.set(snap.targetPos);
    debrisGeom.translate(-snap.center.x, -snap.center.y, -snap.center.z);
    const debrisMesh = new THREE.Mesh(debrisGeom, info.mesh.material);
    debrisMesh.castShadow = true;

    const phys = this.vehicle.physics;
    _worldPos.copy(snap.center).applyQuaternion(phys.quaternion).add(phys.position);
    _worldQ.copy(phys.quaternion);
    debrisMesh.position.copy(_worldPos);
    debrisMesh.quaternion.copy(_worldQ);

    pendingDebris.push({
      mesh: debrisMesh,
      pos: _worldPos.clone(),
      quat: _worldQ.clone(),
      linvel: {
        x: phys.velocity.x - worldNormal.x * 3.2,
        y: phys.velocity.y + 2.6,
        z: phys.velocity.z - worldNormal.z * 3.2,
      },
      angvel: {
        x: (Math.random() - 0.5) * 8,
        y: (Math.random() - 0.5) * 8,
        z: (Math.random() - 0.5) * 8,
      },
      halfExtents: {
        x: Math.max(0.06, snap.size.x * 0.42),
        y: Math.max(0.04, snap.size.y * 0.42),
        z: Math.max(0.06, snap.size.z * 0.42),
      },
    });
  }

  _breakHeadlight(side) {
    if (this.brokenLights[side]) return false;
    this.brokenLights[side] = true;
    const p = this.panels[`headlight_${side}`];
    if (p) {
      p.mesh.material.emissiveIntensity = 0;
      p.mesh.material.color.setHex(0x1b1f26);
      p.mesh.material.roughness = 0.78;
    }
    if (this.vehicle.lights) this.vehicle.lights.refresh();
    return true;
  }

  _breakTaillight(side) {
    const key = side === 'l' ? 'tailL' : 'tailR';
    if (this.brokenLights[key]) return false;
    this.brokenLights[key] = true;
    const p = this.panels[`taillight_${side}`];
    if (p) {
      const brokenMat = p.mesh.material.clone();
      brokenMat.emissiveIntensity = 0;
      brokenMat.color.setHex(0x1d1214);
      brokenMat.roughness = 0.8;
      p.mesh.material = brokenMat;
    }
    if (this.vehicle.lights) this.vehicle.lights.refresh();
    return true;
  }

  _applyGlassCrack(panelName, crackSeverity) {
    const p = this.panels[panelName];
    if (!p) return;
    if (!p._uniqueMat) {
      p.mesh.material = p.mesh.material.clone();
      p._uniqueMat = true;
    }
    if (p.mesh.material.map) p.mesh.material.map.dispose();
    const crackTex = createCrackedGlassTexture(Math.round(crackSeverity * 100) + panelName.length * 17, crackSeverity);
    p.mesh.material.map = crackTex;
    p.mesh.material.opacity = clamp(0.48 + crackSeverity * 0.36, 0.48, 0.86);
    p.mesh.material.roughness = clamp(0.06 + crackSeverity * 0.32, 0.06, 0.42);
    p.mesh.material.color.setHex(0x8ea8bd);
    p.mesh.material.needsUpdate = true;
  }

  _breakWindow(name) {
    if (this.brokenWindows.has(name)) return;
    this.brokenWindows.add(name);
    const p = this.panels[name];
    if (p) p.mesh.visible = false;
  }

  /** Restore 100% of panels, vertices, vertex colors, glass, lights, wheels, and physics back to pristine factory spec. */
  repair() {
    this._animatingPanels.clear();
    for (const [name, info] of Object.entries(this.panels)) {
      const snap = this.snapshots.get(name);
      if (!snap) continue;
      const geom = info.mesh.geometry;
      snap.targetPos.set(snap.origPos);
      snap.velPos.fill(0);
      geom.attributes.position.array.set(snap.origPos);
      geom.attributes.position.needsUpdate = true;
      if (snap.origCol && geom.attributes.color) {
        snap.targetCol.set(snap.origCol);
        geom.attributes.color.array.set(snap.origCol);
        geom.attributes.color.needsUpdate = true;
      }
      geom.computeVertexNormals();
      snap.targetPosition.copy(snap.origPosition);
      snap.targetRotation.set(snap.origRotation.x, snap.origRotation.y, snap.origRotation.z);
      info.mesh.position.copy(snap.origPosition);
      info.mesh.rotation.copy(snap.origRotation);
      info.mesh.visible = true;
      if (info.subMeshes) {
        for (const sm of info.subMeshes) sm.visible = true;
      }
      this.panelStress.set(name, 0);
    }

    this.detached.clear();
    this.brokenWindows.clear();
    this.windshieldCrack = 0;
    this.windowCracks = { window_l: 0, window_r: 0, window_rear: 0 };

    for (const gName of ['windshield', 'window_l', 'window_r', 'window_rear']) {
      const gp = this.panels[gName];
      if (!gp) continue;
      if (gp.mesh.material.map) {
        gp.mesh.material.map.dispose();
        gp.mesh.material.map = null;
      }
      gp.mesh.material.opacity = gName === 'windshield' ? 0.36 : 0.58;
      gp.mesh.material.roughness = 0.04;
      gp.mesh.material.color.setHex(gName === 'windshield' ? 0x132230 : 0x0d1620);
      gp.mesh.material.needsUpdate = true;
    }

    for (const side of ['l', 'r']) {
      this.brokenLights[side] = false;
      const hl = this.panels[`headlight_${side}`];
      if (hl) {
        hl.mesh.material.color.setHex(0xf2f8ff);
        hl.mesh.material.roughness = 0.06;
      }
      const tKey = side === 'l' ? 'tailL' : 'tailR';
      this.brokenLights[tKey] = false;
      const tl = this.panels[`taillight_${side}`];
      if (tl) {
        tl.mesh.material = this.vehicle.model.mats.taillight;
      }
    }

    this.zones = { front: 1, rear: 1, left: 1, right: 1, engine: 1, suspension: 1 };
    const phys = this.vehicle.physics;
    phys.powerMul = 1;
    phys.steeringPull = 0;
    for (let i = 0; i < phys.wheels.length; i++) {
      const w = phys.wheels[i];
      w.toe = 0;
      w.camberDamage = 0;
      w.rimWobble = 0;
      w.gripMul = 1;
      w.suspMul = 1;
      w.detached = false;
      const wb = this.vehicle.model.wheels[i];
      if (wb) wb.spinGroup.rotation.z = 0;
    }
    this.vehicle.model.mats.paint.clearcoatRoughness = 0.05;
    if (this.vehicle.lights) this.vehicle.lights.refresh();
  }
}
