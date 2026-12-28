import * as THREE from 'three';
import { fbm2, lerp, smoothstep } from '../utils/math.js';
import { getTerrainDetailTexture } from '../render/ProceduralTextures.js';
import { rawTerrainHeight, WORLD_HALF, WORLD_SIZE } from './RoadSystem.js';

/**
 * Heightfield Terrain with road-shoulder grading, biome vertex coloring (urban turf, lush grass,
 * gravel/dirt road shoulders, sandy riverbanks, rocky mountain slopes, snow-dusted peaks),
 * water river plane, 6×6 chunked visual meshes for frustum culling, and Rapier heightfield physics.
 */
export class Terrain {
  constructor(roadSystem) {
    this.roads = roadSystem;
    this.cells = 240; // 240x240 cells across 2400m -> 10m cell resolution
    this.cellSize = WORLD_SIZE / this.cells;
    this.stride = this.cells + 1;
    // Rapier heightfield ordering confirmed earlier: heights[zi + xi * (nrows + 1)]
    // where nrows = Z subdivisions, ncols = X subdivisions
    this.heights = new Float32Array(this.stride * this.stride);
    this.surfaces = new Uint8Array(this.stride * this.stride); // 0=grass, 1=dirt, 2=sand, 3=rock, 4=snow, 5=gravel

    this._generateHeights();
  }

  _generateHeights() {
    const N = this.cells;
    const S = this.stride;
    for (let xi = 0; xi <= N; xi++) {
      const wx = -WORLD_HALF + xi * this.cellSize;
      for (let zi = 0; zi <= N; zi++) {
        const wz = -WORLD_HALF + zi * this.cellSize;
        let h = rawTerrainHeight(wx, wz);
        let surf = 0; // grass

        // Biome classification
        if (h < -0.2) surf = 2; // sandy riverbank / bed
        else if (h > 58) surf = 4; // alpine snow
        else if (h > 28) surf = 3; // mountain rock

        // Grade terrain smoothly to match nearby ground-level roads (excluding elevated bridges!)
        const near = this.roads.queryNearestRoad(wx, wz, true);
        if (near) {
          const seg = near.seg;
          const inner = seg.halfWidth + (seg.sidewalk ? 3.2 : 1.8);
          const outer = inner + (seg.tunnel ? 14 : 26);
          if (near.d < outer) {
            const blend = 1 - smoothstep(inner, outer, near.d);
            // Road mesh sits at near.y + 0.04; keep terrain slightly underneath at near.y - 0.08
            const targetY = near.y - 0.08;
            h = lerp(h, targetY, blend);
            if (near.d < inner + 4.5 && seg.surface === 'gravel') surf = 5;
            else if (near.d < inner + 3.0 && !seg.sidewalk) surf = 1; // dirt shoulder
          }
        }

        const idx = zi + xi * S;
        this.heights[idx] = h;
        this.surfaces[idx] = surf;
      }
    }
  }

  /** Bilinear terrain height lookup at any world (x, z). */
  heightAt(x, z) {
    const fx = (x + WORLD_HALF) / this.cellSize;
    const fz = (z + WORLD_HALF) / this.cellSize;
    const xi = Math.max(0, Math.min(this.cells - 1, Math.floor(fx)));
    const zi = Math.max(0, Math.min(this.cells - 1, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - xi));
    const tz = Math.max(0, Math.min(1, fz - zi));
    const S = this.stride;
    const h00 = this.heights[zi + xi * S];
    const h10 = this.heights[zi + (xi + 1) * S];
    const h01 = this.heights[zi + 1 + xi * S];
    const h11 = this.heights[zi + 1 + (xi + 1) * S];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }

  /** Surface name resolver wired into `PhysicsWorld.surfaceResolver` for off-road tire physics. */
  surfaceAt(x, z) {
    const xi = Math.max(0, Math.min(this.cells, Math.round((x + WORLD_HALF) / this.cellSize)));
    const zi = Math.max(0, Math.min(this.cells, Math.round((z + WORLD_HALF) / this.cellSize)));
    const code = this.surfaces[zi + xi * this.stride];
    switch (code) {
      case 1:
        return 'dirt';
      case 2:
        return 'sand';
      case 3:
        return 'rock';
      case 4:
        return 'snow';
      case 5:
        return 'gravel';
      default:
        return 'grass';
    }
  }

  buildMeshesAndPhysics(scene, pw) {
    // 1. Rapier physics heightfield collider + perimeter boundary guardrails so player cannot drive off the world
    pw.addHeightfield(
      this.cells,
      this.cells,
      this.heights,
      { x: WORLD_SIZE, y: 1, z: WORLD_SIZE },
      { kind: 'terrain', surface: 'grass' }
    );
    pw.surfaceResolver = (x, z) => this.surfaceAt(x, z);

    const bound = WORLD_HALF - 18;
    pw.addStaticBox(0, 15, bound, bound, 25, 2, { kind: 'boundary', surface: 'concrete' });
    pw.addStaticBox(0, 15, -bound, bound, 25, 2, { kind: 'boundary', surface: 'concrete' });
    pw.addStaticBox(bound, 15, 0, 2, 25, bound, { kind: 'boundary', surface: 'concrete' });
    pw.addStaticBox(-bound, 15, 0, 2, 25, bound, { kind: 'boundary', surface: 'concrete' });

    // 2. Chunked visual terrain (6x6 = 36 chunks of 400x400m) for efficient frustum culling!
    const group = new THREE.Group();
    group.name = 'TerrainChunks';
    scene.add(group);

    const mat = new THREE.MeshStandardMaterial({
      map: getTerrainDetailTexture(),
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    });

    const CHUNKS = 6;
    const cellsPerChunk = this.cells / CHUNKS; // 40
    const S = this.stride;
    const cTmp = new THREE.Color();

    const palette = {
      grassLush: new THREE.Color(0x366929),
      grassDry: new THREE.Color(0x5c7532),
      urbanTurf: new THREE.Color(0x3b6e2f),
      dirt: new THREE.Color(0x735941),
      sand: new THREE.Color(0xb09b73),
      rock: new THREE.Color(0x595856),
      snow: new THREE.Color(0xeef3f8),
    };

    this.chunkMeshes = [];
    for (let cx = 0; cx < CHUNKS; cx++) {
      for (let cz = 0; cz < CHUNKS; cz++) {
        const x0 = cx * cellsPerChunk;
        const z0 = cz * cellsPerChunk;
        const vStride = cellsPerChunk + 1;
        const vCount = vStride * vStride;
        const pos = new Float32Array(vCount * 3);
        const uvs = new Float32Array(vCount * 2);
        const cols = new Float32Array(vCount * 3);
        const indices = [];

        let p = 0;
        for (let lx = 0; lx <= cellsPerChunk; lx++) {
          const xi = x0 + lx;
          const wx = -WORLD_HALF + xi * this.cellSize;
          for (let lz = 0; lz <= cellsPerChunk; lz++) {
            const zi = z0 + lz;
            const wz = -WORLD_HALF + zi * this.cellSize;
            const wy = this.heights[zi + xi * S];
            const surf = this.surfaces[zi + xi * S];

            pos[p * 3] = wx;
            pos[p * 3 + 1] = wy;
            pos[p * 3 + 2] = wz;

            uvs[p * 2] = (wx + WORLD_HALF) / 24;
            uvs[p * 2 + 1] = (wz + WORLD_HALF) / 24;

            // Natural macro variation across hills, meadows, sand, rock & snow
            const patch = fbm2(wx * 0.008, wz * 0.008, 3, 2, 0.5, 91);
            cTmp.copy(palette.grassLush).lerp(palette.grassDry, patch * 0.75);
            if (Math.abs(wx) < 300 && Math.abs(wz) < 270) cTmp.lerp(palette.urbanTurf, 0.5);
            if (surf === 1 || surf === 5) cTmp.lerp(palette.dirt, 0.65);
            if (wy < 0.6) cTmp.lerp(palette.sand, 1 - smoothstep(-1.2, 0.6, wy));
            if (wy > 22) cTmp.lerp(palette.rock, smoothstep(22, 36, wy));
            if (wy > 54) cTmp.lerp(palette.snow, smoothstep(54, 68, wy));

            cols[p * 3] = cTmp.r;
            cols[p * 3 + 1] = cTmp.g;
            cols[p * 3 + 2] = cTmp.b;
            p++;
          }
        }

        for (let lx = 0; lx < cellsPerChunk; lx++) {
          for (let lz = 0; lz < cellsPerChunk; lz++) {
            const a = lx * vStride + lz;
            const b = a + 1;
            const c = (lx + 1) * vStride + lz;
            const d = c + 1;
            indices.push(a, b, c, b, d, c);
          }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geom.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        geom.setIndex(indices);
        geom.computeVertexNormals();
        geom.computeBoundingSphere();

        const mesh = new THREE.Mesh(geom, mat);
        mesh.receiveShadow = true;
        group.add(mesh);
        this.chunkMeshes.push(mesh);
      }
    }

    // 3. Scenic River Water Plane filling the western valley channel at y = -1.4m
    const waterGeom = new THREE.PlaneGeometry(420, 1750);
    waterGeom.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x164963,
      roughness: 0.12,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.88,
    });
    const water = new THREE.Mesh(waterGeom, this.waterMat);
    water.position.set(-430, -1.4, -340);
    water.receiveShadow = true;
    scene.add(water);
  }
}
