import * as THREE from 'three';
import { ClearSkyDome } from './ClearSkyDome.js';
import { clamp, DEG, lerp, smoothstep } from '../utils/math.js';

/**
 * Automatic 24-hour Day-Night Cycle powered by `ClearSkyDome` (true linear radiance — zero
 * double-gamma horizon whiteout!), crisp directional sun/moon shadows, natural sky/ground
 * hemisphere fill, and live PBR car-reflection cubemap baking.
 */
export class DayNightCycle {
  constructor(sceneManager, settings) {
    this.sm = sceneManager;
    this.scene = sceneManager.scene;

    this.timeOfDay = settings.manualTimeOfDay ?? 10.5;
    this.manualTime = settings.manualTimeOfDay;
    this.hoursPerSecond = 0.022 * (settings.timeScale ?? 1.0);

    this.nightFactor = 0;
    this.sunElevationDeg = 48;
    this.sunDir = new THREE.Vector3(0.55, 0.72, -0.42).normalize();
    this.cloudCover = 0.16;
    this.fogOverride = 0.000025;
    this._cloudTime = 0;

    // True-linear sky & 3D cumulus cloud dome
    this.sky = new ClearSkyDome(3300);
    this.scene.add(this.sky);

    // Starfield dome visible on clear nights
    this.stars = this._createStars();
    this.scene.add(this.stars);

    // Directional Sun/Moon key light with high-clarity follow-player shadow map
    this.sunLight = new THREE.DirectionalLight(0xfff7ea, 3.2);
    this.sunLight.castShadow = this.sm.preset.shadows;
    this._configureShadowMap();
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Balanced sky/ground ambient bounce
    this.hemiLight = new THREE.HemisphereLight(0x74b4ff, 0x364230, 0.68);
    this.scene.add(this.hemiLight);

    // Dedicated PBR environment reflection scene (sky dome without sun hotspot -> crisp car clearcoat reflections!)
    this._envScene = new THREE.Scene();
    this._envSky = new ClearSkyDome(120);
    this._envSky.material.uniforms.uShowSun.value = 0.0;
    this._envScene.add(this._envSky);

    this._lastEnvBakeHour = -99;
    this._lastEnvCloud = -1;

    this.update(0, new THREE.Vector3());
  }

  _createStars() {
    const count = 1000;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.92 + 0.05);
      const r = 2400;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color: 0xe3eeff,
      size: 4.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      fog: false,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    return pts;
  }

  _configureShadowMap() {
    const p = this.sm.preset;
    this.sunLight.castShadow = p.shadows;
    const s = p.shadowMapSize;
    this.sunLight.shadow.mapSize.width = s;
    this.sunLight.shadow.mapSize.height = s;
    const r = p.shadowRadius;
    const cam = this.sunLight.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 4;
    cam.far = 420;
    cam.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.018;
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  onGraphicsChanged() {
    this._configureShadowMap();
  }

  setManualTime(hourOrNull) {
    this.manualTime = hourOrNull;
    if (hourOrNull !== null && isFinite(hourOrNull)) {
      this.timeOfDay = ((hourOrNull % 24) + 24) % 24;
      this.update(0, this.sunLight.target.position);
      this._bakeEnv();
    }
  }

  get phaseLabel() {
    const h = this.timeOfDay;
    if (h < 5.0 || h >= 21.5) return 'Night';
    if (h < 6.5) return 'Sunrise';
    if (h < 11.0) return 'Morning';
    if (h < 13.5) return 'Noon';
    if (h < 17.2) return 'Afternoon';
    if (h < 19.3) return 'Sunset';
    return 'Twilight';
  }

  get formattedClock() {
    const totalMin = Math.floor(this.timeOfDay * 60) % 1440;
    const hh = Math.floor(totalMin / 60);
    const mm = totalMin % 60;
    return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
  }

  update(dt, focusPos) {
    if (this.manualTime === null) {
      this.timeOfDay = (this.timeOfDay + dt * this.hoursPerSecond) % 24;
    }
    this._cloudTime += dt;

    const hourAngle = ((this.timeOfDay - 6) / 24) * Math.PI * 2;
    const elevRad = Math.sin(hourAngle) * (68 * DEG);
    const azimRad = ((this.timeOfDay - 12) / 24) * Math.PI * 2 + 2.3;
    this.sunElevationDeg = elevRad / DEG;

    this.sunDir
      .set(Math.cos(elevRad) * Math.sin(azimRad), Math.sin(elevRad), Math.cos(elevRad) * Math.cos(azimRad))
      .normalize();

    const dayFactor = smoothstep(-5, 10, this.sunElevationDeg);
    const goldenFactor = smoothstep(-3, 5, this.sunElevationDeg) * (1 - smoothstep(7, 22, this.sunElevationDeg));
    this.nightFactor = 1 - smoothstep(-7, 3, this.sunElevationDeg);

    // Update ClearSkyDome uniforms
    const u = this.sky.material.uniforms;
    u.uSunDir.value.copy(this.sunDir);
    u.uDayFactor.value = dayFactor;
    u.uGoldenFactor.value = goldenFactor;
    u.uNightFactor.value = this.nightFactor;
    u.uCloudCover.value = this.cloudCover;
    u.uTime.value = this._cloudTime;
    this.sky.position.set(focusPos.x, 0, focusPos.z);

    // Stars on clear nights
    this.stars.position.set(focusPos.x, 0, focusPos.z);
    this.stars.material.opacity = clamp(this.nightFactor * (1 - this.cloudCover * 1.15) * 0.95, 0, 0.95);

    // Key Sun / Moon directional light
    const overcastDim = 1 - this.cloudCover * 0.55;
    if (this.sunElevationDeg > -3) {
      const sunCol = new THREE.Color().lerpColors(
        new THREE.Color(0xff8644),
        new THREE.Color(0xfff9f0),
        smoothstep(2, 24, this.sunElevationDeg)
      );
      if (this.cloudCover > 0.35) sunCol.lerp(new THREE.Color(0xd2dce8), this.cloudCover * 0.5);
      this.sunLight.color.copy(sunCol);
      this.sunLight.intensity = lerp(0.18, 3.2, dayFactor) * overcastDim;
      this.sunLight.position.set(
        focusPos.x + this.sunDir.x * 185,
        focusPos.y + Math.max(28, this.sunDir.y * 185),
        focusPos.z + this.sunDir.z * 185
      );
    } else {
      this.sunLight.color.setHex(0x7596c7);
      this.sunLight.intensity = 0.36 * overcastDim;
      this.sunLight.position.set(
        focusPos.x - this.sunDir.x * 160,
        focusPos.y + Math.max(48, -this.sunDir.y * 160),
        focusPos.z - this.sunDir.z * 160
      );
    }
    this.sunLight.target.position.copy(focusPos);
    this.sunLight.target.updateMatrixWorld();

    // Crisp sky/ground hemisphere bounce
    const daySky = new THREE.Color(0x6eb2ff).lerp(new THREE.Color(0x8894a4), this.cloudCover * 0.65);
    const duskSky = new THREE.Color(0xd97b54);
    const nightSky = new THREE.Color(0x131e33);
    const skyAmbient = nightSky.clone().lerp(daySky, dayFactor).lerp(duskSky, goldenFactor * 0.55);

    const groundCol = new THREE.Color(0x0a0d14).lerp(new THREE.Color(0x3a4434), dayFactor);
    this.hemiLight.color.copy(skyAmbient);
    this.hemiLight.groundColor.copy(groundCol);
    this.hemiLight.intensity = lerp(0.26, 0.72, dayFactor);

    // Weather-driven fog only (near-zero 0.000025 in Clear Sky!)
    const fogColor = new THREE.Color(0x79b2ea).lerp(new THREE.Color(0x8d99a8), this.cloudCover * 0.7);
    if (goldenFactor > 0.05) fogColor.lerp(new THREE.Color(0xd8885c), goldenFactor * 0.6);
    if (this.nightFactor > 0.2) fogColor.lerp(new THREE.Color(0x060a14), clamp(this.nightFactor, 0, 0.96));
    this.scene.fog.color.copy(fogColor);
    this.scene.fog.density = this.fogOverride;

    this.sm.scene.environmentIntensity = lerp(0.85, 0.22, this.nightFactor);
    this.sm.renderer.toneMappingExposure = lerp(1.0, 1.06, this.nightFactor);

    if (
      (Math.abs(this.timeOfDay - this._lastEnvBakeHour) > 0.4 && Math.abs(this.timeOfDay - this._lastEnvBakeHour) < 23.5) ||
      Math.abs(this.cloudCover - this._lastEnvCloud) > 0.22 ||
      this._lastEnvBakeHour < 0
    ) {
      this._bakeEnv();
    }
  }

  _bakeEnv() {
    this._lastEnvBakeHour = this.timeOfDay;
    this._lastEnvCloud = this.cloudCover;
    const eu = this._envSky.material.uniforms;
    const su = this.sky.material.uniforms;
    eu.uSunDir.value.copy(this.sunDir);
    eu.uDayFactor.value = su.uDayFactor.value;
    eu.uGoldenFactor.value = su.uGoldenFactor.value;
    eu.uNightFactor.value = su.uNightFactor.value;
    eu.uCloudCover.value = su.uCloudCover.value;
    eu.uTime.value = su.uTime.value;
    this.sm.bakeEnvironment(this._envScene);
  }

  forceEnvBake() {
    this._bakeEnv();
  }
}
