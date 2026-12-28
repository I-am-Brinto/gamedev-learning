import * as THREE from 'three';

const _pt = new THREE.Vector3();
const _sumPt = new THREE.Vector3();
const _norm = new THREE.Vector3();
const _negNorm = new THREE.Vector3();
const _localP = new THREE.Vector3();
const _relVel = new THREE.Vector3();
const _q = new THREE.Quaternion();

/**
 * Extracts exact narrow-phase collision location, 3D impact normal, relative closing velocity,
 * collision impulse, peak contact force, and signed collision angle from Rapier3D, routing
 * full physical impact reports to VehicleDamage and the cinematic crash feedback system.
 */
export class CollisionSystem {
  constructor(pw) {
    this.pw = pw;
    this.onImpact = null; // (vehicle, report, isPlayer) => void

    pw.onContactForce((ev) => {
      this._handleEvent(ev);
    });
  }

  _handleEvent(ev) {
    const pw = this.pw;
    const h1 = ev.collider1();
    const h2 = ev.collider2();
    const info1 = pw.colliderInfo.get(h1);
    const info2 = pw.colliderInfo.get(h2);

    const v1 = info1?.kind === 'vehicle' ? info1.owner : null;
    const v2 = info2?.kind === 'vehicle' ? info2.owner : null;
    if (!v1 && !v2) return;

    const c1 = pw.world.getCollider(h1);
    const c2 = pw.world.getCollider(h2);
    if (!c1 || !c2) return;

    const forceN = ev.totalForceMagnitude();
    if (!isFinite(forceN) || forceN <= 0) return;

    // Extract average world-space contact point & normal across active manifold contacts on the vehicle collider
    let contactCount = 0;
    _sumPt.set(0, 0, 0);
    _norm.set(0, 1, 0);

    pw.world.contactPair(c1, c2, (manifold, flipped) => {
      const nContacts = manifold.numContacts();
      if (nContacts <= 0) return;
      const mn = manifold.normal();
      const sign = flipped ? -1 : 1;
      _norm.set(mn.x * sign, mn.y * sign, mn.z * sign);
      if (_norm.lengthSq() < 1e-6) _norm.set(0, 0, 1);
      else _norm.normalize();

      const useSecond = !v1 && !!v2;
      const refCol = useSecond ? c2 : c1;
      const ct = refCol.translation();
      const cr = refCol.rotation();
      _q.set(cr.x, cr.y, cr.z, cr.w);
      // When Rapier flips the manifold pair, shape1 is c2 and shape2 is c1
      const useManifoldPt1 = useSecond ? flipped : !flipped;

      for (let i = 0; i < nContacts; i++) {
        const lp = useManifoldPt1 ? manifold.localContactPoint1(i) : manifold.localContactPoint2(i);
        if (!lp) continue;
        _localP.set(lp.x, lp.y, lp.z).applyQuaternion(_q);
        _sumPt.x += ct.x + _localP.x;
        _sumPt.y += ct.y + _localP.y;
        _sumPt.z += ct.z + _localP.z;
        contactCount++;
      }
    });

    if (contactCount > 0) {
      _pt.copy(_sumPt).divideScalar(contactCount);
    } else {
      const dir = ev.maxForceDirection();
      _norm.set(dir.x, dir.y, dir.z);
      if (_norm.lengthSq() < 1e-6) _norm.set(0, 0, 1);
      else _norm.normalize();
      if (v1 && v2) _pt.copy(v1.position).add(v2.position).multiplyScalar(0.5);
      else if (v1) _pt.copy(v1.position);
      else if (v2) _pt.copy(v2.position);
    }

    // Relative impact velocity between colliding bodies
    const vel1 = v1 ? v1.physics.velocity : { x: 0, y: 0, z: 0 };
    const vel2 = v2 ? v2.physics.velocity : { x: 0, y: 0, z: 0 };
    _relVel.set(vel1.x - vel2.x, vel1.y - vel2.y, vel1.z - vel2.z);
    const relSpeedMs = _relVel.length();

    const dt = pw.timestep;
    const impulseNs = forceN * dt;

    if (v1 && v1.damage) {
      // Push inward on v1 is -_norm
      _negNorm.copy(_norm).negate();
      const closingMs = Math.max(relSpeedMs * 0.72, -_relVel.dot(_negNorm));
      const impulseDeltaV = (impulseNs / v1.def.mass) * 0.85;
      const impactEnergy = Math.max(impulseDeltaV, closingMs * 0.78);

      if (Math.abs(_negNorm.y) < 0.82 || impactEnergy > 8.5) {
        const report = this._buildReport(v1, _pt, _negNorm, relSpeedMs, closingMs, impulseNs, forceN, impactEnergy);
        const out = v1.damage.applyImpact(report);
        if (out && this.onImpact) this.onImpact(v1, out, !!v1.isPlayer);
      }
    }

    if (v2 && v2.damage) {
      const closingMs = Math.max(relSpeedMs * 0.72, _relVel.dot(_norm));
      const impulseDeltaV = (impulseNs / v2.def.mass) * 0.85;
      const impactEnergy = Math.max(impulseDeltaV, closingMs * 0.78);

      if (Math.abs(_norm.y) < 0.82 || impactEnergy > 8.5) {
        const report = this._buildReport(v2, _pt, _norm, relSpeedMs, closingMs, impulseNs, forceN, impactEnergy);
        const out = v2.damage.applyImpact(report);
        if (out && this.onImpact) this.onImpact(v2, out, !!v2.isPlayer);
      }
    }
  }

  _buildReport(veh, worldPt, inwardNormal, relSpeedMs, closingMs, impulseNs, forceN, impactEnergy) {
    // Signed collision angle relative to vehicle forward:
    // 0° = dead-on frontal crash, +90° = left-flank T-bone, -90° = right-flank T-bone, ±180° = rear-end crash
    const invQ = veh.physics.quaternion.clone().invert();
    const localOut = inwardNormal.clone().negate().applyQuaternion(invQ);
    const angleRad = Math.atan2(localOut.x, localOut.z);
    const collisionAngleDeg = (angleRad * 180) / Math.PI;

    return {
      worldPoint: worldPt.clone(),
      worldNormal: inwardNormal.clone(),
      impactVelocityMs: relSpeedMs,
      closingSpeedMs: closingMs,
      closingSpeedKmh: closingMs * 3.6,
      impulseNs,
      forceN,
      collisionAngleDeg,
      impactEnergy,
    };
  }
}
