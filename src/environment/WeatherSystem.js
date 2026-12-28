import * as THREE from 'three';
import { clamp, lerp } from '../utils/math.js';

// Clear Sky & Cloudy have virtually ZERO fog so normal daytime visibility is crystal clear!
// Fog only appears meaningfully during Rain/Storms and strongly when Dense Fog is explicitly active.
export const WEATHER_TYPES = [
  { id: 'clear', label: 'Clear Sky', cloud: 0.16, rain: 0.0, wetness: 0.0, fog: 0.000025, thunder: false },
  { id: 'cloudy', label: 'Cloudy', cloud: 0.62, rain: 0.0, wetness: 0.05, fog: 0.00006, thunder: false },
  { id: 'rain', label: 'Rain', cloud: 0.84, rain: 0.55, wetness: 0.8, fog: 0.00048, thunder: false },
  { id: 'heavy_rain', label: 'Heavy Rain', cloud: 0.94, rain: 1.0, wetness: 1.0, fog: 0.00095, thunder: false },
  { id: 'fog', label: 'Dense Fog', cloud: 0.76, rain: 0.0, wetness: 0.35, fog: 0.0046, thunder: false },
  { id: 'thunderstorm', label: 'Thunderstorm', cloud: 0.98, rain: 1.0, wetness: 1.0, fog: 0.0011, thunder: true },
];

/**
 * Dynamic Weather System:
 * - Drives native 3D volumetric cloud coverage in DayNightCycle's Sky shader (no flat grey haze plane!)
 * - Crystal-clear daytime visibility in Clear/Cloudy; atmospheric mist in Rain; thick fog ONLY in Dense Fog
 * - 3D falling rain streak particle field + wet asphalt specular reflections + windshield droplets + lightning
 */
export class WeatherSystem {
  constructor(scene, dayNight) {
    this.scene = scene;
    this.dayNight = dayNight;

    this.currentIndex = 0;
    this.targetIndex = 0;
    this.autoWeather = true;
    this._weatherTimer = 110; // start with a generous clear-sky driving window

    this.cloud = WEATHER_TYPES[0].cloud;
    this.rainIntensity = 0.0;
    this.wetness = 0.0;
    this.fogDensity = WEATHER_TYPES[0].fog;
    this.lightningFlash = 0;
    this._thunderCooldown = 6;
    this.onThunder = null;

    this._buildRainParticles();
    this._buildWindshieldOverlay();

    this.roadMaterials = [];
  }

  get currentWeather() {
    return WEATHER_TYPES[this.targetIndex];
  }

  setWeatherById(id, auto = false) {
    this.autoWeather = auto;
    const idx = WEATHER_TYPES.findIndex((w) => w.id === id);
    if (idx >= 0) this.targetIndex = idx;
  }

  cycleWeather() {
    this.targetIndex = (this.targetIndex + 1) % WEATHER_TYPES.length;
    this._weatherTimer = 110;
    return this.currentWeather;
  }

  registerRoadMaterial(mat) {
    this.roadMaterials.push(mat);
  }

  _buildRainParticles() {
    this.rainCount = 2800;
    const pos = new Float32Array(this.rainCount * 6);
    this._rainSeeds = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this._rainSeeds[i * 3] = (Math.random() - 0.5) * 48;
      this._rainSeeds[i * 3 + 1] = Math.random() * 26;
      this._rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 48;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcfe2f5,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(geom, this.rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    this.scene.add(this.rainLines);
  }

  _buildWindshieldOverlay() {
    const existing = document.getElementById('windshield-rain-canvas');
    if (existing) existing.remove();
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 288;
    c.id = 'windshield-rain-canvas';
    c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;opacity:0;transition:opacity 0.4s;';
    document.body.appendChild(c);
    this.dropCanvas = c;
    this.dropCtx = c.getContext('2d');
    this.drops = [];
    for (let i = 0; i < 65; i++) {
      this.drops.push({
        x: Math.random() * 512,
        y: Math.random() * 288,
        r: 1.5 + Math.random() * 2.8,
        vy: 18 + Math.random() * 45,
      });
    }
  }

  update(dt, cameraPos, vehicleVel, cameraModeId) {
    if (this.autoWeather) {
      this._weatherTimer -= dt;
      if (this._weatherTimer <= 0) {
        // Strongly favor clear & partly-cloudy sunny driving, with occasional rain/fog/storms
        const pool = [0, 0, 0, 1, 1, 2, 0, 3, 4, 5];
        this.targetIndex = pool[Math.floor(Math.random() * pool.length)];
        this._weatherTimer = 85 + Math.random() * 60;
      }
    }

    const target = WEATHER_TYPES[this.targetIndex];
    const blendRate = dt * 0.25;
    this.cloud = lerp(this.cloud, target.cloud, clamp(blendRate, 0, 1));
    this.rainIntensity = lerp(this.rainIntensity, target.rain, clamp(blendRate * 1.3, 0, 1));
    const wetRate = target.wetness > this.wetness ? dt * 0.18 : dt * 0.06;
    this.wetness = lerp(this.wetness, target.wetness, clamp(wetRate, 0, 1));
    this.fogDensity = lerp(this.fogDensity, target.fog, clamp(blendRate * 1.4, 0, 1));

    this.dayNight.cloudCover = this.cloud;
    this.dayNight.fogOverride = this.fogDensity;

    // Wet road reflections & puddle sheen
    for (const mat of this.roadMaterials) {
      mat.roughness = lerp(0.78, 0.16, this.wetness);
      mat.metalness = lerp(0.05, 0.32, this.wetness);
    }

    // Rain particle streaks
    if (this.rainIntensity > 0.02) {
      this.rainLines.visible = true;
      this.rainMat.opacity = clamp(this.rainIntensity * 0.52, 0, 0.58);
      const posAttr = this.rainLines.geometry.attributes.position;
      const arr = posAttr.array;
      const fallSpeed = 24 + this.rainIntensity * 12;
      const streakLen = 0.65 + this.rainIntensity * 0.55;
      const vx = vehicleVel ? -vehicleVel.x * 0.022 : 0;
      const vz = vehicleVel ? -vehicleVel.z * 0.022 : 0;

      const activeCount = Math.floor(this.rainCount * clamp(0.35 + this.rainIntensity * 0.65, 0, 1));
      this.rainLines.geometry.setDrawRange(0, activeCount * 2);

      for (let i = 0; i < activeCount; i++) {
        const si = i * 3;
        let ry = this._rainSeeds[si + 1] - fallSpeed * dt;
        if (ry < -6) ry += 26;
        this._rainSeeds[si + 1] = ry;

        const wx = cameraPos.x + this._rainSeeds[si];
        const wy = cameraPos.y + ry;
        const wz = cameraPos.z + this._rainSeeds[si + 2];

        const vi = i * 6;
        arr[vi] = wx;
        arr[vi + 1] = wy;
        arr[vi + 2] = wz;
        arr[vi + 3] = wx + vx + 0.08;
        arr[vi + 4] = wy - streakLen;
        arr[vi + 5] = wz + vz + 0.04;
      }
      posAttr.needsUpdate = true;
    } else {
      this.rainLines.visible = false;
    }

    // Thunderstorm lightning flashes
    if (target.thunder && this.rainIntensity > 0.55) {
      this._thunderCooldown -= dt;
      if (this._thunderCooldown <= 0) {
        this.lightningFlash = 1.0;
        this._thunderCooldown = 5 + Math.random() * 11;
        const intensity = 0.6 + Math.random() * 0.4;
        setTimeout(() => this.onThunder?.(intensity), 350 + Math.random() * 1200);
      }
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 5.5);
      this.dayNight.hemiLight.intensity += this.lightningFlash * 3.0;
    }

    // Windshield droplets in first-person / hood / bumper cameras
    const inFrontGlassView = cameraModeId === 'cockpit' || cameraModeId === 'hood' || cameraModeId === 'bumper';
    if (this.rainIntensity > 0.05 && inFrontGlassView) {
      this.dropCanvas.style.opacity = String(clamp(this.rainIntensity * 0.85, 0, 0.85));
      this._drawWindshieldDrops(dt, vehicleVel ? vehicleVel.length() : 0);
    } else {
      this.dropCanvas.style.opacity = '0';
    }
  }

  _drawWindshieldDrops(dt, speedMs) {
    const ctx = this.dropCtx;
    ctx.clearRect(0, 0, 512, 288);
    const windPush = clamp(speedMs / 35, 0, 1.4);
    for (const d of this.drops) {
      const dxFromCenter = (d.x - 256) / 256;
      d.y += d.vy * (1 - windPush * 1.45) * dt;
      d.x += dxFromCenter * windPush * 55 * dt;
      if (d.y > 292 || d.y < -6 || d.x < -6 || d.x > 518) {
        d.x = Math.random() * 512;
        d.y = windPush > 0.75 ? 140 + Math.random() * 140 : Math.random() * 280;
      }
      ctx.fillStyle = 'rgba(215, 235, 255, 0.36)';
      ctx.beginPath();
      ctx.ellipse(d.x, d.y, d.r * 0.8, d.r * (1 + windPush * 1.3), -dxFromCenter * windPush * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
