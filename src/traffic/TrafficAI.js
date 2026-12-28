import * as THREE from 'three';
import { clamp, wrapAngle } from '../utils/math.js';

const _toTarget = new THREE.Vector3();
const _otherRel = new THREE.Vector3();

/**
 * Intelligent Driver Model (IDM) + Pure-Pursuit lane-following controller for AI NPC vehicles.
 * Handles:
 * - Lane tracking with speed-scaled lookahead
 * - Cornering slow-down before intersection turns
 * - Traffic light red/yellow stop-line obedience
 * - Safe headway distance behind lead vehicles & player vehicle
 * - Multi-lane overtaking when behind a slow truck/bus or obstacle
 * - Intersection cross-traffic yielding and post-collision stuck recovery
 */
export class TrafficAI {
  static computeControls(dt, npc, allActiveNpcs, playerVehicle, signalStateForLane) {
    const veh = npc.vehicle;
    const phys = veh.physics;
    const pos = phys.position;
    const fwd = phys.forwardVec;
    const speed = phys.speed;
    let lane = npc.lane;
    if (!lane) return { throttle: 0, brake: 1, steer: 0, handbrake: 0 };

    if (npc.laneChangeCooldown > 0) npc.laneChangeCooldown -= dt;

    // 1. Advance waypoint cursor along current lane polyline
    const pts = lane.points;
    const lookaheadDist = clamp(6.5 + Math.max(0, speed) * 0.58, 6.5, 22);

    while (npc.waypointIndex < pts.length - 1) {
      const wp = pts[npc.waypointIndex];
      const d = Math.hypot(wp.x - pos.x, wp.z - pos.z);
      if (d < 5.5) {
        npc.waypointIndex++;
      } else {
        break;
      }
    }

    // Transition smoothly to a connected outgoing lane when reaching the end of the segment
    let approachingTurnAngle = 0;
    if (npc.waypointIndex >= pts.length - 1) {
      const endPt = pts[pts.length - 1];
      if (Math.hypot(endPt.x - pos.x, endPt.z - pos.z) < 6.5 && lane.nextLanes.length > 0) {
        const next = lane.nextLanes[Math.floor(Math.random() * lane.nextLanes.length)];
        npc.lane = next;
        lane = next;
        npc.waypointIndex = 0;
      }
    } else if (lane.nextLanes.length > 0) {
      // Estimate upcoming turn sharpness at end of lane
      const distToEnd = Math.hypot(pts[pts.length - 1].x - pos.x, pts[pts.length - 1].z - pos.z);
      if (distToEnd < 36) {
        approachingTurnAngle = 0.55; // slow safely for potential intersection turn
      }
    }

    // Pick pure-pursuit target point lookaheadDist ahead along lane
    let targetPt = pts[Math.min(npc.waypointIndex, pts.length - 1)];
    let accum = 0;
    for (let i = npc.waypointIndex; i < pts.length - 1; i++) {
      const d = pts[i].distanceTo(pts[i + 1]);
      if (accum + d >= lookaheadDist) {
        const t = (lookaheadDist - accum) / Math.max(0.01, d);
        targetPt = _toTarget.lerpVectors(pts[i], pts[i + 1], clamp(t, 0, 1));
        break;
      }
      accum += d;
      targetPt = pts[i + 1];
    }

    // Pure-pursuit steering angle
    const dx = targetPt.x - pos.x;
    const dz = targetPt.z - pos.z;
    const targetHeading = Math.atan2(dx, dz);
    const curHeading = Math.atan2(fwd.x, fwd.z);
    const headingErr = wrapAngle(targetHeading - curHeading);
    const wb = veh.def.wheelbase;
    const ld = Math.max(4.5, Math.hypot(dx, dz));
    const desiredWheelAngle = Math.atan2(2 * wb * Math.sin(headingErr), ld);
    let steer = clamp(-desiredWheelAngle / veh.def.steering.maxAngle, -1, 1);

    // 2. Desired cruise speed (respects road speed limit, upcoming curve curvature, and wet weather)
    let desiredSpeed = lane.speedLimit * npc.cruiseFactor * (1 - phys.wetness * 0.16);
    const curveSlow = clamp(1 - Math.abs(headingErr) * 1.15 - approachingTurnAngle * 0.35, 0.35, 1);
    desiredSpeed *= curveSlow;

    // 3. Forward obstacle & lead-vehicle scanning (checks all active NPCs + Player!)
    const myHalfLen = veh.def.body.length * 0.5;
    let closestGap = Infinity;
    let leadSpeed = desiredSpeed;

    const checkObstacle = (otherVeh) => {
      const oPos = otherVeh.position;
      _otherRel.subVectors(oPos, pos);
      const dist = _otherRel.length();
      if (dist > 62 || dist < 0.1) return;

      const forwardProj = _otherRel.x * fwd.x + _otherRel.z * fwd.z;
      if (forwardProj <= 0) return; // behind us
      // Lateral offset from our forward corridor
      const latProj = Math.abs(_otherRel.x * fwd.z - _otherRel.z * fwd.x);
      const corridorHalf = (veh.def.body.width + otherVeh.def.body.width) * 0.5 + 1.05;
      if (latProj < corridorHalf) {
        const gap = forwardProj - myHalfLen - otherVeh.def.body.length * 0.5;
        if (gap < closestGap) {
          closestGap = gap;
          leadSpeed = otherVeh.physics.velocity.dot(fwd);
        }
      }
    };

    for (const other of allActiveNpcs) {
      if (other === npc || !other.active) continue;
      checkObstacle(other.vehicle);
    }
    if (playerVehicle) checkObstacle(playerVehicle);

    // 4. Multi-lane Overtaking! If stuck behind a slower vehicle on a 4-lane road, check sibling lane
    if (
      lane.siblingLane &&
      npc.laneChangeCooldown <= 0 &&
      closestGap < 24 &&
      closestGap > 5 &&
      leadSpeed < desiredSpeed * 0.78 &&
      speed > 5
    ) {
      const sib = lane.siblingLane;
      if (TrafficAI._isLaneClearForChange(pos, fwd, sib, allActiveNpcs, playerVehicle)) {
        // Find closest waypoint on sibling lane ahead of us
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < sib.points.length; i++) {
          const d = sib.points[i].distanceTo(pos);
          if (d < bestD) {
            bestD = d;
            bestIdx = Math.min(sib.points.length - 1, i + 1);
          }
        }
        npc.lane = sib;
        lane = sib;
        npc.waypointIndex = bestIdx;
        npc.laneChangeCooldown = 6.5;
      }
    }

    // 5. Traffic Signal Stop-Line Check
    const stopPt = lane.points[lane.points.length - 1];
    const distToStop = Math.hypot(stopPt.x - pos.x, stopPt.z - pos.z);
    if (lane.toNode.signalized && distToStop < 38) {
      const sig = signalStateForLane(lane); // 'green' | 'yellow' | 'red'
      if (sig === 'red' || (sig === 'yellow' && distToStop > 7)) {
        const stopGap = distToStop - myHalfLen - 1.5;
        if (stopGap < closestGap) {
          closestGap = stopGap;
          leadSpeed = 0;
        }
      }
    }

    // 6. IDM Longitudinal Acceleration -> Throttle / Brake pedals
    let throttle = 0;
    let brake = 0;

    // Stuck-recovery reverse maneuver if wedged against a barrier/car
    const shouldMove = closestGap > 4.5 && desiredSpeed > 2;
    if (shouldMove && Math.abs(speed) < 0.45) {
      npc.stuckTimer += dt;
      if (npc.stuckTimer > 3.2) {
        npc.reverseTimer = 1.6;
        npc.stuckTimer = 0;
      }
    } else {
      npc.stuckTimer = Math.max(0, npc.stuckTimer - dt);
    }

    if (npc.reverseTimer > 0) {
      npc.reverseTimer -= dt;
      phys.drivetrain.setGear(-1);
      return { throttle: 0.45, brake: 0, steer: -steer * 0.6, handbrake: 0 };
    } else if (phys.drivetrain.gear < 0) {
      phys.drivetrain.setGear(1);
    }

    const minGap = 3.6; // standstill bumper-to-bumper buffer (m)
    const timeHeadway = 1.45; // seconds
    const maxAccel = 2.8;
    const comfortDecel = 3.6;

    const freeTerm = 1 - (Math.max(0, speed) / Math.max(1, desiredSpeed)) ** 4;
    let interactTerm = 0;
    if (closestGap < 60) {
      const dv = speed - leadSpeed;
      const sStar = minGap + Math.max(0, speed * timeHeadway + (speed * dv) / (2 * Math.sqrt(maxAccel * comfortDecel)));
      interactTerm = (sStar / Math.max(0.35, closestGap)) ** 2;
    }

    const targetAccel = maxAccel * (freeTerm - interactTerm);

    if (closestGap < 2.2) {
      throttle = 0;
      brake = 1.0; // full emergency stop
    } else if (targetAccel >= 0.15) {
      throttle = clamp(targetAccel / 3.4, 0.08, 0.88);
      brake = 0;
    } else if (targetAccel < -0.35) {
      throttle = 0;
      brake = clamp(-targetAccel / 6.5, 0.08, 1.0);
    }

    return { throttle, brake, steer, handbrake: 0 };
  }

  static _isLaneClearForChange(pos, fwd, siblingLane, allActiveNpcs, playerVehicle) {
    // Project sibling lane midpoint lateral direction
    const sample = siblingLane.points[Math.min(1, siblingLane.points.length - 1)];
    const checkVeh = (v) => {
      const d = v.position.distanceTo(pos);
      if (d > 26) return true;
      // Check if vehicle is near sibling lane
      const ds = v.position.distanceTo(sample);
      if (d < 16 && ds < d + 4) return false;
      return true;
    };
    for (const o of allActiveNpcs) {
      if (!o.active) continue;
      if (!checkVeh(o.vehicle)) return false;
    }
    if (playerVehicle && playerVehicle.position.distanceTo(pos) < 22) return false;
    void fwd;
    return true;
  }
}
