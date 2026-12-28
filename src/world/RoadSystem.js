import * as THREE from 'three';
import { clamp, distToSegment2, fbm2, lerp, ridged2, smoothstep } from '../utils/math.js';
import { getAsphaltTextures, getConcreteTexture, getRoadLaneTexture } from '../render/ProceduralTextures.js';

export const WORLD_SIZE = 2400;
export const WORLD_HALF = WORLD_SIZE / 2;

/**
 * Base procedural elevation before road grading.
 * Features:
 * - Flat urban basin around (-240..260, -240..240) at y = 2.0m
 * - Scenic river valley channel along x ≈ -440 curving south-to-northwest (y = -5.2m, water at -1.5m)
 * - Towering Northern Mountain Ridge (z > 440, peaks up to ~76m)
 * - Rolling Eastern Pine Forest & Southern Countryside hills (y = 2..26m)
 */
export function rawTerrainHeight(x, z) {
  // Distance from central city & residential plateau
  const cityBox = Math.max(Math.abs(x - 40) - 270, Math.abs(z) - 245);
  const cityBlend = smoothstep(0, 175, cityBox);

  // Rolling countryside hills
  const hills = (fbm2(x * 0.0014 + 11.3, z * 0.0014 + 5.7, 4, 2.0, 0.5, 19) - 0.36) * 34;
  const micro = (fbm2(x * 0.007, z * 0.007, 3, 2.0, 0.5, 41) - 0.5) * 2.4;

  // Northern alpine mountain range (centered around z = 760)
  const mMask = smoothstep(370, 650, z) * (1 - smoothstep(980, 1180, z)) * (1 - smoothstep(520, 960, Math.abs(x + 40)));
  const ridge = ridged2(x * 0.0024 + 3.1, z * 0.0024 + 7.4, 5, 73);
  const mountain = mMask * (24 + ridge * 62);

  let h = 2.0 + cityBlend * (Math.max(-1.2, hills) + micro) + mountain;

  // River channel along western valley
  const riverX = -430 + Math.sin(z * 0.0032) * 75;
  const riverDist = Math.abs(x - riverX);
  if (z < 520) {
    const riverFade = 1 - smoothstep(420, 520, z);
    const carve = (1 - smoothstep(18, 82, riverDist)) * riverFade;
    h = lerp(h, -5.2, carve);
  }

  return h;
}

/**
 * Road Network Graph:
 * Defines nodes, multi-lane road segments (city streets, residential streets, 4-lane highway loop,
 * cable-stayed river bridge, 240m northern mountain tunnel, scenic mountain pass, and gravel forest trail),
 * spatial segment lookup for fast terrain carving, 3D road/bridge/tunnel mesh + collider builders,
 * and directed AI traffic lanes with signalized intersections.
 */
export class RoadSystem {
  constructor() {
    this.nodes = new Map();
    this.segments = [];
    this.lanes = []; // directed AI lanes
    this.intersections = [];
    this.spatialGrid = new Map();
    this.gridCell = 80;

    this._buildGraph();
    this._indexSegments();
    this._buildTrafficLanes();
  }

  _addNode(id, x, z, y = null, signalized = false) {
    const elev = y !== null ? y : rawTerrainHeight(x, z) + 0.15;
    const node = { id, x, y: elev, z, signalized, incoming: [], outgoing: [], connectedSegments: [] };
    this.nodes.set(id, node);
    if (signalized) this.intersections.push(node);
    return node;
  }

  /**
   * Add a road segment between node IDs `a` and `b`, optionally passing through intermediate
   * control points `via: [[x, z, y?], ...]`.
   */
  _addRoad(id, aId, bId, opts = {}) {
    const na = this.nodes.get(aId);
    const nb = this.nodes.get(bId);
    const lanes = opts.lanes || 2; // total lanes (2 = 1 each way, 4 = 2 each way)
    const laneWidth = opts.laneWidth || 3.75;
    const width = lanes * laneWidth + (opts.highway ? 2.4 : 1.2);
    const surface = opts.surface || 'asphalt';
    const speedLimit = opts.speedLimit || (opts.highway ? 33.3 : 15.5); // m/s (~120 km/h vs ~56 km/h)

    // Assemble control polyline and subdivide via Catmull-Rom spline for sweeping curves
    const ctrl = [new THREE.Vector3(na.x, na.y, na.z)];
    if (opts.via) {
      for (const v of opts.via) {
        const vy = v[2] !== undefined && v[2] !== null ? v[2] : rawTerrainHeight(v[0], v[1]) + 0.2;
        ctrl.push(new THREE.Vector3(v[0], vy, v[1]));
      }
    }
    ctrl.push(new THREE.Vector3(nb.x, nb.y, nb.z));

    const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal', 0.5);
    const approxLen = curve.getLength();
    const stepLen = opts.bridge || opts.tunnel ? 7 : 9;
    const div = Math.max(4, Math.ceil(approxLen / stepLen));
    const pts = curve.getSpacedPoints(div);

    // Flatten vertical tangents right at intersection ends so crossings are planar
    pts[0].set(na.x, na.y, na.z);
    pts[pts.length - 1].set(nb.x, nb.y, nb.z);
    if (!opts.steepEnds && pts.length >= 5) {
      pts[1].y = lerp(na.y, pts[1].y, 0.45);
      pts[pts.length - 2].y = lerp(nb.y, pts[pts.length - 2].y, 0.45);
    }

    // Re-sample gentle ground-following segments so country roads hug hills smoothly
    if (opts.hugTerrain) {
      for (let i = 2; i < pts.length - 2; i++) {
        const t = i / (pts.length - 1);
        const endFade = smoothstep(0, 0.16, t) * (1 - smoothstep(0.84, 1, t));
        const th = rawTerrainHeight(pts[i].x, pts[i].z) + 0.18;
        pts[i].y = lerp(pts[i].y, th, endFade * 0.85);
      }
      // Smooth Y pass
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < pts.length - 1; i++) {
          pts[i].y = (pts[i - 1].y + pts[i].y * 2 + pts[i + 1].y) * 0.25;
        }
      }
    }

    const seg = {
      id,
      a: na,
      b: nb,
      points: pts,
      length: approxLen,
      lanes,
      laneWidth,
      width,
      halfWidth: width * 0.5,
      surface,
      speedLimit,
      highway: !!opts.highway,
      sidewalk: !!opts.sidewalk,
      bridge: !!opts.bridge,
      tunnel: !!opts.tunnel,
      guardrail: !!opts.guardrail,
      streetLights: opts.streetLights !== undefined ? opts.streetLights : !opts.surface || opts.surface === 'asphalt',
      noTraffic: !!opts.noTraffic,
    };
    this.segments.push(seg);
    na.connectedSegments.push(seg);
    nb.connectedSegments.push(seg);
    return seg;
  }

  _buildGraph() {
    // 1. Central City 3x3 Avenue Grid (x = -180, 0, 180; z = -180, 0, 180) at y = 2.0m
    const coords = [-180, 0, 180];
    for (let ix = 0; ix < 3; ix++) {
      for (let iz = 0; iz < 3; iz++) {
        this._addNode(`c_${ix}_${iz}`, coords[ix], coords[iz], 2.0, true);
      }
    }
    // Horizontal (East-West) city avenues
    for (let iz = 0; iz < 3; iz++) {
      const main = iz === 1;
      for (let ix = 0; ix < 2; ix++) {
        this._addRoad(`city_h_${ix}_${iz}`, `c_${ix}_${iz}`, `c_${ix + 1}_${iz}`, {
          lanes: main ? 4 : 2,
          sidewalk: true,
          speedLimit: main ? 16.5 : 13.8,
        });
      }
    }
    // Vertical (North-South) city avenues
    for (let ix = 0; ix < 3; ix++) {
      const main = ix === 1;
      for (let iz = 0; iz < 2; iz++) {
        this._addRoad(`city_v_${ix}_${iz}`, `c_${ix}_${iz}`, `c_${ix}_${iz + 1}`, {
          lanes: main ? 4 : 2,
          sidewalk: true,
          speedLimit: main ? 16.5 : 13.8,
        });
      }
    }

    // 2. Residential District Grid to the East (x = 390, z = -180, 0, 180)
    this._addNode('res_s', 390, -180, 2.3, false);
    this._addNode('res_m', 390, 0, 2.3, true);
    this._addNode('res_n', 390, 180, 2.6, false);

    this._addRoad('res_link_s', 'c_2_0', 'res_s', { lanes: 2, sidewalk: true, speedLimit: 13.8 });
    this._addRoad('res_link_m', 'c_2_1', 'res_m', { lanes: 2, sidewalk: true, speedLimit: 15.0 });
    this._addRoad('res_link_n', 'c_2_2', 'res_n', { lanes: 2, sidewalk: true, speedLimit: 13.8 });
    this._addRoad('res_v_1', 'res_s', 'res_m', { lanes: 2, sidewalk: true, speedLimit: 12.5 });
    this._addRoad('res_v_2', 'res_m', 'res_n', { lanes: 2, sidewalk: true, speedLimit: 12.5 });

    // 3. Outer 4-Lane Highway Loop + Mountain Tunnel + River Bridge!
    // Highway Interchanges (South, East, North-Tunnel-South-Portal, North-Tunnel-North-Portal, West)
    this._addNode('hw_s', 0, -760, null, true);
    this._addNode('hw_e', 780, 0, null, true);
    this._addNode('hw_w', -760, 0, 7.5, true);

    // West River Bridge nodes spanning x = -530 .. -330 along z = 0 arterial!
    this._addNode('br_e', -315, 0, 6.2, false);
    this._addNode('br_w', -545, 0, 6.2, false);

    // Northern Mountain Tunnel portals along z = 760 (East-to-West through mountain peak at (0, 760))
    this._addNode('tun_e', 150, 760, 11.0, false);
    this._addNode('tun_w', -150, 760, 11.0, false);
    this._addNode('hw_ne', 430, 650, null, true); // Junction with North Arterial & Rally Trail
    this._addNode('hw_nw', -450, 620, null, true); // Junction with Mountain Switchback

    // 4 Arterial Connectors from City to Outer Highway
    // South Arterial (straight fast boulevard)
    this._addRoad('art_s', 'c_1_0', 'hw_s', {
      lanes: 4,
      highway: true,
      guardrail: false,
      speedLimit: 25.0,
      hugTerrain: true,
    });
    // East Arterial (through Residential out to East Highway)
    this._addRoad('art_e', 'res_m', 'hw_e', {
      lanes: 2,
      speedLimit: 22.0,
      hugTerrain: true,
    });
    // West Arterial + Cable-Stayed River Bridge!
    this._addRoad('art_w_approach_e', 'c_0_1', 'br_e', { lanes: 4, speedLimit: 21.0 });
    this._addRoad('river_bridge', 'br_e', 'br_w', {
      lanes: 4,
      highway: true,
      bridge: true,
      speedLimit: 24.0,
      via: [[-430, 0, 9.6]],
    });
    this._addRoad('art_w_approach_w', 'br_w', 'hw_w', { lanes: 4, speedLimit: 24.0, hugTerrain: true });

    // North Arterial from City North up to Highway NE Junction
    this._addRoad('art_n', 'c_1_2', 'hw_ne', {
      lanes: 4,
      highway: true,
      speedLimit: 26.0,
      via: [[60, 390], [230, 520]],
      hugTerrain: true,
    });

    // Outer 4-Lane Highway Loop Segments:
    // SE Quadrant: hw_s -> hw_e
    this._addRoad('hw_se', 'hw_s', 'hw_e', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 36.0,
      via: [[430, -720], [720, -420]],
      hugTerrain: true,
    });
    // ENE Quadrant: hw_e -> hw_ne
    this._addRoad('hw_ene', 'hw_e', 'hw_ne', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 34.0,
      via: [[760, 360], [630, 560]],
      hugTerrain: true,
    });
    // Tunnel East Approach: hw_ne -> tun_e
    this._addRoad('hw_tun_app_e', 'hw_ne', 'tun_e', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 28.0,
      via: [[290, 735, 11.5]],
    });
    // THE MOUNTAIN TUNNEL (300m straight concrete bore at y = 11.0m right under the 76m mountain ridge!)
    this._addRoad('mountain_tunnel', 'tun_e', 'tun_w', {
      lanes: 4,
      highway: true,
      tunnel: true,
      streetLights: false,
      speedLimit: 26.0,
      via: [[0, 760, 11.0]],
    });
    // Tunnel West Approach: tun_w -> hw_nw
    this._addRoad('hw_tun_app_w', 'tun_w', 'hw_nw', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 28.0,
      via: [[-300, 730, 12.0]],
    });
    // WNW Quadrant: hw_nw -> hw_w
    this._addRoad('hw_wnw', 'hw_nw', 'hw_w', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 34.0,
      via: [[-660, 440], [-765, 220]],
      hugTerrain: true,
    });
    // SW Quadrant (crosses southern river via high highway viaduct!): hw_w -> hw_s
    this._addNode('sw_br_w', -545, -595, 8.5, false);
    this._addNode('sw_br_e', -335, -675, 8.5, false);
    this._addRoad('hw_sw_1', 'hw_w', 'sw_br_w', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 34.0,
      via: [[-740, -280], [-660, -470]],
      hugTerrain: true,
    });
    this._addRoad('hw_sw_bridge', 'sw_br_w', 'sw_br_e', {
      lanes: 4,
      highway: true,
      bridge: true,
      speedLimit: 32.0,
      via: [[-440, -640, 10.2]],
    });
    this._addRoad('hw_sw_2', 'sw_br_e', 'hw_s', {
      lanes: 4,
      highway: true,
      guardrail: true,
      speedLimit: 34.0,
      via: [[-180, -740]],
      hugTerrain: true,
    });

    // 4. Scenic Alpine Mountain Pass (switchback road climbing over the western shoulder of the mountain!)
    this._addNode('mtn_south', -180, 360, null, false);
    this._addRoad('mtn_link_city', 'c_0_2', 'mtn_south', { lanes: 2, speedLimit: 18.0, hugTerrain: true });
    this._addRoad('mtn_pass', 'mtn_south', 'hw_nw', {
      lanes: 2,
      guardrail: true,
      speedLimit: 17.5,
      via: [
        [-290, 440],
        [-140, 525],
        [-275, 605],
      ],
      hugTerrain: true,
    });

    // 5. Off-Road Forest Gravel Rally Stage (East Forest & Countryside Hills, no NPC commuter cars!)
    this._addRoad('forest_rally', 'res_n', 'hw_e', {
      lanes: 2,
      laneWidth: 3.4,
      surface: 'gravel',
      streetLights: false,
      noTraffic: true,
      speedLimit: 20.0,
      via: [
        [540, 310],
        [680, 260],
        [590, 140],
        [700, 80],
      ],
      hugTerrain: true,
    });
  }

  _indexSegments() {
    const cs = this.gridCell;
    for (const seg of this.segments) {
      const pts = seg.points;
      const pad = seg.halfWidth + 24;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const minX = Math.floor((Math.min(a.x, b.x) - pad) / cs);
        const maxX = Math.floor((Math.max(a.x, b.x) + pad) / cs);
        const minZ = Math.floor((Math.min(a.z, b.z) - pad) / cs);
        const maxZ = Math.floor((Math.max(a.z, b.z) + pad) / cs);
        for (let gx = minX; gx <= maxX; gx++) {
          for (let gz = minZ; gz <= maxZ; gz++) {
            const key = `${gx},${gz}`;
            let list = this.spatialGrid.get(key);
            if (!list) {
              list = [];
              this.spatialGrid.set(key, list);
            }
            list.push({ seg, i });
          }
        }
      }
    }
  }

  /**
   * Query closest road point to (x, z). Used for terrain grading, surface resolution, and vehicle reset ('R').
   * If `ignoreBridges` is true, elevated bridge decks do not pull up the riverbed below.
   */
  queryNearestRoad(x, z, ignoreBridges = false) {
    const gx = Math.floor(x / this.gridCell);
    const gz = Math.floor(z / this.gridCell);
    const list = this.spatialGrid.get(`${gx},${gz}`);
    if (!list) return null;

    let best = null;
    let bestScore = Infinity;
    for (let k = 0; k < list.length; k++) {
      const { seg, i } = list[k];
      if (ignoreBridges && seg.bridge) continue;
      const a = seg.points[i];
      const b = seg.points[i + 1];
      const { d, t } = distToSegment2(x, z, a.x, a.z, b.x, b.z);
      // Prefer road whose actual pavement margin is closest
      const marginDist = Math.max(0, d - seg.halfWidth);
      if (marginDist < bestScore) {
        bestScore = marginDist;
        best = {
          seg,
          index: i,
          d,
          t,
          x: lerp(a.x, b.x, t),
          y: lerp(a.y, b.y, t),
          z: lerp(a.z, b.z, t),
          tangent: new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize(),
        };
      }
    }
    return best;
  }

  /**
   * Build directed AI traffic lanes (right-hand traffic: forward along segment offset to right,
   * backward along segment offset to opposite right) and connect turns at intersections.
   */
  _buildTrafficLanes() {
    const up = new THREE.Vector3(0, 1, 0);
    for (const seg of this.segments) {
      if (seg.noTraffic) continue;
      const lanesPerDir = Math.max(1, Math.floor(seg.lanes / 2));

      // Direction +1: node A -> node B; Direction -1: node B -> node A
      for (const dir of [1, -1]) {
        const fromNode = dir === 1 ? seg.a : seg.b;
        const toNode = dir === 1 ? seg.b : seg.a;
        const srcPts = dir === 1 ? seg.points : [...seg.points].reverse();

        for (let l = 0; l < lanesPerDir; l++) {
          // Right-hand driving lateral offset from road centerline (l=0 inner lane, l=1 outer lane)
          const rightOffset = (l + 0.5) * seg.laneWidth;
          const lanePts = [];
          // Trim 8m back from multi-way intersections for crisp stop lines
          const trimStart = fromNode.connectedSegments.length > 2 ? 1 : 0;
          const trimEnd = toNode.connectedSegments.length > 2 ? 1 : 0;

          for (let i = trimStart; i < srcPts.length - trimEnd; i++) {
            const p = srcPts[i];
            const pPrev = srcPts[Math.max(0, i - 1)];
            const pNext = srcPts[Math.min(srcPts.length - 1, i + 1)];
            const fwd = new THREE.Vector3().subVectors(pNext, pPrev).setY(0).normalize();
            const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
            lanePts.push(new THREE.Vector3(p.x + right.x * rightOffset, p.y + 0.05, p.z + right.z * rightOffset));
          }

          if (lanePts.length < 2) continue;
          let len = 0;
          for (let i = 0; i < lanePts.length - 1; i++) len += lanePts[i].distanceTo(lanePts[i + 1]);

          const entryHeading = Math.atan2(
            lanePts[1].x - lanePts[0].x,
            lanePts[1].z - lanePts[0].z
          );
          const exitHeading = Math.atan2(
            lanePts[lanePts.length - 1].x - lanePts[lanePts.length - 2].x,
            lanePts[lanePts.length - 1].z - lanePts[lanePts.length - 2].z
          );

          const lane = {
            id: `${seg.id}_${dir > 0 ? 'f' : 'r'}_${l}`,
            seg,
            dir,
            laneIndex: l,
            lanesPerDir,
            siblingLane: null,
            fromNode,
            toNode,
            points: lanePts,
            length: len,
            speedLimit: seg.speedLimit,
            entryHeading,
            exitHeading,
            nextLanes: [],
          };
          this.lanes.push(lane);
          fromNode.outgoing.push(lane);
          toNode.incoming.push(lane);
        }
      }
    }

    // Link sibling parallel lanes (for highway lane changes & overtaking!) and intersection turn connections
    const byKey = new Map(this.lanes.map((ln) => [ln.id, ln]));
    for (const lane of this.lanes) {
      if (lane.lanesPerDir > 1) {
        const otherIdx = lane.laneIndex === 0 ? 1 : 0;
        lane.siblingLane = byKey.get(`${lane.seg.id}_${lane.dir > 0 ? 'f' : 'r'}_${otherIdx}`) || null;
      }
      for (const cand of lane.toNode.outgoing) {
        // Avoid immediate U-turns on the exact same road segment unless dead-end
        if (cand.seg === lane.seg && lane.toNode.outgoing.length > 1) continue;
        // Match inner-to-inner / outer-to-outer where possible
        if (cand.lanesPerDir > 1 && lane.lanesPerDir > 1 && cand.laneIndex !== lane.laneIndex) continue;
        lane.nextLanes.push(cand);
      }
      if (lane.nextLanes.length === 0) {
        lane.nextLanes.push(...lane.toNode.outgoing);
      }
    }
  }

  /**
   * Build 3D visual road meshes, intersection plazas, sidewalks, cable-stayed river bridges,
   * the 300m lit concrete mountain tunnel + overhead rock mountain cap, and Rapier trimesh colliders!
   */
  buildMeshesAndPhysics(scene, pw, weather) {
    const group = new THREE.Group();
    group.name = 'RoadSystem';
    scene.add(group);

    const asphaltTex = getAsphaltTextures();
    const concreteTex = getConcreteTexture();

    const mat2Lane = new THREE.MeshStandardMaterial({
      map: getRoadLaneTexture(2, false),
      roughnessMap: asphaltTex.roughnessMap,
      bumpMap: asphaltTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.84,
      metalness: 0.04,
    });
    const mat4Lane = new THREE.MeshStandardMaterial({
      map: getRoadLaneTexture(4, true),
      roughnessMap: asphaltTex.roughnessMap,
      bumpMap: asphaltTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.84,
      metalness: 0.04,
    });
    const matIntersection = new THREE.MeshStandardMaterial({
      map: asphaltTex.map,
      roughnessMap: asphaltTex.roughnessMap,
      roughness: 0.84,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const matGravel = new THREE.MeshStandardMaterial({
      color: 0x8e7960,
      bumpMap: asphaltTex.bumpMap,
      bumpScale: 0.04,
      roughness: 0.96,
      metalness: 0.0,
    });
    const matSidewalk = new THREE.MeshStandardMaterial({
      map: concreteTex,
      roughness: 0.85,
      metalness: 0.04,
    });

    if (weather) {
      weather.registerRoadMaterial(mat2Lane);
      weather.registerRoadMaterial(mat4Lane);
      weather.registerRoadMaterial(matIntersection);
    }

    const up = new THREE.Vector3(0, 1, 0);
    const tunnelLights = [];

    for (const seg of this.segments) {
      const pts = seg.points;
      const hw = seg.halfWidth;
      const n = pts.length;
      const positions = new Float32Array(n * 2 * 3);
      const uvs = new Float32Array(n * 2 * 2);
      const indices = new Uint32Array((n - 1) * 6);

      // Optional sidewalk geometry arrays
      const swW = 2.6;
      const swPos = seg.sidewalk ? [] : null;
      const swIdx = seg.sidewalk ? [] : null;

      let distAcc = 0;
      for (let i = 0; i < n; i++) {
        if (i > 0) distAcc += pts[i].distanceTo(pts[i - 1]);
        const pPrev = pts[Math.max(0, i - 1)];
        const pNext = pts[Math.min(n - 1, i + 1)];
        const fwd = new THREE.Vector3().subVectors(pNext, pPrev).setY(0).normalize();
        const right = new THREE.Vector3().crossVectors(fwd, up).normalize();

        const yLift = seg.bridge ? 0 : 0.04;
        const lx = pts[i].x - right.x * hw;
        const lz = pts[i].z - right.z * hw;
        const rx = pts[i].x + right.x * hw;
        const rz = pts[i].z + right.z * hw;
        const py = pts[i].y + yLift;

        positions[i * 6] = lx;
        positions[i * 6 + 1] = py;
        positions[i * 6 + 2] = lz;
        positions[i * 6 + 3] = rx;
        positions[i * 6 + 4] = py;
        positions[i * 6 + 5] = rz;

        const vCoord = distAcc / 14;
        uvs[i * 4] = 0;
        uvs[i * 4 + 1] = vCoord;
        uvs[i * 4 + 2] = 1;
        uvs[i * 4 + 3] = vCoord;

        if (i < n - 1) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          const idx = i * 6;
          // Winding order for upward (+Y) surface normal: (a, b, c) and (b, d, c)
          indices[idx] = a;
          indices[idx + 1] = b;
          indices[idx + 2] = c;
          indices[idx + 3] = b;
          indices[idx + 4] = d;
          indices[idx + 5] = c;
        }

        if (seg.sidewalk) {
          // Raised 0.14m sidewalk ribbons on both sides (trimmed near intersections so cross-streets aren't blocked!)
          if (i >= 1 && i <= n - 2) {
            for (const side of [-1, 1]) {
              const inX = pts[i].x + right.x * (hw * side);
              const inZ = pts[i].z + right.z * (hw * side);
              const outX = pts[i].x + right.x * ((hw + swW) * side);
              const outZ = pts[i].z + right.z * ((hw + swW) * side);
              swPos.push(inX, py + 0.13, inZ, outX, py + 0.13, outZ);
            }
          }
        }
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geom.setIndex(new THREE.BufferAttribute(indices, 1));
      geom.computeVertexNormals();

      const mat = seg.surface === 'gravel' ? matGravel : seg.lanes >= 4 ? mat4Lane : mat2Lane;
      const roadMesh = new THREE.Mesh(geom, mat);
      roadMesh.receiveShadow = true;
      group.add(roadMesh);

      // Register exact smooth road trimesh collider in Rapier so tires roll seamlessly with correct surface grip!
      pw.addTrimesh(positions, indices, { kind: 'road', surface: seg.surface }, seg.surface === 'gravel' ? 0.75 : 0.95);

      // Sidewalk visual strip
      if (seg.sidewalk && swPos.length >= 12) {
        const rows = swPos.length / 12;
        for (let r = 0; r < rows - 1; r++) {
          for (let s = 0; s < 2; s++) {
            const base = r * 4 + s * 2;
            const next = (r + 1) * 4 + s * 2;
            if (s === 0) swIdx.push(base, next, base + 1, base + 1, next, next + 1);
            else swIdx.push(base, base + 1, next, base + 1, next + 1, next);
          }
        }
        const swGeom = new THREE.BufferGeometry();
        swGeom.setAttribute('position', new THREE.Float32BufferAttribute(swPos, 3));
        swGeom.setIndex(swIdx);
        swGeom.computeVertexNormals();
        const swMesh = new THREE.Mesh(swGeom, matSidewalk);
        swMesh.receiveShadow = true;
        group.add(swMesh);
      }

      if (seg.bridge) this._buildBridgeStructure(seg, group, pw, matSidewalk);
      if (seg.tunnel) this._buildMountainTunnel(seg, group, pw, matSidewalk, tunnelLights);
    }

    // Intersection asphalt pads + crosswalk stripes so multi-road junctions look crisp
    for (const node of this.nodes.values()) {
      if (node.connectedSegments.length < 2) continue;
      let maxHW = 4;
      let allPaved = true;
      for (const s of node.connectedSegments) {
        if (s.surface !== 'asphalt') allPaved = false;
        maxHW = Math.max(maxHW, s.halfWidth);
      }
      if (!allPaved) continue;
      const padGeom = new THREE.CircleGeometry(maxHW * 1.18, 20);
      padGeom.rotateX(-Math.PI / 2);
      const pad = new THREE.Mesh(padGeom, matIntersection);
      pad.position.set(node.x, node.y + 0.052, node.z);
      pad.receiveShadow = true;
      group.add(pad);
    }

    return { group, tunnelLights };
  }

  _buildBridgeStructure(seg, group, pw, concreteMat) {
    const pts = seg.points;
    const hw = seg.halfWidth + 0.55;
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xd9482b, metalness: 0.65, roughness: 0.35 });
    const cableMat = new THREE.MeshStandardMaterial({ color: 0xcad2dc, metalness: 0.8, roughness: 0.25 });
    const up = new THREE.Vector3(0, 1, 0);

    // Concrete deck slab, side parapets + physical side barriers, piers, and twin cable-stayed towers
    const midIdx = Math.floor(pts.length / 2);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const segVec = new THREE.Vector3().subVectors(b, a);
      const len = segVec.length();
      const yaw = Math.atan2(segVec.x, segVec.z);
      const q = new THREE.Quaternion().setFromAxisAngle(up, yaw);

      // Deck underside girder box
      const girder = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 1.1, len + 0.3), concreteMat);
      girder.position.set(mid.x, mid.y - 0.58, mid.z);
      girder.quaternion.copy(q);
      girder.castShadow = true;
      group.add(girder);

      // Side safety walls + physics colliders so cars cannot fall off bridge sides
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      for (const sx of [-1, 1]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.05, len + 0.25), concreteMat);
        const wx = mid.x + right.x * sx * hw;
        const wz = mid.z + right.z * sx * hw;
        const wy = mid.y + 0.5;
        wall.position.set(wx, wy, wz);
        wall.quaternion.copy(q);
        wall.castShadow = true;
        group.add(wall);
        pw.addStaticBox(wx, wy, wz, 0.24, 0.55, len * 0.52, { kind: 'barrier', surface: 'concrete' }, { x: q.x, y: q.y, z: q.z, w: q.w });
      }

      // Support piers down to riverbed every 4 segments
      if (i > 1 && i < pts.length - 2 && i % 4 === 0) {
        const pierH = mid.y + 6.5;
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, pierH, 12), concreteMat);
        pier.position.set(mid.x, mid.y - pierH * 0.5 - 0.6, mid.z);
        pier.castShadow = true;
        group.add(pier);
      }
    }

    // Iconic Cable-Stayed Pylon Arch at center of bridge!
    const cp = pts[midIdx];
    const cpNext = pts[Math.min(pts.length - 1, midIdx + 1)];
    const bYaw = Math.atan2(cpNext.x - cp.x, cpNext.z - cp.z);
    const pylonGroup = new THREE.Group();
    pylonGroup.position.set(cp.x, cp.y, cp.z);
    pylonGroup.rotation.y = bYaw;
    group.add(pylonGroup);

    const towerH = 34;
    for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6, towerH + 12, 2.2), steelMat);
      leg.position.set(sx * (hw + 0.9), towerH * 0.5 - 5, 0);
      leg.castShadow = true;
      pylonGroup.add(leg);

      // Stay cables fanning down to deck
      for (const dz of [-48, -32, -18, 18, 32, 48]) {
        const cLen = Math.hypot(towerH * 0.82, dz);
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, cLen, 6), cableMat);
        cable.position.set(sx * (hw + 0.4), towerH * 0.41, dz * 0.5);
        cable.rotation.x = Math.atan2(dz, towerH * 0.82);
        pylonGroup.add(cable);
      }
    }
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry((hw + 1.6) * 2, 1.8, 2.0), steelMat);
    crossBeam.position.set(0, towerH * 0.78, 0);
    pylonGroup.add(crossBeam);
  }

  _buildMountainTunnel(seg, group, pw, concreteMat, tunnelLights) {
    // 300m enclosed concrete highway tunnel along z = 760, x = -150..+150, y = 11.0m
    const pts = seg.points;
    const a = pts[0];
    const b = pts[pts.length - 1];
    const center = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const len = a.distanceTo(b);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const hw = seg.halfWidth + 1.1; // ~9.8m half-width inside bore
    const wallH = 6.8;

    const tunnelGroup = new THREE.Group();
    tunnelGroup.position.copy(center);
    tunnelGroup.rotation.y = yaw;
    group.add(tunnelGroup);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x868c94, roughness: 0.72, metalness: 0.08 });
    const ceilingMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.85 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffe3a8,
      emissive: new THREE.Color(0xffb84d),
      emissiveIntensity: 3.2,
    });

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);

    // Side tunnel walls + physics colliders
    for (const sx of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1.4, wallH, len), wallMat);
      wall.position.set(sx * (hw + 0.7), wallH * 0.5, 0);
      wall.receiveShadow = true;
      tunnelGroup.add(wall);

      const wx = center.x + right.x * sx * (hw + 0.7);
      const wz = center.z + right.z * sx * (hw + 0.7);
      pw.addStaticBox(wx, center.y + wallH * 0.5, wz, 0.7, wallH * 0.5, len * 0.5, { kind: 'tunnel', surface: 'concrete' }, { x: q.x, y: q.y, z: q.z, w: q.w });
    }

    // Arched concrete vault ceiling
    const archGeom = new THREE.CylinderGeometry(hw + 0.8, hw + 0.8, len, 18, 1, true, -Math.PI * 0.5, Math.PI);
    archGeom.rotateZ(Math.PI / 2);
    archGeom.rotateY(Math.PI / 2);
    const arch = new THREE.Mesh(archGeom, ceilingMat);
    arch.position.set(0, wallH * 0.62, 0);
    arch.material.side = THREE.DoubleSide;
    tunnelGroup.add(arch);

    // Entrance & exit concrete architectural portals
    for (const sz of [-1, 1]) {
      const portalTop = new THREE.Mesh(new THREE.BoxGeometry((hw + 2.8) * 2, 4.5, 3.2), concreteMat);
      portalTop.position.set(0, wallH + 1.8, sz * (len * 0.5 - 1.2));
      portalTop.castShadow = true;
      tunnelGroup.add(portalTop);
    }

    // Glowing overhead LED sodium light strips every 22m + 3 pooled PointLights inside tunnel
    for (let z = -len * 0.45; z <= len * 0.45; z += 22) {
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 3.6), lampMat);
        strip.position.set(sx * (hw * 0.55), wallH + 0.8, z);
        tunnelGroup.add(strip);
      }
    }
    for (const zFrac of [-0.32, 0, 0.32]) {
      const pl = new THREE.PointLight(0xffc978, 38, 85, 1.4);
      pl.position.set(0, wallH + 0.5, len * zFrac);
      tunnelGroup.add(pl);
      tunnelLights.push(pl);
    }

    // Continuous Alpine Rock Mountain Massif Cap spanning directly over the tunnel bore!
    // Matches surrounding mountain ridge so the mountain peak towers unbroken 65m above the tunnel!
    const rockGeom = new THREE.PlaneGeometry(len + 36, 92, 28, 16);
    rockGeom.rotateX(-Math.PI / 2);
    const rPos = rockGeom.attributes.position;
    const rCol = new Float32Array(rPos.count * 3);
    const worldM = new THREE.Vector3();
    for (let i = 0; i < rPos.count; i++) {
      const lx = rPos.getX(i); // along width perpendicular? Wait: Plane(W, H) rotated -PI/2 -> X is len+36, Z is 92
      const lz = rPos.getZ(i);
      // Tunnel local space: Z is along tunnel length (-len/2..len/2), X is across tunnel width (-46..46)
      const tx = lz;
      const tz = lx;
      worldM.set(tx, 0, tz).applyQuaternion(q).add(center);
      const rawH = rawTerrainHeight(worldM.x, worldM.z);
      const edgeBlend = smoothstep(46, 30, Math.abs(tx)) * smoothstep(len * 0.5 + 16, len * 0.5 - 12, Math.abs(tz));
      const minRoofY = center.y + wallH + 4.2;
      const targetWorldY = Math.max(minRoofY, lerp(rawH - 0.5, Math.max(rawH, minRoofY + 26), edgeBlend));
      rPos.setXYZ(i, tx, targetWorldY - center.y, tz);

      // Alpine rock + snow-dusted peak vertex color
      const snow = smoothstep(56, 72, targetWorldY);
      rCol[i * 3] = lerp(0.36, 0.88, snow);
      rCol[i * 3 + 1] = lerp(0.35, 0.9, snow);
      rCol[i * 3 + 2] = lerp(0.33, 0.93, snow);
    }
    rockGeom.setAttribute('color', new THREE.BufferAttribute(rCol, 3));
    rockGeom.computeVertexNormals();
    const rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const mountainCap = new THREE.Mesh(rockGeom, rockMat);
    mountainCap.castShadow = true;
    mountainCap.receiveShadow = true;
    tunnelGroup.add(mountainCap);
  }
}
