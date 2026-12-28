import * as THREE from 'three';
import { mulberry32 } from '../utils/math.js';

const cache = new Map();

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finishTex(canvas, repeatX = 1, repeatY = 1, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/** High-definition 1024x1024 dark aggregate asphalt diffuse, roughness, and bump maps. */
export function getAsphaltTextures() {
  if (cache.has('asphalt')) return cache.get('asphalt');
  const S = 1024;
  const diff = makeCanvas(S, S);
  const dctx = diff.getContext('2d');
  const rough = makeCanvas(S, S);
  const rctx = rough.getContext('2d');
  const bump = makeCanvas(S, S);
  const bctx = bump.getContext('2d');

  const dImg = dctx.createImageData(S, S);
  const rImg = rctx.createImageData(S, S);
  const bImg = bctx.createImageData(S, S);
  const rnd = mulberry32(4219);

  for (let i = 0; i < S * S; i++) {
    const grain = (rnd() - 0.5) * 24 + (rnd() - 0.5) * 14;
    const aggregate = rnd() > 0.975 ? 28 : rnd() < 0.02 ? -14 : 0;
    // Deep, rich dark charcoal asphalt for strong road contrast against markings & car paint
    const base = Math.max(16, Math.min(76, 35 + grain + aggregate));
    const p = i * 4;
    dImg.data[p] = base;
    dImg.data[p + 1] = base + 1;
    dImg.data[p + 2] = base + 3;
    dImg.data[p + 3] = 255;

    const rv = Math.max(115, Math.min(248, 200 - aggregate * 0.9 + grain));
    rImg.data[p] = rv;
    rImg.data[p + 1] = rv;
    rImg.data[p + 2] = rv;
    rImg.data[p + 3] = 255;

    const bv = Math.max(0, Math.min(255, 128 + grain * 2.5 + aggregate * 1.8));
    bImg.data[p] = bv;
    bImg.data[p + 1] = bv;
    bImg.data[p + 2] = bv;
    bImg.data[p + 3] = 255;
  }
  dctx.putImageData(dImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);
  bctx.putImageData(bImg, 0, 0);

  // Subtle glossy tar seal lines
  dctx.strokeStyle = 'rgba(14,15,18,0.55)';
  dctx.lineWidth = 3.2;
  rctx.strokeStyle = 'rgba(80,80,80,0.75)';
  rctx.lineWidth = 4.0;
  for (let k = 0; k < 5; k++) {
    dctx.beginPath();
    rctx.beginPath();
    let x = rnd() * S;
    let y = 0;
    dctx.moveTo(x, y);
    rctx.moveTo(x, y);
    while (y < S) {
      y += 48;
      x += (rnd() - 0.5) * 24;
      dctx.lineTo(x, y);
      rctx.lineTo(x, y);
    }
    dctx.stroke();
    rctx.stroke();
  }

  const out = {
    map: finishTex(diff, 1, 1, true),
    roughnessMap: finishTex(rough, 1, 1, false),
    bumpMap: finishTex(bump, 1, 1, false),
  };
  cache.set('asphalt', out);
  return out;
}

/** Sharp 1024x1024 road lane markings with realistic tire polish tracks & shoulder curbing. */
export function getRoadLaneTexture(lanes = 2, isHighway = false) {
  const key = `road_${lanes}_${isHighway}`;
  if (cache.has(key)) return cache.get(key);
  const W = 1024;
  const H = 1024;
  const { map: baseAsphalt } = getAsphaltTextures();
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.drawImage(baseAsphalt.image, 0, 0, W, H);

  // Subtle road-edge ambient occlusion darkening along curbs
  for (const [x0, x1, a0, a1] of [
    [0, 38, 0.35, 0],
    [W - 38, W, 0, 0.35],
  ]) {
    const eg = ctx.createLinearGradient(x0, 0, x1, 0);
    eg.addColorStop(0, `rgba(0,0,0,${a0})`);
    eg.addColorStop(1, `rgba(0,0,0,${a1})`);
    ctx.fillStyle = eg;
    ctx.fillRect(x0, 0, x1 - x0, H);
  }

  // Darker tire wear tracks in each lane
  for (let l = 0; l < lanes; l++) {
    const cx = ((l + 0.5) / lanes) * W;
    for (const off of [-W * (0.11 / lanes), W * (0.11 / lanes)]) {
      const g = ctx.createLinearGradient(cx + off - 34, 0, cx + off + 34, 0);
      g.addColorStop(0, 'rgba(10,11,14,0)');
      g.addColorStop(0.5, 'rgba(10,11,14,0.28)');
      g.addColorStop(1, 'rgba(10,11,14,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx + off - 34, 0, 68, H);
    }
  }

  // Crisp reflectorized white outer shoulder lines
  ctx.fillStyle = 'rgba(244, 247, 250, 0.94)';
  const edgePad = Math.round(W * 0.036);
  ctx.fillRect(edgePad, 0, 12, H);
  ctx.fillRect(W - edgePad - 12, 0, 12, H);

  if (isHighway && lanes >= 4) {
    const mid = W / 2;
    ctx.fillStyle = 'rgba(246, 188, 28, 0.96)';
    ctx.fillRect(mid - 15, 0, 10, H);
    ctx.fillRect(mid + 5, 0, 10, H);

    ctx.fillStyle = 'rgba(242, 246, 250, 0.92)';
    for (let l = 1; l < lanes; l++) {
      if (l === lanes / 2) continue;
      const lx = Math.round((l / lanes) * W) - 5;
      for (let y = 32; y < H; y += 256) ctx.fillRect(lx, y, 10, 116);
    }
  } else {
    const mid = Math.round(W / 2) - 6;
    ctx.fillStyle = 'rgba(246, 188, 28, 0.95)';
    for (let y = 32; y < H; y += 256) ctx.fillRect(mid, y, 12, 124);
  }

  const tex = finishTex(c, 1, 1, true);
  cache.set(key, tex);
  return tex;
}

/** Concrete / sidewalk pavers texture with crisp joints and micro-grain. */
export function getConcreteTexture() {
  if (cache.has('concrete')) return cache.get('concrete');
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const rnd = mulberry32(991);
  for (let i = 0; i < S * S; i++) {
    const v = 136 + (rnd() - 0.5) * 24;
    const p = i * 4;
    img.data[p] = v;
    img.data[p + 1] = v - 1;
    img.data[p + 2] = v - 4;
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = 'rgba(65,67,72,0.6)';
  ctx.lineWidth = 3;
  for (let k = 0; k <= S; k += 128) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, k);
    ctx.lineTo(S, k);
    ctx.stroke();
  }
  const tex = finishTex(c, 1, 1, true);
  cache.set('concrete', tex);
  return tex;
}

/** Rich grass / terrain micro-detail noise texture. */
export function getTerrainDetailTexture() {
  if (cache.has('terrainDetail')) return cache.get('terrainDetail');
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const rnd = mulberry32(7717);
  for (let i = 0; i < S * S; i++) {
    const blade = (rnd() - 0.5) * 62;
    const n = Math.max(145, Math.min(255, 212 + blade));
    const p = i * 4;
    img.data[p] = Math.min(255, n - 6);
    img.data[p + 1] = Math.min(255, n + 5);
    img.data[p + 2] = Math.min(255, n - 12);
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = finishTex(c, 110, 110, true);
  cache.set('terrainDetail', tex);
  return tex;
}

/** High-contrast architectural building facade diffuse + roughness + night window emissive maps. */
export function getBuildingFacadeTextures(style = 0) {
  const key = `facade_${style}`;
  if (cache.has(key)) return cache.get(key);
  const W = 512;
  const H = 1024;
  const diff = makeCanvas(W, H);
  const dctx = diff.getContext('2d');
  const emis = makeCanvas(W, H);
  const ectx = emis.getContext('2d');
  const rough = makeCanvas(W, H);
  const rctx = rough.getContext('2d');
  const rnd = mulberry32(3100 + style * 97);

  const palettes = [
    { wall: '#b8c0c9', spandrel: '#2b3440', frame: '#3d4550', glassTop: '#244564', glassBot: '#132638' },
    { wall: '#8c4b36', spandrel: '#4b2a20', frame: '#2c221e', glassTop: '#263f54', glassBot: '#14222e' },
    { wall: '#1f2b38', spandrel: '#121922', frame: '#37485c', glassTop: '#205078', glassBot: '#0f283e' },
    { wall: '#cbbca4', spandrel: '#6b6050', frame: '#4a4339', glassTop: '#284458', glassBot: '#172834' },
  ];
  const pal = palettes[style % palettes.length];

  dctx.fillStyle = pal.wall;
  dctx.fillRect(0, 0, W, H);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, W, H);
  rctx.fillStyle = '#dcdcdc';
  rctx.fillRect(0, 0, W, H);

  const cols = style === 2 ? 6 : 4;
  const rows = 12;
  const cw = W / cols;
  const rh = H / rows;
  const padX = style === 2 ? 5 : 14;
  const padY = style === 2 ? 7 : 15;

  for (let r = 0; r < rows; r++) {
    // Baked ambient-occlusion shadow under each floor slab cornice!
    const aoG = dctx.createLinearGradient(0, r * rh, 0, r * rh + 14);
    aoG.addColorStop(0, 'rgba(0,0,0,0.42)');
    aoG.addColorStop(1, 'rgba(0,0,0,0)');
    dctx.fillStyle = aoG;
    dctx.fillRect(0, r * rh, W, 14);

    dctx.fillStyle = pal.spandrel;
    dctx.fillRect(0, r * rh, W, 5);

    for (let col = 0; col < cols; col++) {
      const wx = col * cw + padX;
      const wy = r * rh + padY;
      const ww = cw - padX * 2;
      const wh = rh - padY * 2;
      dctx.fillStyle = pal.frame;
      dctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

      const g = dctx.createLinearGradient(wx, wy, wx + ww * 0.3, wy + wh);
      g.addColorStop(0, pal.glassTop);
      g.addColorStop(0.55, pal.glassBot);
      g.addColorStop(1, '#1d364c');
      dctx.fillStyle = g;
      dctx.fillRect(wx, wy, ww, wh);

      // Subtle interior curtain/blind variation even in daytime
      if (rnd() < 0.35) {
        dctx.fillStyle = 'rgba(190, 205, 220, 0.12)';
        dctx.fillRect(wx + 2, wy + 2, ww - 4, (wh - 4) * (0.35 + rnd() * 0.5));
      }

      // Mirror-smooth glass in roughness map so buildings reflect sky & clouds
      rctx.fillStyle = '#141414';
      rctx.fillRect(wx, wy, ww, wh);

      // Lit offices/apartments at night
      if (rnd() < 0.45) {
        const warm = rnd() < 0.74;
        const bright = 0.55 + rnd() * 0.45;
        ectx.fillStyle = warm
          ? `rgb(${Math.round(255 * bright)}, ${Math.round(212 * bright)}, ${Math.round(140 * bright)})`
          : `rgb(${Math.round(180 * bright)}, ${Math.round(220 * bright)}, ${Math.round(255 * bright)})`;
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }
    }
  }

  const out = {
    map: finishTex(diff, 1, 1, true),
    emissiveMap: finishTex(emis, 1, 1, true),
    roughnessMap: finishTex(rough, 1, 1, false),
  };
  cache.set(key, out);
  return out;
}

/** Detailed tire tread + sidewall ribbing bump map. */
export function getTireTreadTexture() {
  if (cache.has('tread')) return cache.get('tread');
  const W = 256;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#686868';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#141414';
  for (const x of [52, 108, 148, 204]) ctx.fillRect(x - 5, 0, 10, H);
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 6;
  for (let y = 0; y < H; y += 24) {
    ctx.beginPath();
    ctx.moveTo(8, y);
    ctx.lineTo(100, y + 16);
    ctx.moveTo(W - 8, y);
    ctx.lineTo(W - 100, y + 16);
    ctx.stroke();
  }
  const tex = finishTex(c, 1, 7, false);
  cache.set('tread', tex);
  return tex;
}

/** Cross-drilled & slotted metallic brake rotor texture. */
export function getBrakeRotorTexture() {
  if (cache.has('rotor')) return cache.get('rotor');
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#b6bec8';
  ctx.fillRect(0, 0, S, S);
  const cx = S / 2;
  const cy = S / 2;
  // Concentric brushed machining grooves
  for (let r = 45; r < 122; r += 3) {
    ctx.strokeStyle = r % 2 === 0 ? 'rgba(130,138,148,0.45)' : 'rgba(220,226,234,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Center dark hat
  ctx.fillStyle = '#25282e';
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fill();
  // Cross-drilled cooling holes & radial slots
  ctx.fillStyle = '#1a1d22';
  ctx.strokeStyle = '#2a2e35';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 54, cy + Math.sin(a) * 54);
    ctx.lineTo(cx + Math.cos(a + 0.22) * 114, cy + Math.sin(a + 0.22) * 114);
    ctx.stroke();
    for (const rr of [66, 86, 106]) {
      const ha = a + 0.26 + (rr - 66) * 0.004;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ha) * rr, cy + Math.sin(ha) * rr, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  cache.set('rotor', tex);
  return tex;
}

/** Soft elliptical underbody ambient-occlusion contact shadow texture for grounding vehicles on asphalt. */
export function getCarContactShadowTexture() {
  if (cache.has('carAO')) return cache.get('carAO');
  const W = 128;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.scale(1, 2);
  const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.78)');
  g.addColorStop(0.58, 'rgba(0, 0, 0, 0.62)');
  g.addColorStop(0.84, 'rgba(0, 0, 0, 0.24)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  cache.set('carAO', tex);
  return tex;
}

/** Procedural spiderweb cracked glass texture for damaged windshields/windows. */
export function createCrackedGlassTexture(seed = 1, severity = 0.6) {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const rnd = mulberry32(seed * 977 + 13);

  const centers = severity > 0.55 ? 2 : 1;
  for (let ci = 0; ci < centers; ci++) {
    const cx = S * (0.24 + rnd() * 0.52);
    const cy = S * (0.26 + rnd() * 0.48);
    const rays = Math.round(18 + severity * 26);
    const maxR = S * (0.26 + severity * 0.48);

    const angles = [];
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2 + (rnd() - 0.5) * 0.2;
      angles.push(a);
      ctx.strokeStyle = `rgba(240, 248, 255, ${0.65 + rnd() * 0.32})`;
      ctx.lineWidth = 1.2 + rnd() * 1.5;
      ctx.beginPath();
      let x = cx;
      let y = cy;
      ctx.moveTo(x, y);
      const steps = 8;
      const rEnd = maxR * (0.55 + rnd() * 0.5);
      for (let s = 1; s <= steps; s++) {
        const rr = (s / steps) * rEnd;
        const jitter = (rnd() - 0.5) * 0.09;
        x = cx + Math.cos(a + jitter) * rr;
        y = cy + Math.sin(a + jitter) * rr;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const rings = Math.round(5 + severity * 8);
    for (let ri = 1; ri <= rings; ri++) {
      const rr = (ri / rings) * maxR * 0.75;
      ctx.strokeStyle = `rgba(230, 242, 252, ${0.48 + rnd() * 0.32})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i <= angles.length; i++) {
        const a = angles[i % angles.length];
        const rJ = rr * (0.88 + rnd() * 0.24);
        const px = cx + Math.cos(a) * rJ;
        const py = cy + Math.sin(a) * rJ;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 28 * severity + 10);
    g.addColorStop(0, 'rgba(250,253,255,0.92)');
    g.addColorStop(0.4, 'rgba(225,238,250,0.45)');
    g.addColorStop(1, 'rgba(220,235,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 28 * severity + 10, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Grille honeycomb pattern. */
export function getGrilleTexture() {
  if (cache.has('grille')) return cache.get('grille');
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#07080a';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#323840';
  ctx.lineWidth = 3;
  const dx = 16;
  const dy = 14;
  for (let y = 0; y < S + dy; y += dy) {
    const off = (Math.round(y / dy) % 2) * (dx / 2);
    for (let x = -dx; x < S + dx; x += dx) {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 6;
        const px = x + off + Math.cos(a) * 7;
        const py = y + Math.sin(a) * 7;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  const tex = finishTex(c, 5, 2, true);
  cache.set('grille', tex);
  return tex;
}
