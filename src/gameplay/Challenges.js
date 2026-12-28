import * as THREE from 'three';
import { formatTime } from '../utils/math.js';

export const CHALLENGE_DEFS = [
  {
    id: 'downtown_circuit',
    name: 'Downtown Skyline Sprint',
    type: 'checkpoint',
    typeLabel: 'Checkpoint Race',
    description: 'Thread 8 high-speed checkpoints across Downtown avenues and the River Bridge.',
    start: { x: 3.75, z: -95, yaw: 0 },
    checkpoints: [
      [0, 60],
      [0, 180],
      [180, 180],
      [180, 0],
      [0, 0],
      [-180, 0],
      [-315, 0],
      [-180, -180],
      [0, -180],
    ],
    gold: 68, // seconds (lower is better)
    silver: 82,
    bronze: 98,
    rewardGold: 12000,
    lowerIsBetter: true,
  },
  {
    id: 'alpine_time_trial',
    name: 'Alpine Pass Time Trial',
    type: 'timetrial',
    typeLabel: 'Time Trial',
    description: 'Climb from the northern boulevard up the winding mountain switchbacks to the West Highway junction.',
    start: { x: -180, z: 215, yaw: 0 },
    checkpoints: [
      [-180, 360],
      [-285, 440],
      [-150, 525],
      [-275, 605],
      [-445, 620],
    ],
    gold: 46,
    silver: 56,
    bronze: 70,
    rewardGold: 14000,
    lowerIsBetter: true,
  },
  {
    id: 'tunnel_speed_trap',
    name: 'Mountain Tunnel Speed Trap',
    type: 'speed',
    typeLabel: 'Speed Challenge',
    description: 'Launch down the North Highway and hit maximum velocity through the radar gate inside the Mountain Tunnel!',
    start: { x: 410, z: 660, yaw: -1.15 },
    radarGate: [0, 760],
    timeLimit: 35,
    gold: 255, // km/h (higher is better)
    silver: 215,
    bronze: 175,
    rewardGold: 10000,
    lowerIsBetter: false,
  },
  {
    id: 'bridge_drift_zone',
    name: 'Riverfront Drift Challenge',
    type: 'drift',
    typeLabel: 'Drift Challenge',
    description: 'Score huge drift combos around the West Avenues and River Bridge approaches within 65 seconds.',
    start: { x: -180, z: -155, yaw: 0 },
    timeLimit: 65,
    gold: 8500, // drift pts (higher is better)
    silver: 5000,
    bronze: 2500,
    rewardGold: 12500,
    lowerIsBetter: false,
  },
  {
    id: 'highway_distance',
    name: 'Grand Highway Distance Run',
    type: 'distance',
    typeLabel: 'Distance Challenge',
    description: 'Cover as much ground as possible in 75 seconds blasting around the Outer 4-Lane Highway Loop!',
    start: { x: 0, z: -310, yaw: Math.PI },
    timeLimit: 75,
    gold: 3400, // meters (higher is better)
    silver: 2600,
    bronze: 1900,
    rewardGold: 15000,
    lowerIsBetter: false,
  },
];

/**
 * Manages open-world driving challenges (Checkpoint Race, Time Trial, Speed Challenge,
 * Drift Challenge, Distance Challenge) with 3D glowing world start markers & live checkpoint arches,
 * personal best persistence, and credit payouts.
 */
export class ChallengeManager {
  constructor(scene, terrain, saveSystem) {
    this.scene = scene;
    this.terrain = terrain;
    this.save = saveSystem;

    this.active = null; // { def, elapsed, cpIndex, driftPoints, distanceMeters, bestSpeed }
    this.nearbyStartDef = null;
    this.onEventComplete = null; // (result) => void

    this.startMarkers = [];
    this._buildStartMarkers();
    this._buildCheckpointArch();
  }

  _buildStartMarkers() {
    const ringGeom = new THREE.TorusGeometry(4.2, 0.16, 10, 32);
    ringGeom.rotateX(Math.PI / 2);

    const colors = {
      checkpoint: 0x00d2ff,
      timetrial: 0x38ef7d,
      speed: 0xff3b5c,
      drift: 0xff9d1c,
      distance: 0xb565ff,
    };

    for (const def of CHALLENGE_DEFS) {
      const y = this.terrain.heightAt(def.start.x, def.start.z);
      const mat = new THREE.MeshBasicMaterial({
        color: colors[def.type] || 0x00d2ff,
        transparent: true,
        opacity: 0.78,
      });
      const ring = new THREE.Mesh(ringGeom, mat);
      ring.position.set(def.start.x, y + 0.25, def.start.z);

      // Vertical beacon pillar
      const beaconGeom = new THREE.CylinderGeometry(4.1, 4.1, 9, 24, 1, true);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: colors[def.type] || 0x00d2ff,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beacon = new THREE.Mesh(beaconGeom, beaconMat);
      beacon.position.set(def.start.x, y + 4.5, def.start.z);

      this.scene.add(ring, beacon);
      this.startMarkers.push({ def, ring, beacon, pos: new THREE.Vector3(def.start.x, y, def.start.z) });
    }
  }

  _buildCheckpointArch() {
    // Reusable glowing 3D checkpoint gate moved to the active target checkpoint
    this.cpGroup = new THREE.Group();
    this.cpGroup.visible = false;

    const pillarMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff });
    const flareMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    for (const sx of [-7.5, 7.5]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 14, 12), pillarMat);
      p.position.set(sx, 7, 0);
      this.cpGroup.add(p);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(15.6, 1.1, 0.4), pillarMat);
    banner.position.set(0, 13.5, 0);
    this.cpGroup.add(banner);

    const curtain = new THREE.Mesh(new THREE.PlaneGeometry(15, 13), flareMat);
    curtain.position.set(0, 6.5, 0);
    this.cpGroup.add(curtain);

    this.scene.add(this.cpGroup);
  }

  startChallenge(defOrId, playerVehicle) {
    const def = typeof defOrId === 'string' ? CHALLENGE_DEFS.find((c) => c.id === defOrId) : defOrId;
    if (!def || !playerVehicle) return;

    const sy = this.terrain.heightAt(def.start.x, def.start.z) + 0.6;
    playerVehicle.reset({ x: def.start.x, y: sy, z: def.start.z }, def.start.yaw);
    playerVehicle.refuel();

    this.active = {
      def,
      elapsed: 0,
      cpIndex: 0,
      driftPoints: 0,
      distanceMeters: 0,
      targetPos: null,
    };

    for (const m of this.startMarkers) {
      m.ring.visible = false;
      m.beacon.visible = false;
    }

    this._positionTargetGate();
  }

  abortChallenge() {
    this.active = null;
    this.cpGroup.visible = false;
    for (const m of this.startMarkers) {
      m.ring.visible = true;
      m.beacon.visible = true;
    }
  }

  _positionTargetGate() {
    if (!this.active) {
      this.cpGroup.visible = false;
      return;
    }
    const { def, cpIndex } = this.active;
    let pt = null;
    if (def.checkpoints && cpIndex < def.checkpoints.length) {
      pt = def.checkpoints[cpIndex];
    } else if (def.radarGate) {
      pt = def.radarGate;
    }

    if (pt) {
      // Mountain tunnel radar gate sits at tunnel deck y = 11.0m!
      const gy = def.id === 'tunnel_speed_trap' ? 11.0 : this.terrain.heightAt(pt[0], pt[1]);
      this.cpGroup.position.set(pt[0], gy, pt[1]);
      this.cpGroup.visible = true;
      this.active.targetPos = new THREE.Vector3(pt[0], gy, pt[1]);
    } else {
      this.cpGroup.visible = false;
      this.active.targetPos = null;
    }
  }

  update(dt, playerVehicle) {
    if (!playerVehicle) return;
    const pos = playerVehicle.position;
    const phys = playerVehicle.physics;

    // Pulse start rings in Free Roam & check proximity for quick-start prompt ('E' / UI button)
    if (!this.active) {
      this.nearbyStartDef = null;
      const t = performance.now() * 0.003;
      for (const m of this.startMarkers) {
        m.ring.scale.setScalar(1 + Math.sin(t) * 0.05);
        if (pos.distanceTo(m.pos) < 8.5) {
          this.nearbyStartDef = m.def;
        }
      }
      return;
    }

    const act = this.active;
    const def = act.def;
    act.elapsed += dt;
    act.distanceMeters += phys.speedAbs * dt;

    // Drift score accumulation during Drift Challenge
    const speedKmh = Math.abs(playerVehicle.speedKmh);
    if (def.type === 'drift' && phys.groundedCount >= 2 && speedKmh > 28 && phys.speed > 3) {
      const slip = Math.abs(Math.atan2(phys.lateralSpeed, Math.abs(phys.speed)));
      if (slip > 0.19 && slip < 1.35) {
        act.driftPoints += dt * speedKmh * slip * 5.8;
      }
    }

    // Checkpoint / Speed Trap crossing detection
    if (act.targetPos) {
      const d2d = Math.hypot(pos.x - act.targetPos.x, pos.z - act.targetPos.z);
      if (d2d < 13.5) {
        if (def.type === 'speed') {
          this._finishChallenge(speedKmh);
          return;
        } else if (def.checkpoints) {
          act.cpIndex++;
          if (act.cpIndex >= def.checkpoints.length) {
            this._finishChallenge(act.elapsed);
            return;
          }
          this._positionTargetGate();
        }
      }
    }

    // Time-limited challenges (Drift, Distance, Speed Trap timeout)
    if (def.timeLimit && act.elapsed >= def.timeLimit) {
      if (def.type === 'drift') this._finishChallenge(Math.round(act.driftPoints));
      else if (def.type === 'distance') this._finishChallenge(Math.round(act.distanceMeters));
      else this._finishChallenge(0, true); // Speed trap timed out
    }
  }

  _finishChallenge(scoreValue, timedOut = false) {
    const def = this.active.def;
    this.abortChallenge();

    let medal = 'None';
    let reward = 1500;

    if (!timedOut) {
      if (def.lowerIsBetter) {
        if (scoreValue <= def.gold) {
          medal = 'GOLD';
          reward = def.rewardGold;
        } else if (scoreValue <= def.silver) {
          medal = 'SILVER';
          reward = Math.round(def.rewardGold * 0.65);
        } else if (scoreValue <= def.bronze) {
          medal = 'BRONZE';
          reward = Math.round(def.rewardGold * 0.4);
        }
      } else {
        if (scoreValue >= def.gold) {
          medal = 'GOLD';
          reward = def.rewardGold;
        } else if (scoreValue >= def.silver) {
          medal = 'SILVER';
          reward = Math.round(def.rewardGold * 0.65);
        } else if (scoreValue >= def.bronze) {
          medal = 'BRONZE';
          reward = Math.round(def.rewardGold * 0.4);
        }
      }
    } else {
      reward = 0;
    }

    // Update personal best record
    const records = this.save.progression.records;
    const prev = records[def.id];
    let isNewRecord = false;
    if (!timedOut) {
      if (!prev || (def.lowerIsBetter ? scoreValue < prev.best : scoreValue > prev.best)) {
        records[def.id] = { best: scoreValue, medal };
        isNewRecord = true;
      }
      this.save.progression.stats.challengesCompleted++;
      this.save.addCredits(reward);
    }

    const formattedScore =
      def.type === 'checkpoint' || def.type === 'timetrial'
        ? formatTime(scoreValue)
        : def.type === 'speed'
          ? `${scoreValue.toFixed(1)} km/h`
          : def.type === 'drift'
            ? `${Math.round(scoreValue).toLocaleString()} pts`
            : `${(scoreValue / 1000).toFixed(2)} km`;

    this.onEventComplete?.({
      def,
      medal,
      reward,
      formattedScore,
      isNewRecord,
      timedOut,
    });
  }
}
