import * as THREE from 'three';
import { RoadSystem } from './RoadSystem.js';
import { Terrain } from './Terrain.js';
import { EnvironmentBuilder } from './Environment.js';

/**
 * Coordinates the Open World: RoadSystem, Heightfield Terrain, Chunk-Streamed Environment,
 * Gas Station Refuel/Service triggers, and pooled nearest-player nighttime Street PointLights.
 */
export class WorldManager {
  constructor(sceneManager, pw, weather) {
    this.sm = sceneManager;
    this.scene = sceneManager.scene;
    this.pw = pw;
    this.weather = weather;

    this.roads = new RoadSystem();
    this.terrain = new Terrain(this.roads);
    this.env = new EnvironmentBuilder(this.terrain, this.roads);

    this.terrain.buildMeshesAndPhysics(this.scene, pw);
    const roadOut = this.roads.buildMeshesAndPhysics(this.scene, pw, weather);
    this.tunnelLights = roadOut.tunnelLights;
    this.env.build(this.scene, pw, sceneManager.preset.vegetationDensity);

    // Pool of 6 dynamic PointLights moved automatically to the closest street lamps around the player at night!
    // Gives real street-light pools on the car bodywork & wet asphalt at night without blowing the WebGL uniform budget.
    this.lampPool = [];
    for (let i = 0; i < 6; i++) {
      const pl = new THREE.PointLight(0xffc97a, 0, 34, 1.6);
      this.scene.add(pl);
      this.lampPool.push(pl);
    }
    this._lampSortTimer = 0;
  }

  /** Safe spawn point on Central Boulevard facing North toward the Downtown skyline & Northern Mountains. */
  getDefaultSpawn() {
    const y = this.terrain.heightAt(3.75, -130) + 0.55;
    return { position: { x: 3.75, y, z: -130 }, yaw: 0 };
  }

  /** Find nearest safe road position & heading for 'R' Vehicle Reset. */
  getSafeResetTransform(pos, currentYaw = 0) {
    const near = this.roads.queryNearestRoad(pos.x, pos.z, false);
    if (!near) {
      return {
        position: { x: pos.x, y: this.terrain.heightAt(pos.x, pos.z) + 0.75, z: pos.z },
        yaw: currentYaw,
      };
    }
    const tYaw = Math.atan2(near.tangent.x, near.tangent.z);
    // Pick direction along road closest to current facing
    const diff = Math.cos(currentYaw - tYaw);
    const yaw = diff >= 0 ? tYaw : tYaw + Math.PI;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const laneOff = near.seg.laneWidth * 0.5;
    return {
      position: {
        x: near.x + rightX * laneOff,
        y: near.y + 0.65,
        z: near.z + rightZ * laneOff,
      },
      yaw,
    };
  }

  /** Check if player is stopped inside a Gas Station forecourt. */
  getActiveGasStation(pos) {
    for (const gs of this.env.gasStations) {
      if (pos.distanceTo(gs.position) <= gs.radius) return gs;
    }
    return null;
  }

  update(dt, focusPos, nightFactor) {
    this.env.update(focusPos, nightFactor, this.sm.preset.drawDistance);

    // Pooled dynamic street-lamp PointLights at night
    const lampActive = nightFactor > 0.25;
    if (!lampActive) {
      for (const pl of this.lampPool) {
        if (pl.intensity > 0) pl.intensity = 0;
      }
      return;
    }

    this._lampSortTimer -= dt;
    if (this._lampSortTimer <= 0) {
      this._lampSortTimer = 0.35;
      const lamps = this.env.streetLampPositions;
      // Partial top-6 nearest selection in O(N) without allocating/sorting full array
      const bestDist = new Float32Array(6).fill(Infinity);
      const bestIdx = new Int32Array(6).fill(-1);

      for (let i = 0; i < lamps.length; i++) {
        const lp = lamps[i];
        const dx = lp.x - focusPos.x;
        const dz = lp.z - focusPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 85 * 85 || d2 >= bestDist[5]) continue;

        let slot = 5;
        while (slot > 0 && d2 < bestDist[slot - 1]) {
          bestDist[slot] = bestDist[slot - 1];
          bestIdx[slot] = bestIdx[slot - 1];
          slot--;
        }
        bestDist[slot] = d2;
        bestIdx[slot] = i;
      }

      const targetIntensity = Math.min(1, (nightFactor - 0.25) / 0.3) * 26;
      for (let k = 0; k < 6; k++) {
        const pl = this.lampPool[k];
        if (bestIdx[k] >= 0) {
          pl.position.copy(lamps[bestIdx[k]]);
          pl.intensity = targetIntensity;
        } else {
          pl.intensity = 0;
        }
      }
    }
  }
}
