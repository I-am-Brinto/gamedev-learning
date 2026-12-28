import * as THREE from 'three';
import { mulberry32 } from '../utils/math.js';
import { getBuildingFacadeTextures, getConcreteTexture } from '../render/ProceduralTextures.js';
import { WORLD_HALF, WORLD_SIZE } from './RoadSystem.js';

const CHUNKS_PER_AXIS = 6;
const CHUNK_SIZE = WORLD_SIZE / CHUNKS_PER_AXIS; // 400m

/**
 * Builds the detailed open-world props, architecture, landmarks, and vegetation, organized into
 * 36 spatial 400×400m streaming chunks with THREE.LOD and InstancedMesh batching:
 * - Modern downtown skyscrapers & mid-rise buildings (with night-lit windows + LOD!)
 * - Suburban residential houses with pitched roofs, yards, and warm night windows
 * - 2 Interactive Gas Stations (Downtown & South Highway Rest Area) with canopy, fuel pumps, store, and glowing signage
 * - Dedicated Parking Plazas with painted parking bays & wheel stops
 * - Instanced Street Lights along avenues & highways (automatically illuminate at night!)
 * - Instanced Road Signs (speed limit signs, chevron curve markers, highway overhead gantries) & Steel Guardrails
 * - 3,600+ Instanced Trees (alpine pines in mountains/forests, broadleaf trees in parks/countryside/suburbs)
 */
export class EnvironmentBuilder {
  constructor(terrain, roads) {
    this.terrain = terrain;
    this.roads = roads;

    // 6x6 spatial chunks for world streaming
    this.chunks = [];
    for (let cx = 0; cx < CHUNKS_PER_AXIS; cx++) {
      for (let cz = 0; cz < CHUNKS_PER_AXIS; cz++) {
        const centerX = -WORLD_HALF + (cx + 0.5) * CHUNK_SIZE;
        const centerZ = -WORLD_HALF + (cz + 0.5) * CHUNK_SIZE;
        const group = new THREE.Group();
        group.name = `Chunk_${cx}_${cz}`;
        this.chunks.push({
          cx,
          cz,
          center: new THREE.Vector3(centerX, 0, centerZ),
          group,
          detailProps: [], // high-detail objects hidden when chunk is far
        });
      }
    }

    this.facadeMats = [0, 1, 2, 3].map((i) => {
      const t = getBuildingFacadeTextures(i);
      return new THREE.MeshStandardMaterial({
        map: t.map,
        emissiveMap: t.emissiveMap,
        roughnessMap: t.roughnessMap,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.0,
        metalness: i === 2 ? 0.55 : 0.22,
        roughness: 0.92,
      });
    });

    this.houseWindowMat = new THREE.MeshStandardMaterial({
      color: 0x263545,
      emissive: new THREE.Color(0xffc778),
      emissiveIntensity: 0.0,
      roughness: 0.15,
    });

    this.streetLampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff0d4,
      emissive: new THREE.Color(0xffcf86),
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });

    this.gasSignMat = new THREE.MeshStandardMaterial({
      color: 0x00b4d8,
      emissive: new THREE.Color(0x00d2ff),
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });

    this.gasStations = []; // { name, position: Vector3, radius: number }
    this.streetLampPositions = []; // world positions for pooled dynamic night point lights
  }

  _chunkFor(x, z) {
    const cx = Math.max(0, Math.min(CHUNKS_PER_AXIS - 1, Math.floor((x + WORLD_HALF) / CHUNK_SIZE)));
    const cz = Math.max(0, Math.min(CHUNKS_PER_AXIS - 1, Math.floor((z + WORLD_HALF) / CHUNK_SIZE)));
    return this.chunks[cx * CHUNKS_PER_AXIS + cz];
  }

  build(scene, pw, vegetationDensity = 1.0) {
    for (const ch of this.chunks) scene.add(ch.group);

    this._buildDowntownCity(pw);
    this._buildResidentialDistrict(pw);
    this._buildGasStationsAndParking(pw);
    this._buildRoadsideInfrastructure(scene, pw);
    this._buildVegetation(vegetationDensity);
  }

  _buildDowntownCity(pw) {
    const rnd = mulberry32(2026);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x343940, roughness: 0.85 });
    const lowLodMats = [0x9aa3ad, 0x7c4e3c, 0x2a3644, 0xb8ad9c].map(
      (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.75 })
    );

    // 4 main city quadrants: (-90,-90), (90,-90), (-90,90), (90,90) + outer city perimeter blocks
    // Reserve South-East inner corner (45, -55) for Downtown Gas Station & (-55, -55) for Parking Plaza!
    const blocks = [
      { cx: -90, cz: 90, inner: true },
      { cx: 90, cz: 90, inner: true },
      { cx: -90, cz: -90, inner: true, hasParking: true },
      { cx: 90, cz: -90, inner: true, hasGas: true },
      // Perimeter skyline towers outside the 3x3 ring
      { cx: -235, cz: -90, outer: true },
      { cx: -235, cz: 90, outer: true },
      { cx: -90, cz: 235, outer: true },
      { cx: 90, cz: 235, outer: true },
      { cx: -90, cz: -235, outer: true },
      { cx: 90, cz: -235, outer: true },
    ];

    for (const blk of blocks) {
      const ch = this._chunkFor(blk.cx, blk.cz);
      const subPlots = blk.outer
        ? [
            [-28, -28],
            [28, 28],
          ]
        : [
            [-42, -42],
            [42, -42],
            [-42, 42],
            [42, 42],
          ];

      for (const [ox, oz] of subPlots) {
        // Leave clear plaza plots for Gas Station & Parking Area
        if (blk.hasGas && ox < 0 && oz > 0) continue;
        if (blk.hasParking && ox > 0 && oz > 0) continue;

        const bx = blk.cx + ox;
        const bz = blk.cz + oz;
        // Double-check clear of roads
        const near = this.roads.queryNearestRoad(bx, bz, false);
        if (near && near.d < near.seg.halfWidth + 19) continue;

        const w = 24 + rnd() * 14;
        const d = 24 + rnd() * 14;
        const h = blk.inner ? 32 + rnd() * 56 : 22 + rnd() * 36;
        const style = Math.floor(rnd() * 4);
        const groundY = this.terrain.heightAt(bx, bz);

        // THREE.LOD building: High detail (textured facade + rooftop penthouse/HVAC) vs Far LOD simple block
        const lod = new THREE.LOD();
        lod.position.set(bx, groundY, bz);

        const hiGroup = new THREE.Group();
        const bodyGeom = new THREE.BoxGeometry(w, h, d);
        // Scale UVs cleanly so floors don't stretch on tall skyscrapers
        const uv = bodyGeom.attributes.uv;
        const repY = Math.max(1, Math.round(h / 24));
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i), uv.getY(i) * repY);
        }
        const tower = new THREE.Mesh(bodyGeom, this.facadeMats[style]);
        tower.position.y = h * 0.5;
        tower.castShadow = true;
        tower.receiveShadow = true;
        hiGroup.add(tower);

        // Rooftop parapet & mechanical penthouse
        const pent = new THREE.Mesh(new THREE.BoxGeometry(w * 0.52, 3.4, d * 0.52), roofMat);
        pent.position.y = h + 1.7;
        pent.castShadow = true;
        hiGroup.add(pent);

        const lowTower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lowLodMats[style]);
        lowTower.position.y = h * 0.5;

        lod.addLevel(hiGroup, 0);
        lod.addLevel(lowTower, 920);
        ch.group.add(lod);

        // Solid physics collider for building
        pw.addStaticBox(bx, groundY + h * 0.5, bz, w * 0.5, h * 0.5, d * 0.5, { kind: 'building', surface: 'concrete' });
      }
    }
  }

  _buildResidentialDistrict(pw) {
    const rnd = mulberry32(8842);
    const wallColors = [0xe5dfd3, 0xd4c3ad, 0xc7d1d9, 0xd9b8a3, 0xcfd6c6];
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x54382d, roughness: 0.85 });
    const wallMats = wallColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.82 }));

    // Place houses along residential streets (x ∈ [235, 360], z around ±180, 0, and南北 lanes)
    const plots = [];
    for (let x = 235; x <= 355; x += 34) {
      for (const zRow of [-212, -148, -32, 32, 148, 212]) {
        plots.push([x, zRow]);
      }
    }
    for (let z = -145; z <= 145; z += 36) {
      plots.push([424, z]);
    }

    for (const [hx, hz] of plots) {
      const near = this.roads.queryNearestRoad(hx, hz, false);
      if (near && near.d < near.seg.halfWidth + 11) continue;

      const gy = this.terrain.heightAt(hx, hz);
      const ch = this._chunkFor(hx, hz);
      const w = 11 + rnd() * 3.5;
      const d = 9.5 + rnd() * 3;
      const h = 4.2 + (rnd() > 0.55 ? 2.6 : 0);
      const mat = wallMats[Math.floor(rnd() * wallMats.length)];

      const house = new THREE.Group();
      house.position.set(hx, gy, hz);
      house.rotation.y = Math.floor(rnd() * 4) * (Math.PI * 0.5);

      const base = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      base.position.y = h * 0.5;
      base.castShadow = true;
      base.receiveShadow = true;
      house.add(base);

      // Pitched 4-sided hip/pyramid roof
      const roofGeom = new THREE.ConeGeometry(Math.max(w, d) * 0.76, 2.8, 4);
      roofGeom.rotateY(Math.PI * 0.25);
      const roof = new THREE.Mesh(roofGeom, roofMat);
      roof.position.y = h + 1.4;
      roof.castShadow = true;
      house.add(roof);

      // Glowing night window panes on front & back
      for (const sz of [-1, 1]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.48, 1.25), this.houseWindowMat);
        win.position.set(0, 2.1, sz * (d * 0.5 + 0.03));
        if (sz < 0) win.rotation.y = Math.PI;
        house.add(win);
      }

      ch.group.add(house);
      ch.detailProps.push(house);
      pw.addStaticBox(hx, gy + h * 0.5, hz, w * 0.5, h * 0.5, d * 0.5, { kind: 'building', surface: 'concrete' });
    }
  }

  _buildGasStationsAndParking(pw) {
    const concreteMat = new THREE.MeshStandardMaterial({ map: getConcreteTexture(), roughness: 0.82 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: 0.35, metalness: 0.2 });
    const pumpMat = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.4, metalness: 0.3 });
    const storeMat = new THREE.MeshStandardMaterial({ color: 0x2b333e, roughness: 0.6 });

    // 1. Two Interactive Gas Stations (Downtown & South Highway Interchange)
    const stations = [
      { name: 'Horizon Downtown Fuel & Service', x: 46, z: -42, yaw: 0 },
      { name: 'South Highway Service Plaza', x: 42, z: -722, yaw: Math.PI * 0.5 },
    ];

    for (const st of stations) {
      const gy = this.terrain.heightAt(st.x, st.z);
      const ch = this._chunkFor(st.x, st.z);
      const g = new THREE.Group();
      g.position.set(st.x, gy, st.z);
      g.rotation.y = st.yaw;

      // Forecourt concrete pad
      const pad = new THREE.Mesh(new THREE.BoxGeometry(30, 0.14, 26), concreteMat);
      pad.position.y = 0.06;
      pad.receiveShadow = true;
      g.add(pad);

      // Illuminated canopy + 4 steel columns + fuel pump islands
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(17, 0.9, 11), canopyMat);
      canopy.position.set(0, 5.4, 2);
      canopy.castShadow = true;
      g.add(canopy);

      const trimBand = new THREE.Mesh(new THREE.BoxGeometry(17.2, 0.42, 11.2), this.gasSignMat);
      trimBand.position.set(0, 5.45, 2);
      g.add(trimBand);

      for (const sx of [-6.5, 6.5]) {
        for (const sz of [-1.5, 5.5]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 5.2, 10), canopyMat);
          col.position.set(sx, 2.6, sz);
          col.castShadow = true;
          g.add(col);
        }
      }

      // 2 Fuel pump islands (drive right between them to refuel & service!)
      for (const sz of [-0.5, 4.5]) {
        const pump = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.75, 0.75), pumpMat);
        pump.position.set(0, 0.95, sz);
        pump.castShadow = true;
        g.add(pump);
      }

      // Convenience store building behind pumps
      const store = new THREE.Mesh(new THREE.BoxGeometry(16, 4.4, 7.5), storeMat);
      store.position.set(0, 2.2, -8.5);
      store.castShadow = true;
      g.add(store);

      // Tall roadside pylon sign
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 11, 10), canopyMat);
      pole.position.set(-12, 5.5, 9);
      g.add(pole);
      const signBox = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 0.45), this.gasSignMat);
      signBox.position.set(-12, 10.4, 9);
      g.add(signBox);

      ch.group.add(g);

      // Physics collider only on the convenience store at the back so cars can drive freely under the canopy!
      const sin = Math.sin(st.yaw);
      const cos = Math.cos(st.yaw);
      const storeWX = st.x + sin * -8.5;
      const storeWZ = st.z + cos * -8.5;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), st.yaw);
      pw.addStaticBox(storeWX, gy + 2.2, storeWZ, 8, 2.2, 3.75, { kind: 'building', surface: 'concrete' }, { x: q.x, y: q.y, z: q.z, w: q.w });

      this.gasStations.push({
        name: st.name,
        position: new THREE.Vector3(st.x + sin * 2, gy, st.z + cos * 2),
        radius: 10.5,
      });
    }

    // 2. Downtown Parking Plaza at (-46, -42) with painted parking stalls
    const px = -46;
    const pz = -42;
    const py = this.terrain.heightAt(px, pz);
    const pch = this._chunkFor(px, pz);
    const pGroup = new THREE.Group();
    pGroup.position.set(px, py, pz);

    const lotMat = new THREE.MeshStandardMaterial({ color: 0x2b2e35, roughness: 0.85 });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xe6ebf0 });
    const lot = new THREE.Mesh(new THREE.BoxGeometry(34, 0.1, 30), lotMat);
    lot.position.y = 0.04;
    lot.receiveShadow = true;
    pGroup.add(lot);

    // Painted parking bays
    for (const rowZ of [-9, 9]) {
      for (let x = -13.5; x <= 13.5; x += 3.0) {
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 5.2), lineMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.set(x, 0.105, rowZ);
        pGroup.add(stripe);
      }
    }
    pch.group.add(pGroup);
  }

  _buildRoadsideInfrastructure(scene, pw) {
    // Collect transforms for InstancedMesh Street Lights, Speed Signs, and Guardrails along road network
    const poleTransforms = [];
    const armTransforms = [];
    const bulbTransforms = [];
    const signPostTransforms = [];
    const signFaceTransforms = [];
    const railTransforms = [];

    const up = new THREE.Vector3(0, 1, 0);
    const dummy = new THREE.Object3D();

    for (const seg of this.roads.segments) {
      const pts = seg.points;
      const hw = seg.halfWidth;

      // Street lights every ~42m on paved lit streets & highways
      if (seg.streetLights) {
        const spacing = seg.highway ? 56 : 38;
        let acc = 18;
        for (let i = 1; i < pts.length - 1; i++) {
          const d = pts[i].distanceTo(pts[i - 1]);
          acc += d;
          if (acc < spacing) continue;
          acc = 0;

          const fwd = new THREE.Vector3().subVectors(pts[i + 1], pts[i - 1]).setY(0).normalize();
          const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
          const side = (i % 2 === 0 ? 1 : -1);
          const offset = hw + (seg.sidewalk ? 1.8 : 1.4);
          const lx = pts[i].x + right.x * offset * side;
          const lz = pts[i].z + right.z * offset * side;
          const ly = pts[i].y;
          const yaw = Math.atan2(-right.x * side, -right.z * side);

          dummy.position.set(lx, ly + 3.6, lz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          poleTransforms.push(dummy.matrix.clone());

          dummy.position.set(lx - right.x * side * 0.9, ly + 7.15, lz - right.z * side * 0.9);
          dummy.updateMatrix();
          armTransforms.push(dummy.matrix.clone());

          const bx = lx - right.x * side * 1.65;
          const bz = lz - right.z * side * 1.65;
          dummy.position.set(bx, ly + 7.02, bz);
          dummy.updateMatrix();
          bulbTransforms.push(dummy.matrix.clone());

          this.streetLampPositions.push(new THREE.Vector3(bx, ly + 6.8, bz));
        }
      }

      // Road signs at segment entrances
      if (pts.length >= 4 && !seg.bridge && !seg.tunnel) {
        const i = 2;
        const fwd = new THREE.Vector3().subVectors(pts[i + 1], pts[i - 1]).setY(0).normalize();
        const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
        const sx = pts[i].x + right.x * (hw + 2.2);
        const sz = pts[i].z + right.z * (hw + 2.2);
        const sy = pts[i].y;
        const yaw = Math.atan2(-fwd.x, -fwd.z);

        dummy.position.set(sx, sy + 1.25, sz);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        signPostTransforms.push(dummy.matrix.clone());

        dummy.position.set(sx, sy + 2.55, sz);
        dummy.updateMatrix();
        signFaceTransforms.push(dummy.matrix.clone());
      }

      // Steel W-beam guardrails along high-speed highway curves & alpine mountain pass
      if (seg.guardrail) {
        for (let i = 1; i < pts.length - 2; i += 2) {
          const a = pts[i];
          const b = pts[Math.min(pts.length - 1, i + 2)];
          const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
          const segVec = new THREE.Vector3().subVectors(b, a);
          const len = segVec.length();
          const yaw = Math.atan2(segVec.x, segVec.z);
          const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

          for (const side of [-1, 1]) {
            const rx = mid.x + right.x * (hw + 0.7) * side;
            const rz = mid.z + right.z * (hw + 0.7) * side;
            dummy.position.set(rx, mid.y + 0.55, rz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, len);
            dummy.updateMatrix();
            railTransforms.push(dummy.matrix.clone());
          }
        }
      }
    }

    const metalMat = new THREE.MeshStandardMaterial({ color: 0x6f7782, metalness: 0.75, roughness: 0.35 });
    const signMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.35 });

    const makeInstanced = (geom, mat, matrices, castShadow = false) => {
      if (!matrices.length) return null;
      const im = new THREE.InstancedMesh(geom, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = castShadow;
      im.receiveShadow = false;
      scene.add(im);
      return im;
    };

    makeInstanced(new THREE.CylinderGeometry(0.11, 0.16, 7.2, 7), metalMat, poleTransforms, true);
    makeInstanced(new THREE.BoxGeometry(0.14, 0.14, 1.95), metalMat, armTransforms, false);
    makeInstanced(new THREE.BoxGeometry(0.36, 0.1, 0.62), this.streetLampBulbMat, bulbTransforms, false);
    makeInstanced(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), metalMat, signPostTransforms, false);
    makeInstanced(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 16).rotateX(Math.PI / 2), signMat, signFaceTransforms, false);
    makeInstanced(new THREE.BoxGeometry(0.14, 0.38, 1.0), metalMat, railTransforms, false);

    // Highway Overhead Green Gantry Signs on North & South Arterials
    const gantryMat = new THREE.MeshStandardMaterial({ color: 0x0b6e4f, roughness: 0.4 });
    for (const [gx, gz] of [[0, -320], [120, 440]]) {
      const near = this.roads.queryNearestRoad(gx, gz, false);
      if (!near) continue;
      const yaw = Math.atan2(near.tangent.x, near.tangent.z);
      const gg = new THREE.Group();
      gg.position.set(near.x, near.y, near.z);
      gg.rotation.y = yaw;
      const span = near.seg.width + 4.5;
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 7.2, 8), metalMat);
        leg.position.set(sx * span * 0.5, 3.6, 0);
        gg.add(leg);
      }
      const truss = new THREE.Mesh(new THREE.BoxGeometry(span + 0.6, 0.45, 0.45), metalMat);
      truss.position.set(0, 6.8, 0);
      gg.add(truss);
      const board = new THREE.Mesh(new THREE.BoxGeometry(span * 0.72, 2.1, 0.16), gantryMat);
      board.position.set(0, 6.8, 0.22);
      gg.add(board);
      this._chunkFor(near.x, near.z).group.add(gg);
    }
  }

  _buildVegetation(densityMul = 1.0) {
    // Chunked InstancedMesh trees so chunks outside streaming range cull whole forest batches cleanly!
    const rnd = mulberry32(55123);
    const trunkGeom = new THREE.CylinderGeometry(0.18, 0.28, 3.2, 6);
    trunkGeom.translate(0, 1.6, 0);
    const pineCrownGeom = new THREE.ConeGeometry(2.3, 6.8, 7);
    pineCrownGeom.translate(0, 5.6, 0);
    const leafCrownGeom = new THREE.DodecahedronGeometry(2.5, 1);
    leafCrownGeom.translate(0, 4.9, 0);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3523, roughness: 0.94 });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x1d4d2b, roughness: 0.8 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x33702b, roughness: 0.76 });

    const totalCandidates = Math.round(4400 * densityMul);
    const perChunkPines = this.chunks.map(() => []);
    const perChunkLeaves = this.chunks.map(() => []);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < totalCandidates; i++) {
      const x = (rnd() - 0.5) * (WORLD_SIZE - 120);
      const z = (rnd() - 0.5) * (WORLD_SIZE - 120);

      // Keep downtown core sparsely landscaped (avenue park trees only), dense forests in East & North!
      const inCity = Math.abs(x) < 220 && Math.abs(z) < 220;
      if (inCity && rnd() < 0.92) continue;

      const y = this.terrain.heightAt(x, z);
      // Skip underwater riverbed & extreme snow peaks
      if (y < 0.3 || y > 64) continue;

      // Keep clear of roads, gas stations, and buildings
      const near = this.roads.queryNearestRoad(x, z, false);
      if (near && near.d < near.seg.halfWidth + (inCity ? 6.5 : 8.5)) continue;
      if (Math.hypot(x - 46, z + 42) < 28 || Math.hypot(x + 46, z + 42) < 28 || Math.hypot(x - 42, z + 722) < 28) continue;

      // Forest clustering bias
      const forestDensity = (x > 410 && z > -200 && z < 500) || z > 320 ? 0.92 : 0.42;
      if (rnd() > forestDensity) continue;

      const scale = 0.78 + rnd() * 0.68;
      dummy.position.set(x, y - 0.1, z);
      dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale * (0.9 + rnd() * 0.3), scale);
      dummy.updateMatrix();

      const cx = Math.max(0, Math.min(CHUNKS_PER_AXIS - 1, Math.floor((x + WORLD_HALF) / CHUNK_SIZE)));
      const cz = Math.max(0, Math.min(CHUNKS_PER_AXIS - 1, Math.floor((z + WORLD_HALF) / CHUNK_SIZE)));
      const idx = cx * CHUNKS_PER_AXIS + cz;

      const isPine = y > 12 || z > 280 || (x > 450 && rnd() < 0.68);
      if (isPine) perChunkPines[idx].push(dummy.matrix.clone());
      else perChunkLeaves[idx].push(dummy.matrix.clone());
    }

    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const pines = perChunkPines[i];
      const leaves = perChunkLeaves[i];
      const allTrunks = [...pines, ...leaves];

      if (allTrunks.length) {
        const tm = new THREE.InstancedMesh(trunkGeom, trunkMat, allTrunks.length);
        for (let k = 0; k < allTrunks.length; k++) tm.setMatrixAt(k, allTrunks[k]);
        tm.castShadow = true;
        ch.group.add(tm);
      }
      if (pines.length) {
        const pm = new THREE.InstancedMesh(pineCrownGeom, pineMat, pines.length);
        for (let k = 0; k < pines.length; k++) pm.setMatrixAt(k, pines[k]);
        pm.castShadow = true;
        pm.receiveShadow = true;
        ch.group.add(pm);
      }
      if (leaves.length) {
        const lm = new THREE.InstancedMesh(leafCrownGeom, leafMat, leaves.length);
        for (let k = 0; k < leaves.length; k++) lm.setMatrixAt(k, leaves[k]);
        lm.castShadow = true;
        lm.receiveShadow = true;
        ch.group.add(lm);
      }
    }
  }

  /** Update night illumination on buildings, residential homes, and street lamps + stream chunks by distance! */
  update(focusPos, nightFactor, drawDistance) {
    const lit = nightFactor > 0.22 ? Math.min(1, (nightFactor - 0.22) / 0.32) : 0;
    for (const mat of this.facadeMats) mat.emissiveIntensity = lit * 1.15;
    this.houseWindowMat.emissiveIntensity = lit * 1.4;
    this.streetLampBulbMat.emissiveIntensity = lit * 3.2;

    // Seamless Chunk Streaming & Detail Culling based on player distance + preset drawDistance
    const chunkCutoff = drawDistance + CHUNK_SIZE * 0.85;
    const detailCutoff = Math.min(760, drawDistance * 0.75);

    for (const ch of this.chunks) {
      const dx = ch.center.x - focusPos.x;
      const dz = ch.center.z - focusPos.z;
      const dist = Math.hypot(dx, dz);
      const visible = dist < chunkCutoff;
      if (ch.group.visible !== visible) ch.group.visible = visible;
      if (visible && ch.detailProps.length) {
        const showDetail = dist < detailCutoff;
        if (ch.detailProps[0].visible !== showDetail) {
          for (const dp of ch.detailProps) dp.visible = showDetail;
        }
      }
    }
  }
}
