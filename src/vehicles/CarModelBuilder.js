import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp, monoCubic, smoothstep } from '../utils/math.js';
import {
  getBrakeRotorTexture,
  getCarContactShadowTexture,
  getGrilleTexture,
  getTireTreadTexture,
} from '../render/ProceduralTextures.js';

/**
 * Production-grade procedural multi-panel deformable 3D vehicle builder.
 *
 * Features:
 * - High-tessellation (~3,400+ vertices) smoothly lofted automotive bodywork with continuous
 *   panel edges, hood power-dome & character lines, muscular fender haunches, pinched rocker
 *   waist, carbon side-skirt blades, front chin splitter, and multi-strake rear diffuser.
 * - Partitioned into real deformable & detachable panels (`bumper_front`, `bumper_rear`, `hood`,
 *   `trunk`, `roof`, `fender_fl`, `fender_fr`, `fender_rl`, `fender_rr`, `door_l`, `door_r`,
 *   `windshield`, `window_rear`, `window_l`, `window_r`, `mirror_l`, `mirror_r`, `grille`,
 *   `headlight_l`, `headlight_r`, `taillight_l`, `taillight_r`, `indicator_fl`, `indicator_fr`,
 *   `indicator_rl`, `indicator_rr`, `spoiler`).
 * - Flush multi-element bi-LED projector headlights with DRL light-bars, smoked 3D LED light-blade
 *   taillights, functional amber turn signals, license plate, door handles, wipers, and mirror glass.
 * - Soft underbody ambient-occlusion contact shadow decal grounding the car onto the road.
 */

function addWhiteVertexColors(geom) {
  const count = geom.attributes.position.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1.0);
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

/** Build a lofted surface patch from a grid of 3D points rows[nz][nu]. */
function buildPatchGeometry(rows, flip = false) {
  const nz = rows.length;
  const nu = rows[0].length;
  const pos = new Float32Array(nz * nu * 3);
  const uvs = new Float32Array(nz * nu * 2);
  let p = 0;
  let uv = 0;
  for (let iz = 0; iz < nz; iz++) {
    const v = nz > 1 ? iz / (nz - 1) : 0;
    for (let iu = 0; iu < nu; iu++) {
      const pt = rows[iz][iu];
      pos[p++] = pt[0];
      pos[p++] = pt[1];
      pos[p++] = pt[2];
      uvs[uv++] = nu > 1 ? iu / (nu - 1) : 0;
      uvs[uv++] = v;
    }
  }
  const indices = [];
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iu = 0; iu < nu - 1; iu++) {
      const a = iz * nu + iu;
      const b = a + 1;
      const c = a + nu;
      const d = c + 1;
      if (flip) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return addWhiteVertexColors(geom);
}

let plateTexCache = null;
function getLicensePlateTexture() {
  if (plateTexCache) return plateTexCache;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f5f9';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#0f3d8c';
  ctx.fillRect(0, 0, 28, 64);
  ctx.strokeStyle = '#1b2028';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);
  ctx.fillStyle = '#14181f';
  ctx.font = 'bold 36px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HRZ • 2026', 140, 34);
  plateTexCache = new THREE.CanvasTexture(c);
  plateTexCache.colorSpace = THREE.SRGBColorSpace;
  return plateTexCache;
}

/** Automotive PBR material suite per vehicle instance. */
export function createCarMaterials(paintHex, rimHex) {
  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(paintHex),
    metalness: 0.58,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 0.95,
    envMapIntensity: 1.35,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const trim = new THREE.MeshStandardMaterial({
    color: 0x14161a,
    metalness: 0.3,
    roughness: 0.52,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const carbon = new THREE.MeshPhysicalMaterial({
    color: 0x191c22,
    metalness: 0.38,
    roughness: 0.32,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const grille = new THREE.MeshStandardMaterial({
    color: 0xd0d6de,
    map: getGrilleTexture(),
    metalness: 0.55,
    roughness: 0.45,
  });
  const chrome = new THREE.MeshStandardMaterial({
    color: 0xe8eef5,
    metalness: 0.95,
    roughness: 0.09,
    envMapIntensity: 1.5,
  });
  const mirrorGlass = new THREE.MeshStandardMaterial({
    color: 0xf0f6ff,
    metalness: 0.98,
    roughness: 0.03,
    envMapIntensity: 1.8,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0d1620,
    metalness: 0.1,
    roughness: 0.04,
    ior: 1.52,
    reflectivity: 0.95,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
  });
  const windshield = glass.clone();
  windshield.opacity = 0.36;
  windshield.color = new THREE.Color(0x132230);

  const headlight = new THREE.MeshPhysicalMaterial({
    color: 0xf2f8ff,
    emissive: new THREE.Color(0xdcf0ff),
    emissiveIntensity: 0.55,
    roughness: 0.06,
    metalness: 0.15,
    clearcoat: 1.0,
  });
  const taillight = new THREE.MeshStandardMaterial({
    color: 0x45050a,
    emissive: new THREE.Color(0xff1222),
    emissiveIntensity: 0.65,
    roughness: 0.16,
    metalness: 0.15,
  });
  const indicatorL = new THREE.MeshStandardMaterial({
    color: 0x3b2205,
    emissive: new THREE.Color(0xff9900),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  const indicatorR = indicatorL.clone();
  const reverseLight = new THREE.MeshStandardMaterial({
    color: 0xcad2dc,
    emissive: new THREE.Color(0xfff8eb),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  const rim = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(rimHex),
    metalness: 0.86,
    roughness: 0.2,
    clearcoat: 0.7,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.3,
  });
  const tire = new THREE.MeshStandardMaterial({
    color: 0x17181b,
    roughness: 0.78,
    metalness: 0.06,
    bumpMap: getTireTreadTexture(),
    bumpScale: 0.016,
  });
  const disc = new THREE.MeshStandardMaterial({
    color: 0xd0d6de,
    map: getBrakeRotorTexture(),
    metalness: 0.88,
    roughness: 0.28,
  });
  const caliper = new THREE.MeshPhysicalMaterial({
    color: 0xd91622,
    metalness: 0.35,
    roughness: 0.28,
    clearcoat: 0.9,
  });
  const interior = new THREE.MeshStandardMaterial({
    color: 0x191c22,
    roughness: 0.72,
    metalness: 0.1,
  });
  const seatLeather = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    roughness: 0.58,
    metalness: 0.08,
  });

  return {
    paint,
    trim,
    carbon,
    grille,
    chrome,
    mirrorGlass,
    glass,
    windshield,
    headlight,
    taillight,
    indicatorL,
    indicatorR,
    reverseLight,
    rim,
    tire,
    disc,
    caliper,
    interior,
    seatLeather,
  };
}

/** Build a detailed 3D wheel (sculpted tire + concave alloy rim + lug bolts + cross-drilled rotor + multi-piston caliper). */
export function buildWheelMesh(radius, width, designId, mats, isLeft = true) {
  const wheelRoot = new THREE.Group();
  const spinGroup = new THREE.Group();
  wheelRoot.add(spinGroup);

  const rimR = radius * 0.66;
  const torusR = rimR + (radius - rimR) * 0.48;
  const hw = width * 0.5;
  const outSign = isLeft ? 1 : -1;

  // Rounded radial tire profile with realistic sidewall shoulder curvature
  const pts = [];
  const bevel = Math.min(0.042, width * 0.16);
  pts.push(new THREE.Vector2(rimR * 0.95, -hw * 0.84));
  pts.push(new THREE.Vector2(rimR + (radius - rimR) * 0.35, -hw * 0.98));
  pts.push(new THREE.Vector2(rimR + (radius - rimR) * 0.68, -hw));
  pts.push(new THREE.Vector2(radius - bevel * 0.32, -hw + bevel * 0.55));
  pts.push(new THREE.Vector2(radius, -hw + bevel * 1.35));
  pts.push(new THREE.Vector2(radius, hw - bevel * 1.35));
  pts.push(new THREE.Vector2(radius - bevel * 0.32, hw - bevel * 0.55));
  pts.push(new THREE.Vector2(rimR + (radius - rimR) * 0.68, hw));
  pts.push(new THREE.Vector2(rimR + (radius - rimR) * 0.35, hw * 0.98));
  pts.push(new THREE.Vector2(rimR * 0.95, hw * 0.84));

  const tireGeom = new THREE.LatheGeometry(pts, 36);
  tireGeom.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeom, mats.tire);
  tireMesh.castShadow = true;
  tireMesh.receiveShadow = true;
  spinGroup.add(tireMesh);

  // Merged concave alloy rim (barrel + outer machined lip + recessed center bowl + spokes + 5 lug bolts)
  const rimParts = [];
  const barrelGeom = new THREE.CylinderGeometry(rimR * 0.97, rimR * 0.97, width * 0.82, 28, 1, true);
  barrelGeom.rotateZ(Math.PI / 2);
  rimParts.push(barrelGeom);

  const lipGeom = new THREE.TorusGeometry(rimR * 0.99, radius * 0.026, 10, 28);
  lipGeom.rotateY(Math.PI / 2);
  lipGeom.translate(outSign * (hw * 0.82), 0, 0);
  rimParts.push(lipGeom);

  // Recessed concave center hub + 5 lug nuts
  const hubX = outSign * (hw * 0.54);
  const lipX = outSign * (hw * 0.8);
  const hubGeom = new THREE.CylinderGeometry(rimR * 0.23, rimR * 0.27, width * 0.22, 18);
  hubGeom.rotateZ(Math.PI / 2);
  hubGeom.translate(hubX, 0, 0);
  rimParts.push(hubGeom);

  for (let l = 0; l < 5; l++) {
    const la = (l / 5) * Math.PI * 2;
    const lug = new THREE.CylinderGeometry(0.013, 0.013, 0.03, 6);
    lug.rotateZ(Math.PI / 2);
    lug.translate(hubX + outSign * 0.05, Math.cos(la) * rimR * 0.14, Math.sin(la) * rimR * 0.14);
    rimParts.push(lug);
  }

  const spokeLen = rimR * 0.88;
  const spokeMidR = rimR * 0.49;
  const dishAngle = outSign * 0.11;
  const spokeCfg = {
    fivespoke: { n: 5, w: rimR * 0.115, t: 0.028, twist: 0, split: 0 },
    multispoke: { n: 10, w: rimR * 0.058, t: 0.024, twist: 0, split: 0 },
    mesh: { n: 8, w: rimR * 0.044, t: 0.022, twist: 0.28, split: 1 },
    turbine: { n: 9, w: rimR * 0.078, t: 0.024, twist: 0.32, split: 0 },
    offroad: { n: 6, w: rimR * 0.165, t: 0.034, twist: 0, split: 0 },
    split: { n: 7, w: rimR * 0.046, t: 0.022, twist: 0.13, split: 1 },
  }[designId] || { n: 5, w: rimR * 0.115, t: 0.028, twist: 0, split: 0 };

  for (let i = 0; i < spokeCfg.n; i++) {
    const baseA = (i / spokeCfg.n) * Math.PI * 2;
    const branches = spokeCfg.split ? [-spokeCfg.twist || -0.14, spokeCfg.twist || 0.14] : [spokeCfg.twist];
    for (const tw of branches) {
      const sg = new THREE.BoxGeometry(spokeCfg.t, spokeLen, spokeCfg.w);
      const a = baseA + tw * 0.35;
      sg.rotateZ(dishAngle);
      sg.rotateX(-(baseA + tw * 0.6));
      sg.translate(
        lerp(hubX, lipX, 0.52),
        Math.cos(a) * spokeMidR,
        Math.sin(a) * spokeMidR
      );
      rimParts.push(sg);
    }
  }

  const mergedRim = mergeGeometries(rimParts, false);
  for (const g of rimParts) g.dispose();
  const rimMesh = new THREE.Mesh(mergedRim, mats.rim);
  rimMesh.castShadow = true;
  spinGroup.add(rimMesh);

  // Cross-drilled metallic brake rotor + 6-piston painted brake caliper
  const discGeom = new THREE.CylinderGeometry(rimR * 0.78, rimR * 0.78, 0.026, 24);
  discGeom.rotateZ(Math.PI / 2);
  const discMesh = new THREE.Mesh(discGeom, mats.disc);
  discMesh.position.x = outSign * (hw * 0.24);
  spinGroup.add(discMesh);

  const calGeom = new THREE.BoxGeometry(0.075, rimR * 0.46, rimR * 0.25);
  const calMesh = new THREE.Mesh(calGeom, mats.caliper);
  calMesh.position.set(outSign * (hw * 0.27), rimR * 0.18, -rimR * 0.5);
  calMesh.rotation.x = 0.32;
  wheelRoot.add(calMesh);

  return { wheelRoot, spinGroup, torusR };
}

/** Build a commercial truck or city bus multi-panel body. */
function buildHeavyVehicleBody(def, mats, panels) {
  const b = def.body;
  const L = b.length;
  const W = b.width;
  const H = b.height;
  const root = new THREE.Group();

  const register = (name, geom, mat, pos = null, detachable = true) => {
    addWhiteVertexColors(geom);
    const mesh = new THREE.Mesh(geom, mat);
    if (pos) mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = name;
    root.add(mesh);
    panels[name] = { mesh, detachable, zone: name };
    return mesh;
  };

  if (b.truck) {
    const cabL = b.cabLength || 2.1;
    const boxL = L - cabL - 0.18;
    const cabZ = L / 2 - cabL / 2;
    const boxZ = -L / 2 + boxL / 2;
    register('hood', new THREE.BoxGeometry(W * 0.92, b.roofH - b.clearance, cabL, 6, 6, 6), mats.paint, [0, (b.roofH + b.clearance) / 2, cabZ], false);
    const cargoMat = mats.paint.clone();
    cargoMat.color = new THREE.Color(0xe6e9ed);
    register('trunk', new THREE.BoxGeometry(W, H - b.clearance - 0.1, boxL, 6, 6, 10), cargoMat, [0, b.clearance + 0.1 + (H - b.clearance - 0.1) / 2, boxZ], false);
    register('bumper_front', new THREE.BoxGeometry(W * 0.96, 0.34, 0.24, 8, 3, 2), mats.trim, [0, b.clearance + 0.14, L / 2 - 0.05], true);
    register('bumper_rear', new THREE.BoxGeometry(W * 0.96, 0.3, 0.2, 8, 3, 2), mats.trim, [0, b.clearance + 0.1, -L / 2 + 0.05], true);
    register('windshield', new THREE.PlaneGeometry(W * 0.82, 0.82, 5, 4), mats.windshield, [0, b.roofH - 0.55, L / 2 + 0.01], false);
    register('grille', new THREE.PlaneGeometry(W * 0.62, 0.52), mats.grille, [0, b.clearance + 0.62, L / 2 + 0.015], false);
  } else {
    register('roof', new THREE.BoxGeometry(W, H - b.clearance, L, 8, 6, 16), mats.paint, [0, (H + b.clearance) / 2, 0], false);
    register('bumper_front', new THREE.BoxGeometry(W * 1.01, 0.36, 0.24, 8, 3, 2), mats.trim, [0, b.clearance + 0.18, L / 2 - 0.04], true);
    register('bumper_rear', new THREE.BoxGeometry(W * 1.01, 0.36, 0.24, 8, 3, 2), mats.trim, [0, b.clearance + 0.18, -L / 2 + 0.04], true);
    const ws = register('windshield', new THREE.PlaneGeometry(W * 0.88, 1.15, 6, 4), mats.windshield, [0, b.clearance + 1.55, L / 2 + 0.015], false);
    ws.rotation.x = -0.04;
    const wl = register('window_l', new THREE.PlaneGeometry(L * 0.84, 1.02, 10, 3), mats.glass, [W / 2 + 0.012, b.clearance + 1.65, 0], false);
    wl.rotation.y = Math.PI / 2;
    const wr = register('window_r', new THREE.PlaneGeometry(L * 0.84, 1.02, 10, 3), mats.glass, [-W / 2 - 0.012, b.clearance + 1.65, 0], false);
    wr.rotation.y = -Math.PI / 2;
  }

  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    const indMat = side === 'l' ? mats.indicatorL : mats.indicatorR;
    register(`headlight_${side}`, new THREE.BoxGeometry(0.32, 0.16, 0.06), mats.headlight.clone(), [sx * (W * 0.35), b.clearance + 0.36, L / 2 + 0.015], false);
    register(`indicator_f${side}`, new THREE.BoxGeometry(0.12, 0.14, 0.06), indMat, [sx * (W * 0.45), b.clearance + 0.36, L / 2 + 0.015], false);
    register(`taillight_${side}`, new THREE.BoxGeometry(0.32, 0.18, 0.06), mats.taillight, [sx * (W * 0.36), b.clearance + 0.42, -L / 2 - 0.015], false);
    register(`indicator_r${side}`, new THREE.BoxGeometry(0.12, 0.16, 0.06), indMat, [sx * (W * 0.46), b.clearance + 0.42, -L / 2 - 0.015], false);
  }
  return root;
}

/**
 * Build a complete vehicle visual hierarchy.
 * Returns { root, bodyGroup, panels, wheels, mats, cockpit, lightPoints, contactShadow }.
 */
export function buildCarModel(def, opts = {}) {
  const paintHex = opts.paint || def.defaultPaint || '#b3121c';
  const rimHex = opts.rim || def.defaultRim || '#c7ccd1';
  const wheelDesign = opts.wheel || def.defaultWheel || 'fivespoke';
  const isPlayer = !!opts.isPlayer;

  const mats = createCarMaterials(paintHex, rimHex);
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const panels = {};

  const b = def.body;
  const L = b.length;
  const W = b.width;
  const zf = def.wheelbase / 2 + def.axleShift;
  const zr = -def.wheelbase / 2 + def.axleShift;

  // Soft underbody contact AO shadow plane (grounds tires & chassis realistically on road surfaces)
  const aoGeom = new THREE.PlaneGeometry(W * 1.18, L * 1.08);
  aoGeom.rotateX(-Math.PI / 2);
  const aoMat = new THREE.MeshBasicMaterial({
    map: getCarContactShadowTexture(),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const contactShadow = new THREE.Mesh(aoGeom, aoMat);
  contactShadow.position.y = 0.025;
  root.add(contactShadow);

  if (b.truck || b.bus) {
    const heavy = buildHeavyVehicleBody(def, mats, panels);
    bodyGroup.add(heavy);
  } else {
    // ------------ High-Resolution Sculpted Automotive Bodywork ------------
    const halfW = W * 0.5;

    // Smooth longitudinal centerline profile (rear valence -> deck -> roof -> windshield -> sculpted hood -> front splitter)
    const centerY = monoCubic([
      [0.0, b.clearance + 0.07],
      [0.022, b.tailH * 0.76],
      [0.05, b.tailH],
      [Math.max(0.07, b.tRear), b.deckH],
      [b.tRoofR, b.roofH],
      [(b.tRoofR + b.tRoofF) * 0.5, b.roofH + 0.018],
      [b.tRoofF, b.roofH - 0.012],
      [b.tCowl, b.hoodH + 0.018],
      [0.84, lerp(b.noseH, b.hoodH, 0.56)],
      [0.955, b.noseH],
      [0.985, lerp(b.clearance, b.noseH, 0.52)],
      [1.0, b.clearance + 0.05],
    ]);

    const beltY = monoCubic([
      [0.0, b.clearance + 0.09],
      [0.035, b.tailH * 0.94],
      [0.18, b.beltH + 0.038],
      [0.46, b.beltH],
      [0.7, b.hoodH + 0.005],
      [0.9, lerp(b.noseH, b.hoodH, 0.38)],
      [0.975, lerp(b.clearance, b.noseH, 0.62)],
      [1.0, b.clearance + 0.06],
    ]);

    const planWidth = (t) => {
      let w = halfW;
      // Aerodynamic nose & tail planform wrap-around curvature
      if (t > 0.78) w *= 1 - b.nose * ((t - 0.78) / 0.22) ** 1.65 * 2.35;
      if (t < 0.19) w *= 1 - b.tail * ((0.19 - t) / 0.19) ** 1.55 * 2.1;

      const z = (t - 0.5) * L;
      // Coke-bottle door waist pinch + muscular front & rear wheel-arch haunches
      const doorMid = smoothstep(0.28, 0.45, t) * (1 - smoothstep(0.55, 0.72, t));
      w -= doorMid * (b.boxy ? 0.006 : 0.024);

      const df = Math.abs(z - zf) / (b.wheelArch * 1.38);
      const dr = Math.abs(z - zr) / (b.wheelArch * 1.42);
      const flareF = df < 1 ? Math.cos(df * Math.PI * 0.5) ** 1.4 * (b.flare + 0.014) : 0;
      const flareR = dr < 1 ? Math.cos(dr * Math.PI * 0.5) ** 1.4 * (b.flare * 1.25 + 0.018) : 0;
      return w + flareF + flareR;
    };

    const sillY = (t) => {
      const z = (t - 0.5) * L;
      let y = b.clearance;
      for (const za of [zf, zr]) {
        const d = Math.abs(z - za) / (b.wheelArch * 1.07);
        if (d < 1) {
          const archTop = def.tires.radius * 2 + 0.038;
          y = Math.max(y, lerp(y, archTop, Math.sqrt(Math.max(0, 1 - d * d))));
        }
      }
      if (t > 0.93) y += ((t - 0.93) / 0.07) * 0.035;
      if (t < 0.07) y += ((0.07 - t) / 0.07) * 0.055;
      return y;
    };

    /**
     * Smooth automotive cross-section evaluator with exact seam continuity at:
     * s = 0.00 : centerline
     * s = 0.40 : roof rail / greenhouse top seam
     * s = 0.55 : beltline / hood-to-fender & window-to-door seam
     * s = 0.82 : sculpted body flank & character crease
     * s = 1.00 : lower rocker sill / wheel-arch lip
     */
    const evalSide = (t, s, signX) => {
      const z = (t - 0.5) * L;
      const wMax = planWidth(t);
      const cy = centerY(t);
      const by = beltY(t);
      const sy = sillY(t);
      const cabinFactor =
        smoothstep(b.tRear - 0.015, b.tRoofR + 0.01, t) *
        (1 - smoothstep(b.tRoofF - 0.01, b.tCowl + 0.018, t));
      const hoodFactor = smoothstep(b.tCowl, b.tCowl + 0.05, t) * (1 - smoothstep(0.92, 0.98, t));
      const shoulderW = wMax * lerp(0.84, b.tumble, cabinFactor);

      let x;
      let y;
      if (s <= 0.40) {
        const u = s / 0.40;
        x = shoulderW * Math.sin(u * Math.PI * 0.5);
        // Subtle sculpted hood power-dome on front-engine sports cars / supercar cowl crease
        const dome = !b.boxy ? hoodFactor * Math.cos(u * Math.PI) * 0.014 : 0;
        y = lerp(cy, lerp(by, cy, 0.93), u * u * 0.62) + dome;
      } else if (s <= 0.55) {
        const u = (s - 0.40) / 0.15;
        x = lerp(shoulderW, wMax * 0.955, u);
        y = lerp(lerp(by, cy, 0.93), by, u);
      } else if (s <= 0.84) {
        const u = (s - 0.55) / 0.29;
        // Upper shoulder character line + sculpted lower door undercut
        const charCrease = Math.sin(u * Math.PI * 1.15) * (b.boxy ? 0.016 : 0.036);
        x = lerp(wMax * 0.955, wMax * 0.985, Math.sqrt(u)) + charCrease;
        y = lerp(by, lerp(sy, by, 0.24), u);
      } else {
        const u = (s - 0.84) / 0.16;
        x = lerp(wMax * 0.985, wMax * 0.885, u * u);
        y = lerp(lerp(sy, by, 0.24), sy, u);
      }
      return [signX * x, y, z];
    };

    const makeSymTopPatch = (t0, t1, nz, nu, sMax = 0.55) => {
      const rows = [];
      for (let iz = 0; iz < nz; iz++) {
        const t = lerp(t0, t1, iz / (nz - 1));
        const row = [];
        for (let iu = 0; iu < nu; iu++) {
          const u = (iu / (nu - 1)) * 2 - 1;
          const pt = evalSide(t, Math.abs(u) * sMax, u >= 0 ? 1 : -1);
          row.push(pt);
        }
        rows.push(row);
      }
      return buildPatchGeometry(rows, true);
    };

    const makeSidePatch = (t0, t1, s0, s1, nz, nu, signX) => {
      const rows = [];
      for (let iz = 0; iz < nz; iz++) {
        const t = lerp(t0, t1, iz / (nz - 1));
        const row = [];
        for (let iu = 0; iu < nu; iu++) {
          const s = lerp(s0, s1, iu / (nu - 1));
          row.push(evalSide(t, s, signX));
        }
        rows.push(row);
      }
      return buildPatchGeometry(rows, signX < 0);
    };

    const registerPanel = (name, geom, mat, detachable = true, pivot = null) => {
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = name;
      bodyGroup.add(mesh);
      panels[name] = { mesh, detachable, pivot, zone: name };
      return mesh;
    };

    const tRearBumper = 0.095;
    const tFrontBumper = 0.895;
    const tDoorR = Math.max(0.28, zr / L + 0.5 + 0.11);
    const tDoorF = Math.min(0.72, zf / L + 0.5 - 0.12);

    // 1. High-density wrap-around Front & Rear Bumpers (s = 0..1.0)
    registerPanel('bumper_front', makeSymTopPatch(tFrontBumper, 1.0, 14, 31, 1.0), mats.paint, true);
    registerPanel('bumper_rear', makeSymTopPatch(0.0, tRearBumper, 14, 31, 1.0), mats.paint, true);

    // 2. Sculpted Hood, Roof, Trunk / Rear Deck (exact seam match at s = 0.55 & s = 0.40)
    registerPanel('hood', makeSymTopPatch(b.tCowl, tFrontBumper, 18, 23, 0.55), mats.paint, true);
    registerPanel('roof', makeSymTopPatch(b.tRoofR, b.tRoofF, 14, 19, 0.40), mats.paint, false);
    registerPanel(
      'trunk',
      makeSymTopPatch(tRearBumper, Math.max(tRearBumper + 0.035, b.tRear), 14, 23, 0.55),
      mats.paint,
      true
    );

    // 3. Flush Automotive Glass: Windshield & Rear Backlite
    registerPanel('windshield', makeSymTopPatch(b.tRoofF, b.tCowl, 10, 17, 0.41), mats.windshield, false);
    if (b.tRoofR - b.tRear > 0.022) {
      registerPanel('window_rear', makeSymTopPatch(b.tRear, b.tRoofR, 10, 17, 0.41), mats.glass, false);
    }

    // 4. High-tessellation Fenders, Doors, Side Glass, Pillars, Door Handles, Side Skirts & Wing Mirrors
    for (const [side, sx] of [['l', 1], ['r', -1]]) {
      const indMat = side === 'l' ? mats.indicatorL : mats.indicatorR;

      registerPanel(`fender_f${side}`, makeSidePatch(tDoorF, tFrontBumper, 0.55, 1.0, 18, 14, sx), mats.paint, true);
      registerPanel(`door_${side}`, makeSidePatch(tDoorR, tDoorF, 0.55, 1.0, 18, 14, sx), mats.paint, true);
      registerPanel(`fender_r${side}`, makeSidePatch(tRearBumper, tDoorR, 0.55, 1.0, 18, 14, sx), mats.paint, true);

      // Flush curved side window glass (s = 0.40..0.55)
      registerPanel(
        `window_${side}`,
        makeSidePatch(Math.max(b.tRear, tDoorR - 0.045), Math.min(b.tCowl, tDoorF + 0.045), 0.40, 0.55, 12, 8, sx),
        mats.glass,
        false
      );

      // Gloss-black A-pillar, B-pillar & C-pillar trim
      const bPillarT = (tDoorR + tDoorF) * 0.5;
      registerPanel(
        `pillar_${side}`,
        makeSidePatch(bPillarT - 0.016, bPillarT + 0.016, 0.395, 0.555, 3, 4, sx * 1.003),
        mats.trim,
        false
      );
      registerPanel(
        `apillar_${side}`,
        makeSidePatch(b.tRoofF, b.tCowl, 0.402, 0.424, 6, 3, sx),
        mats.trim,
        false
      );

      // Flush sculpted exterior door handle
      const hPt = evalSide(lerp(tDoorR, tDoorF, 0.32), 0.62, sx);
      const handleGeom = new THREE.BoxGeometry(0.028, 0.032, 0.16, 1, 1, 2);
      handleGeom.translate(hPt[0] + sx * 0.008, hPt[1], hPt[2]);
      addWhiteVertexColors(handleGeom);
      bodyGroup.add(new THREE.Mesh(handleGeom, mats.paint));

      // Carbon/satin lower rocker side-skirt aero blade between front & rear wheels
      const skLen = (tDoorF - tDoorR) * L * 1.04;
      const skPt = evalSide((tDoorR + tDoorF) * 0.5, 0.99, sx);
      const skirtGeom = new THREE.BoxGeometry(0.065, 0.042, skLen);
      skirtGeom.translate(skPt[0] + sx * 0.018, b.clearance + 0.02, skPt[2]);
      bodyGroup.add(new THREE.Mesh(skirtGeom, mats.carbon));

      // Mid-engine side air intake scoop on supercar/hypercar
      if (b.sideIntake) {
        const iPt = evalSide(tDoorR + 0.03, 0.72, sx);
        const scoopGeom = new THREE.BoxGeometry(0.09, 0.24, 0.42);
        scoopGeom.rotateY(sx * 0.14);
        scoopGeom.translate(iPt[0] - sx * 0.015, iPt[1], iPt[2]);
        bodyGroup.add(new THREE.Mesh(scoopGeom, mats.carbon));
      }

      // Sculpted aerodynamic wing mirror on stalk + reflective glass face (detachable!)
      const mPt = evalSide(b.tCowl - 0.035, 0.555, sx);
      const stalk = new THREE.BoxGeometry(0.09, 0.032, 0.06);
      stalk.rotateZ(sx * 0.25);
      stalk.translate(mPt[0] + sx * 0.04, mPt[1] + 0.03, mPt[2]);
      const cap = new THREE.SphereGeometry(0.085, 12, 10);
      cap.scale(1.15, 0.68, 0.85);
      cap.translate(mPt[0] + sx * 0.105, mPt[1] + 0.058, mPt[2] - 0.01);
      const mirMerged = mergeGeometries([stalk, cap], false);
      stalk.dispose();
      cap.dispose();
      addWhiteVertexColors(mirMerged);
      registerPanel(`mirror_${side}`, mirMerged, mats.paint, true);

      // Mirror reflective glass insert + mirror turn-signal LED strip (hidden automatically if mirror detaches)
      const glassFace = new THREE.PlaneGeometry(0.13, 0.075);
      glassFace.rotateY(Math.PI + sx * 0.18);
      glassFace.translate(mPt[0] + sx * 0.11, mPt[1] + 0.058, mPt[2] - 0.082);
      const glassMesh = new THREE.Mesh(glassFace, mats.mirrorGlass);
      bodyGroup.add(glassMesh);

      const mirLed = new THREE.BoxGeometry(0.09, 0.014, 0.02);
      mirLed.translate(mPt[0] + sx * 0.125, mPt[1] + 0.06, mPt[2] + 0.055);
      addWhiteVertexColors(mirLed);
      const mirLedMesh = new THREE.Mesh(mirLed, indMat);
      bodyGroup.add(mirLedMesh);
      panels[`mirror_${side}`].subMeshes = [glassMesh, mirLedMesh];
    }

    // 5. Underbody chassis pan, front chin splitter, engine bay assembly & deep wheel-well liners
    const panGeom = new THREE.BoxGeometry(W * 0.84, 0.07, L * 0.88);
    panGeom.translate(0, b.clearance + 0.038, 0);
    addWhiteVertexColors(panGeom);
    const panMesh = new THREE.Mesh(panGeom, mats.trim);
    panMesh.castShadow = true;
    bodyGroup.add(panMesh);

    // Sculpted carbon front chin splitter lip
    if (!b.boxy) {
      const splitGeom = new THREE.BoxGeometry(W * 0.9, 0.032, 0.24, 10, 1, 2);
      splitGeom.translate(0, b.clearance + 0.035, L * 0.482);
      addWhiteVertexColors(splitGeom);
      registerPanel('splitter', splitGeom, mats.carbon, false);
    }

    // Detailed under-hood 3D engine block, cylinder heads, intake plenum & strut brace
    if (!b.midEngine) {
      const engBayZ = L * 0.27;
      const engH = Math.max(0.2, (b.hoodH - b.clearance) * 0.5);
      const engBlock = new THREE.BoxGeometry(W * 0.36, engH, L * 0.18);
      engBlock.translate(0, b.clearance + 0.045 + engH * 0.5, engBayZ);
      bodyGroup.add(new THREE.Mesh(engBlock, mats.disc));
      const intakePlenum = new THREE.BoxGeometry(W * 0.26, 0.07, L * 0.15);
      intakePlenum.translate(0, b.clearance + 0.055 + engH, engBayZ);
      bodyGroup.add(new THREE.Mesh(intakePlenum, mats.caliper));
      const strutBar = new THREE.CylinderGeometry(0.015, 0.015, W * 0.7, 8);
      strutBar.rotateZ(Math.PI / 2);
      strutBar.translate(0, b.clearance + 0.085 + engH, zf);
      bodyGroup.add(new THREE.Mesh(strutBar, mats.chrome));
    }

    // Windshield wipers + roof shark-fin antenna
    for (const wxOff of [-0.14, 0.18]) {
      const wiper = new THREE.BoxGeometry(W * 0.34, 0.016, 0.022);
      wiper.rotateY(-0.14);
      wiper.translate(wxOff, b.hoodH + 0.035, (b.tCowl - 0.5) * L - 0.03);
      bodyGroup.add(new THREE.Mesh(wiper, mats.trim));
    }
    const sharkFin = new THREE.ConeGeometry(0.028, 0.11, 4);
    sharkFin.scale(0.55, 1, 2.2);
    sharkFin.translate(0, b.roofH + 0.04, (b.tRoofR - 0.45) * L);
    bodyGroup.add(new THREE.Mesh(sharkFin, mats.paint));

    // Wheel-well inner liners
    for (const za of [zf, zr]) {
      const wellGeom = new THREE.CylinderGeometry(
        def.tires.radius * 1.08,
        def.tires.radius * 1.08,
        W * 0.88,
        20,
        1,
        false,
        0,
        Math.PI
      );
      wellGeom.rotateZ(Math.PI / 2);
      wellGeom.rotateX(-Math.PI / 2);
      wellGeom.translate(0, def.tires.radius * 0.96, za);
      bodyGroup.add(new THREE.Mesh(wellGeom, mats.trim));
    }

    // 6. Front Honeycomb Grille, Lower Corner Air Intakes, Multi-Strake Rear Diffuser & License Plate
    const grilleH = Math.max(0.15, (b.noseH - b.clearance) * 0.48);
    const grilleW = W * (b.midEngine ? 0.44 : 0.52);
    const grilleGeom = new THREE.BoxGeometry(grilleW, grilleH, 0.07, 8, 3, 1);
    grilleGeom.translate(0, b.clearance + grilleH * 0.66, L * 0.486);
    addWhiteVertexColors(grilleGeom);
    registerPanel('grille', grilleGeom, mats.grille, false);

    // Corner bumper air intakes (registered as deformable panels so they bend inward with front bumper!)
    for (const [side, sx] of [['l', 1], ['r', -1]]) {
      const vent = new THREE.BoxGeometry(W * 0.15, grilleH * 0.68, 0.05, 3, 2, 1);
      vent.rotateY(-sx * 0.22);
      vent.translate(sx * W * 0.33, b.clearance + grilleH * 0.54, L * 0.456);
      addWhiteVertexColors(vent);
      registerPanel(`vent_f${side}`, vent, mats.trim, false);
    }

    if (b.diffuser) {
      const diffParts = [];
      const diffBase = new THREE.BoxGeometry(W * 0.8, 0.14, 0.15, 8, 2, 2);
      diffBase.translate(0, b.clearance + 0.075, -L * 0.484);
      diffParts.push(diffBase);
      for (const fx of [-W * 0.26, -W * 0.13, 0, W * 0.13, W * 0.26]) {
        const fin = new THREE.BoxGeometry(0.018, 0.15, 0.18);
        fin.translate(fx, b.clearance + 0.075, -L * 0.488);
        diffParts.push(fin);
      }
      const mergedDiff = mergeGeometries(diffParts, false);
      for (const p of diffParts) p.dispose();
      addWhiteVertexColors(mergedDiff);
      registerPanel('diffuser', mergedDiff, mats.carbon, false);
    }

    // Rear License Plate
    const plateMat = new THREE.MeshStandardMaterial({ map: getLicensePlateTexture(), roughness: 0.35 });
    const plateMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.105), plateMat);
    plateMesh.rotation.y = Math.PI;
    plateMesh.position.set(0, lerp(b.clearance, b.tailH, 0.46), -L * 0.494);
    bodyGroup.add(plateMesh);

    // Dual-wall chrome exhaust tips
    const addExhaust = (x) => {
      const outer = new THREE.CylinderGeometry(0.044, 0.048, 0.17, 16, 1, true);
      outer.rotateX(Math.PI / 2);
      outer.translate(x, b.clearance + 0.095, -L * 0.492);
      bodyGroup.add(new THREE.Mesh(outer, mats.chrome));
      const inner = new THREE.CylinderGeometry(0.036, 0.036, 0.16, 12);
      inner.rotateX(Math.PI / 2);
      inner.translate(x, b.clearance + 0.095, -L * 0.49);
      bodyGroup.add(new THREE.Mesh(inner, mats.trim));
    };
    if (b.exhaust === 'quad') [-W * 0.31, -W * 0.235, W * 0.235, W * 0.31].forEach(addExhaust);
    else if (b.exhaust === 'dual') [-W * 0.29, W * 0.29].forEach(addExhaust);
    else if (b.exhaust === 'center') [-0.075, 0.075].forEach(addExhaust);
    else if (b.exhaust === 'single') addExhaust(-W * 0.29);

    // 7. Flush Multi-Element Projector Headlights, LED DRLs, Sculpted LED Taillights & Functional Turn Indicators!
    // Dark smoked full-width rear taillight garnish channel
    const rearGarnish = new THREE.BoxGeometry(W * 0.82, 0.095, 0.04, 8, 1, 1);
    const tlY = lerp(b.clearance, b.tailH, 0.77);
    rearGarnish.translate(0, tlY, -L * 0.483);
    addWhiteVertexColors(rearGarnish);
    registerPanel('rear_garnish', rearGarnish, mats.trim, false);

    for (const [side, sx] of [['l', 1], ['r', -1]]) {
      const indMat = side === 'l' ? mats.indicatorL : mats.indicatorR;
      const hlW = b.lights === 'round' ? 0.18 : 0.28;
      const hlH = b.lights === 'aggressive' ? 0.068 : b.lights === 'round' ? 0.18 : 0.088;
      // Sample exact 3D surface point right on the sculpted front nose/fender contour so headlights sit 100% flush!
      const noseSample = evalSide(0.938, 0.45, sx);
      const hlX = noseSample[0] * 0.96;
      const hlY = noseSample[1] - 0.016;
      const hlZ = noseSample[2] - 0.012;
      // Positive sx*yaw sweeps outer (+X on left, -X on right) headlight tips BACKWARD (-Z) along the tapered nose;
      // negative pitchTilt tilts the upper edge BACKWARD (-Z) flush with the sloped hood!
      const sweepYaw = sx * 0.42;
      const pitchTilt = -0.35;

      // Dark smoked projector bezel housing flush inside front nose contour
      const bezel = new THREE.BoxGeometry(hlW + 0.02, hlH + 0.018, 0.05, 3, 2, 1);
      bezel.rotateX(pitchTilt);
      bezel.rotateY(sweepYaw);
      bezel.translate(hlX, hlY, hlZ - 0.008);
      addWhiteVertexColors(bezel);
      registerPanel(`hl_bezel_${side}`, bezel, mats.trim, false);

      // Crystalline dual-projector + DRL signature lens
      const hlGeom =
        b.lights === 'round'
          ? new THREE.CylinderGeometry(0.085, 0.085, 0.048, 20).rotateX(Math.PI / 2)
          : new THREE.BoxGeometry(hlW, hlH * 0.66, 0.048, 4, 2, 1);
      if (b.lights !== 'round') {
        hlGeom.rotateX(pitchTilt);
        hlGeom.rotateY(sweepYaw);
      }
      hlGeom.translate(hlX, hlY + 0.003, hlZ + 0.004);
      addWhiteVertexColors(hlGeom);
      registerPanel(`headlight_${side}`, hlGeom, mats.headlight.clone(), false);

      // Front amber LED turn-signal strip beneath projector
      const indF = new THREE.BoxGeometry(hlW * 0.82, 0.02, 0.048, 3, 1, 1);
      indF.rotateX(pitchTilt);
      indF.rotateY(sweepYaw);
      indF.translate(hlX + sx * 0.012, hlY - hlH * 0.44, hlZ + 0.014);
      addWhiteVertexColors(indF);
      registerPanel(`indicator_f${side}`, indF, indMat, false);

      // Sculpted 3D LED Light-Blade Taillight (flush wrap-around contour, no protruding pink bricks!)
      const tlYaw = sx * 0.2;
      const bladeUpper = new THREE.BoxGeometry(0.35, 0.034, 0.05, 4, 1, 1);
      bladeUpper.translate(0, 0.02, 0);
      const bladeLower = new THREE.BoxGeometry(0.28, 0.026, 0.05, 4, 1, 1);
      bladeLower.translate(sx * 0.03, -0.022, 0);
      const bladeOuter = new THREE.BoxGeometry(0.045, 0.074, 0.05, 1, 2, 1);
      bladeOuter.translate(sx * 0.155, 0, 0);
      const tlGeom = mergeGeometries([bladeUpper, bladeLower, bladeOuter], false);
      bladeUpper.dispose();
      bladeLower.dispose();
      bladeOuter.dispose();
      tlGeom.rotateY(tlYaw);
      tlGeom.translate(sx * (W * 0.32), tlY, -L * 0.486);
      addWhiteVertexColors(tlGeom);
      registerPanel(`taillight_${side}`, tlGeom, mats.taillight, false);

      // Rear amber LED sequential-style turn-signal strip inside taillight cluster
      const indR = new THREE.BoxGeometry(0.22, 0.018, 0.052, 3, 1, 1);
      indR.rotateY(tlYaw);
      indR.translate(sx * (W * 0.31), tlY, -L * 0.488);
      addWhiteVertexColors(indR);
      registerPanel(`indicator_r${side}`, indR, indMat, false);

      // Flush subtle reverse LED slit
      const rlGeom = new THREE.BoxGeometry(0.12, 0.02, 0.048);
      rlGeom.rotateY(tlYaw);
      rlGeom.translate(sx * (W * 0.23), tlY - 0.022, -L * 0.488);
      addWhiteVertexColors(rlGeom);
      registerPanel(`reverse_${side}`, rlGeom, mats.reverseLight, false);
    }

    // Center LED light-bar on modern supercar/hypercar/SUV
    if (b.spoiler === 'big' || b.spoiler === 'wing' || b.roofRails) {
      const bar = new THREE.BoxGeometry(W * 0.56, 0.022, 0.045, 6, 1, 1);
      bar.translate(0, tlY + 0.02, -L * 0.489);
      addWhiteVertexColors(bar);
      registerPanel('taillight_bar', bar, mats.taillight, false);
    }

    // 8. Sculpted Rear Spoilers / Active Aero Wings / 4x4 Accessories
    if (b.spoiler === 'wing' || b.spoiler === 'big') {
      const wingH = b.spoiler === 'big' ? 0.23 : 0.155;
      const wingW = W * (b.spoiler === 'big' ? 0.94 : 0.85);
      const wingZ = -L * 0.445;
      const blade = new THREE.BoxGeometry(wingW, 0.028, 0.23, 10, 1, 3);
      blade.rotateX(0.1);
      blade.translate(0, b.deckH + wingH, wingZ);
      // Endplates
      const epL = new THREE.BoxGeometry(0.018, 0.1, 0.26);
      epL.translate(wingW * 0.5, b.deckH + wingH - 0.01, wingZ);
      const epR = new THREE.BoxGeometry(0.018, 0.1, 0.26);
      epR.translate(-wingW * 0.5, b.deckH + wingH - 0.01, wingZ);
      const wingMerged = mergeGeometries([blade, epL, epR], false);
      blade.dispose();
      epL.dispose();
      epR.dispose();
      addWhiteVertexColors(wingMerged);
      registerPanel('spoiler', wingMerged, b.spoiler === 'big' ? mats.carbon : mats.paint, true);

      for (const sx of [-1, 1]) {
        const strut = new THREE.BoxGeometry(0.026, wingH, 0.13);
        strut.translate(sx * wingW * 0.28, b.deckH + wingH * 0.5, wingZ);
        bodyGroup.add(new THREE.Mesh(strut, mats.carbon));
      }
    } else if (b.spoiler === 'lip') {
      const lip = new THREE.BoxGeometry(W * 0.76, 0.032, 0.09, 8, 1, 2);
      lip.rotateX(0.22);
      lip.translate(0, b.deckH + 0.014, -L * 0.452);
      addWhiteVertexColors(lip);
      registerPanel('spoiler', lip, mats.carbon, true);
    }

    if (b.bullbar) {
      const bar = new THREE.BoxGeometry(W * 0.66, 0.4, 0.11, 6, 2, 1);
      bar.translate(0, b.clearance + 0.32, L * 0.512);
      addWhiteVertexColors(bar);
      registerPanel('bullbar', bar, mats.trim, true);
    }
    if (b.spare) {
      const sp = new THREE.CylinderGeometry(
        def.tires.radius * 0.92,
        def.tires.radius * 0.92,
        def.tires.width * 0.85,
        24
      );
      sp.rotateX(Math.PI / 2);
      sp.translate(0, b.beltH, -L * 0.52);
      bodyGroup.add(new THREE.Mesh(sp, mats.tire));
    }
    if (b.roofRails) {
      for (const sx of [-1, 1]) {
        const rail = new THREE.BoxGeometry(0.038, 0.042, (b.tRoofF - b.tRoofR) * L * 0.85);
        rail.translate(sx * W * 0.35, b.roofH + 0.024, ((b.tRoofF + b.tRoofR) * 0.5 - 0.5) * L);
        bodyGroup.add(new THREE.Mesh(rail, mats.trim));
      }
    }
  }

  // ------------ Detailed Interior Cabin (visible through glass from outside + 1st-person Cockpit!) ------------
  let cockpit = null;
  if (!b.truck && !b.bus) {
    if (isPlayer) {
      cockpit = buildCockpit(def, mats);
      bodyGroup.add(cockpit.group);
    } else {
      // Lightweight silhouette interior for NPCs so looking through tinted glass shows real seats & dash
      const cab = new THREE.Group();
      const seatZ = ((b.tRoofR + b.tRoofF) * 0.46 - 0.5) * L;
      const dashZ = (b.tCowl - 0.5) * L - 0.16;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(W * 0.76, 0.24, 0.4), mats.interior);
      dash.position.set(0, b.beltH - 0.08, dashZ);
      const seats = new THREE.Mesh(new THREE.BoxGeometry(W * 0.68, 0.54, 0.14), mats.interior);
      seats.position.set(0, b.clearance + 0.48, seatZ - 0.16);
      cab.add(dash, seats);
      bodyGroup.add(cab);
    }
  }

  // ------------ 4 Sculpted Wheels ------------
  const wheels = [];
  for (let i = 0; i < 4; i++) {
    const left = i % 2 === 0;
    const built = buildWheelMesh(def.tires.radius, def.tires.width, wheelDesign, mats, left);
    root.add(built.wheelRoot);
    wheels.push(built);
  }

  const lightPoints = {
    headL: new THREE.Vector3(W * 0.335, lerp(b.clearance, b.noseH, 0.79), L * 0.48),
    headR: new THREE.Vector3(-W * 0.335, lerp(b.clearance, b.noseH, 0.79), L * 0.48),
    tailL: new THREE.Vector3(W * 0.32, lerp(b.clearance, b.tailH, 0.77), -L * 0.49),
    tailR: new THREE.Vector3(-W * 0.32, lerp(b.clearance, b.tailH, 0.77), -L * 0.49),
  };

  return { root, bodyGroup, panels, wheels, mats, cockpit, lightPoints, wheelDesign, contactShadow };
}

/** Build detailed 1st-person & exterior-visible cockpit: sport bucket seats, bolsters, headrests, center console, shifter, dashboard & live digital cluster. */
function buildCockpit(def, mats) {
  const b = def.body;
  const L = b.length;
  const W = b.width;
  const group = new THREE.Group();

  const seatZ = ((b.tRoofR + b.tRoofF) * 0.46 - 0.5) * L;
  const dashZ = (b.tCowl - 0.5) * L - 0.16;
  const driverX = W * 0.21;
  const dashY = b.beltH - 0.04;

  // Sculpted dashboard + lower footwell firewall bulkhead + infotainment screen + binnacle hood
  const dash = new THREE.Mesh(new THREE.BoxGeometry(W * 0.78, 0.26, 0.44), mats.interior);
  dash.position.set(0, dashY - 0.06, dashZ);
  const firewall = new THREE.Mesh(new THREE.BoxGeometry(W * 0.8, b.beltH - b.clearance, 0.08), mats.interior);
  firewall.position.set(0, (b.beltH + b.clearance) * 0.5, dashZ + 0.18);
  const floorMat = new THREE.Mesh(new THREE.BoxGeometry(W * 0.78, 0.05, Math.abs(dashZ - seatZ) + 0.6), mats.interior);
  floorMat.position.set(0, b.clearance + 0.07, (seatZ + dashZ) * 0.5);
  group.add(dash, firewall, floorMat);

  const navScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.11, 0.03),
    new THREE.MeshStandardMaterial({ color: 0x0d1b2a, emissive: 0x0a2540, emissiveIntensity: 0.7, roughness: 0.15 })
  );
  navScreen.position.set(0, dashY + 0.04, dashZ - 0.19);
  group.add(navScreen);

  const hoodBinnacle = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.24), mats.interior);
  hoodBinnacle.position.set(driverX, dashY + 0.08, dashZ - 0.03);
  group.add(hoodBinnacle);

  // Live canvas instrument cluster (speedometer, RPM bar, gear, turn indicators)
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const clusterMat = new THREE.MeshBasicMaterial({ map: tex });
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.11), clusterMat);
  cluster.position.set(driverX, dashY + 0.105, dashZ - 0.155);
  cluster.rotation.y = Math.PI;
  cluster.rotation.x = 0.12;
  group.add(cluster);

  // Steering column + leather-wrapped sport steering wheel with paddle shifters
  const steeringPivot = new THREE.Group();
  steeringPivot.position.set(driverX, dashY - 0.015, dashZ - 0.28);
  steeringPivot.rotation.x = -0.32;
  group.add(steeringPivot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.02, 12, 32), mats.seatLeather);
  steeringPivot.add(rim);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.036, 18).rotateX(Math.PI / 2), mats.interior);
  steeringPivot.add(hub);
  for (const a of [0, Math.PI, -Math.PI / 2]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.024, 0.018), mats.chrome);
    sp.position.set(Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0);
    sp.rotation.z = a;
    steeringPivot.add(sp);
  }
  for (const sx of [-1, 1]) {
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.075, 0.008), mats.chrome);
    paddle.position.set(sx * 0.115, 0.02, 0.025);
    steeringPivot.add(paddle);
  }
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.042, 0.042), mats.caliper);
  stripe.position.set(0, 0.165, 0);
  steeringPivot.add(stripe);

  // Sculpted sport bucket seats with side bolsters & integrated headrests
  for (const sx of [-1, 1]) {
    const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.46), mats.seatLeather);
    seatCushion.position.set(sx * driverX, b.clearance + 0.18, seatZ + 0.02);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.1), mats.seatLeather);
    seatBack.position.set(sx * driverX, b.clearance + 0.47, seatZ - 0.18);
    seatBack.rotation.x = -0.22;
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.085), mats.seatLeather);
    headrest.position.set(sx * driverX, b.clearance + 0.81, seatZ - 0.25);
    headrest.rotation.x = -0.18;
    group.add(seatCushion, seatBack, headrest);
  }

  // Center tunnel console + aluminum gear selector
  const consoleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.98), mats.interior);
  consoleMesh.position.set(0, b.clearance + 0.24, (seatZ + dashZ) * 0.5);
  const shifter = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.12, 10), mats.chrome);
  shifter.position.set(0, b.clearance + 0.41, (seatZ + dashZ) * 0.5 + 0.08);
  group.add(consoleMesh, shifter);

  // Interior rearview mirror with reflective glass
  const rvm = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.056, 0.026), mats.interior);
  rvm.position.set(0, b.roofH - 0.11, dashZ + 0.02);
  group.add(rvm);

  const eyeLocal = new THREE.Vector3(driverX, b.roofH - 0.225, seatZ + 0.06);

  let lastDraw = 0;
  function updateCluster(speedDisplay, unit, gearLabel, rpmNorm, nightFactor, blinkL = false, blinkR = false) {
    const now = performance.now();
    if (now - lastDraw < 50) return;
    lastDraw = now;
    ctx.fillStyle = nightFactor > 0.3 ? '#060a11' : '#0b111b';
    ctx.fillRect(0, 0, 256, 128);

    ctx.fillStyle = '#1b2535';
    ctx.fillRect(14, 12, 228, 15);
    const barW = Math.round(clamp(rpmNorm, 0, 1.05) * 228);
    ctx.fillStyle = rpmNorm > 0.88 ? '#ff2e4c' : '#00d2ff';
    ctx.fillRect(14, 12, Math.min(228, barW), 15);

    if (blinkL) {
      ctx.fillStyle = '#2ee59d';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('◀', 16, 52);
    }
    if (blinkR) {
      ctx.fillStyle = '#2ee59d';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('▶', 240, 52);
    }

    ctx.fillStyle = '#ff9d1c';
    ctx.font = 'bold 46px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(gearLabel, 20, 102);

    ctx.fillStyle = '#f4f8ff';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round(Math.abs(speedDisplay))), 202, 102);

    ctx.fillStyle = '#8aa0b8';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(unit, 240, 100);
    tex.needsUpdate = true;
  }

  return { group, steeringPivot, eyeLocal, updateCluster };
}
