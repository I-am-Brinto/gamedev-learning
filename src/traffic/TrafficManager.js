import * as THREE from 'three';
import { NPC_VEHICLES } from '../vehicles/VehicleDefs.js';
import { TrafficVehicle } from './TrafficVehicle.js';
import { TrafficAI } from './TrafficAI.js';

/**
 * Manages the AI NPC Traffic pool (distance-based spawning/despawning around player),
 * 3D intersection Traffic Signal poles with live Red/Yellow/Green lights, and per-step physics updates.
 */
export class TrafficManager {
  constructor(pw, scene, roadSystem, maxActive = 24) {
    this.pw = pw;
    this.scene = scene;
    this.roads = roadSystem;
    this.maxActive = maxActive;

    // Signal cycle: 0..14s NS Green, 14..17s NS Yellow, 17..18.5s All-Red,
    //               18.5..32.5s EW Green, 32.5..35.5s EW Yellow, 35.5..37s All-Red
    this.cycleDuration = 37.0;
    this.signalClock = 0;
    this.signalVisuals = [];
    this._buildTrafficLightProps();

    // Pre-allocate object pool of 34 NPC vehicles distributed across Sedans, Hatchbacks, SUVs, Sports Coupes, Trucks & Buses
    const weightedDefs = [
      NPC_VEHICLES[0], // Sedan
      NPC_VEHICLES[1], // Hatchback
      NPC_VEHICLES[2], // SUV
      NPC_VEHICLES[3], // Sports Coupe
      NPC_VEHICLES[0],
      NPC_VEHICLES[2],
      NPC_VEHICLES[4], // Box Truck
      NPC_VEHICLES[1],
      NPC_VEHICLES[5], // City Bus
      NPC_VEHICLES[3],
    ];
    this.poolSize = 34;
    this.pool = [];
    for (let i = 0; i < this.poolSize; i++) {
      const def = weightedDefs[i % weightedDefs.length];
      this.pool.push(new TrafficVehicle(pw, scene, def, i));
    }

    this._spawnTimer = 0;
  }

  setMaxActive(count) {
    this.maxActive = Math.min(this.poolSize, Math.max(0, count));
  }

  get activeCount() {
    let n = 0;
    for (const npc of this.pool) if (npc.active) n++;
    return n;
  }

  _buildTrafficLightProps() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.7, roughness: 0.4 });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.6 });

    this.matRedOn = new THREE.MeshBasicMaterial({ color: 0xff2626 });
    this.matYellowOn = new THREE.MeshBasicMaterial({ color: 0xffbe1a });
    this.matGreenOn = new THREE.MeshBasicMaterial({ color: 0x18e666 });
    this.matLampOff = new THREE.MeshStandardMaterial({ color: 0x1f2328, roughness: 0.5 });

    const lampGeom = new THREE.SphereGeometry(0.14, 10, 10);

    for (const node of this.roads.intersections) {
      // Only place 4-corner traffic signal masts on urban/arterial multi-way intersections
      if (node.incoming.length < 3) continue;
      const phaseOffset = ((node.x + node.z) * 0.03) % this.cycleDuration;

      // 4 corners: NE (faces Northbound/Southbound), SW (faces NS), NW (faces EW), SE (faces EW)
      const corners = [
        { dx: 11.5, dz: 11.5, axis: 'NS', yaw: 0 },
        { dx: -11.5, dz: -11.5, axis: 'NS', yaw: Math.PI },
        { dx: -11.5, dz: 11.5, axis: 'EW', yaw: Math.PI * 0.5 },
        { dx: 11.5, dz: -11.5, axis: 'EW', yaw: -Math.PI * 0.5 },
      ];

      const heads = [];
      for (const c of corners) {
        const g = new THREE.Group();
        g.position.set(node.x + c.dx, node.y, node.z + c.dz);
        g.rotation.y = c.yaw;

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 5.6, 8), poleMat);
        pole.position.y = 2.8;
        g.add(pole);

        const arm = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 0.12), poleMat);
        arm.position.set(-1.8, 5.4, 0);
        g.add(arm);

        const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.12, 0.34), boxMat);
        housing.position.set(-3.2, 5.1, 0);
        g.add(housing);

        const rLamp = new THREE.Mesh(lampGeom, this.matLampOff);
        rLamp.position.set(-3.2, 5.42, 0.14);
        const yLamp = new THREE.Mesh(lampGeom, this.matLampOff);
        yLamp.position.set(-3.2, 5.1, 0.14);
        const gLamp = new THREE.Mesh(lampGeom, this.matLampOff);
        gLamp.position.set(-3.2, 4.78, 0.14);
        g.add(rLamp, yLamp, gLamp);

        this.scene.add(g);
        heads.push({ axis: c.axis, rLamp, yLamp, gLamp });
      }

      this.signalVisuals.push({ node, phaseOffset: Math.abs(phaseOffset), heads });
    }
  }

  /** Return `'green' | 'yellow' | 'red'` for a given incoming lane at its target intersection. */
  getSignalForLane(lane) {
    const node = lane.toNode;
    if (!node.signalized) return 'green';
    const phaseOffset = Math.abs(((node.x + node.z) * 0.03) % this.cycleDuration);
    const t = (this.signalClock + phaseOffset) % this.cycleDuration;

    // Determine whether lane approaches predominantly North-South (|cos(exitHeading)| > |sin(exitHeading)|) or East-West
    const isNS = Math.abs(Math.cos(lane.exitHeading)) >= Math.abs(Math.sin(lane.exitHeading));
    if (isNS) {
      if (t < 14.0) return 'green';
      if (t < 17.0) return 'yellow';
      return 'red';
    } else {
      if (t >= 18.5 && t < 32.5) return 'green';
      if (t >= 32.5 && t < 35.5) return 'yellow';
      return 'red';
    }
  }

  _updateSignalLights() {
    for (const sv of this.signalVisuals) {
      const t = (this.signalClock + sv.phaseOffset) % this.cycleDuration;
      const nsState = t < 14 ? 'G' : t < 17 ? 'Y' : 'R';
      const ewState = t >= 18.5 && t < 32.5 ? 'G' : t >= 32.5 && t < 35.5 ? 'Y' : 'R';

      for (const h of sv.heads) {
        const st = h.axis === 'NS' ? nsState : ewState;
        h.rLamp.material = st === 'R' ? this.matRedOn : this.matLampOff;
        h.yLamp.material = st === 'Y' ? this.matYellowOn : this.matLampOff;
        h.gLamp.material = st === 'G' ? this.matGreenOn : this.matLampOff;
      }
    }
  }

  /** Pre-seed initial traffic around player spawn on world start. */
  populateInitial(playerPos) {
    for (let i = 0; i < this.maxActive; i++) {
      this._trySpawnOne(playerPos, 35, 220);
    }
  }

  stepPhysics(dt, playerVehicle, wetness = 0) {
    this.signalClock = (this.signalClock + dt) % (this.cycleDuration * 100);
    const playerPos = playerVehicle ? playerVehicle.position : new THREE.Vector3();

    // Despawn NPCs beyond 285m (or fallen off map) and spawn fresh ones 80..240m around player
    this._spawnTimer -= dt;
    if (this._spawnTimer <= 0) {
      this._spawnTimer = 0.22;
      this._updateSignalLights();

      let active = 0;
      for (const npc of this.pool) {
        if (!npc.active) continue;
        const d = npc.vehicle.position.distanceTo(playerPos);
        if (d > 295 || npc.vehicle.position.y < -15 || active >= this.maxActive) {
          npc.deactivate();
        } else {
          active++;
        }
      }
      if (active < this.maxActive) {
        this._trySpawnOne(playerPos, 82, 245);
      }
    }

    const sigQuery = (ln) => this.getSignalForLane(ln);
    // Run AI guidance at 30 Hz (staggered across pool every 4 physics ticks!) while physics steps at full 120 Hz!
    this._aiTick = ((this._aiTick || 0) + 1) % 4;
    for (let i = 0; i < this.pool.length; i++) {
      const npc = this.pool[i];
      if (!npc.active) continue;
      npc.vehicle.physics.wetness = wetness;
      if (i % 4 === this._aiTick) {
        npc.controls = TrafficAI.computeControls(dt * 4, npc, this.pool, playerVehicle, sigQuery);
      }
      npc.vehicle.stepPhysics(dt, npc.controls);
    }
  }

  syncVisuals(nightFactor, fogDensity, dt = 0.016) {
    for (const npc of this.pool) {
      if (!npc.active) continue;
      npc.vehicle.syncVisuals(nightFactor, fogDensity, 'KMH', dt);
    }
  }

  _trySpawnOne(playerPos, minDist, maxDist) {
    const freeNpc = this.pool.find((n) => !n.active);
    if (!freeNpc) return false;

    const lanes = this.roads.lanes;
    if (!lanes.length) return false;

    // Sample candidate lanes to find one in [minDist, maxDist] clear of all other vehicles
    for (let attempt = 0; attempt < 22; attempt++) {
      const lane = lanes[Math.floor(Math.random() * lanes.length)];
      if (lane.points.length < 3) continue;
      const idx = Math.floor(Math.random() * (lane.points.length - 2));
      const p0 = lane.points[idx];
      const p1 = lane.points[idx + 1];
      const dist = p0.distanceTo(playerPos);
      if (dist < minDist || dist > maxDist) continue;

      // Ensure at least 16m spacing from any active NPC or player
      let clear = true;
      for (const other of this.pool) {
        if (other.active && other.vehicle.position.distanceTo(p0) < 17) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      const initSpeed = Math.min(lane.speedLimit * 0.72, 16);
      freeNpc.activate(lane, idx + 1, { x: p0.x, y: p0.y + 0.52, z: p0.z }, yaw, initSpeed);
      return true;
    }
    return false;
  }
}
