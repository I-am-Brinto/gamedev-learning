import * as THREE from 'three';

/**
 * Manages vehicle headlights (real SpotLights for player + subtle road-level night beams & LED DRLs),
 * dynamic high-intensity brake lights, night tail lights, reverse lights, and functional blinking
 * amber turn-signal / hazard indicators!
 * Respects broken headlights & taillights from VehicleDamage.
 */
export class VehicleLights {
  constructor(vehicle, isPlayer = false) {
    this.vehicle = vehicle;
    this.isPlayer = isPlayer;
    this.manualOverride = null; // null = auto by nightFactor, true = forced on, false = forced off
    this.headlightsOn = false;
    this.braking = false;
    this.reversing = false;
    this.nightFactor = 0;

    // Functional Turn Indicators: 'off' | 'left' | 'right' | 'hazard'
    this.indicatorMode = 'off';
    this.blinkOnL = false;
    this.blinkOnR = false;
    this._blinkClock = 0;
    this._turnArmed = false;

    this.spots = [];
    this.cones = [];
    const lp = vehicle.model.lightPoints;
    const bodyGroup = vehicle.model.bodyGroup;

    const coneGeom = new THREE.ConeGeometry(0.42, 4.4, 14, 1, true);
    coneGeom.translate(0, -2.2, 0);
    coneGeom.rotateX(-Math.PI / 2);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xdff0ff,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    for (const [side, pt] of [['l', lp.headL], ['r', lp.headR]]) {
      const cone = new THREE.Mesh(coneGeom, coneMat.clone());
      cone.position.copy(pt);
      cone.rotation.x = 0.22;
      cone.visible = false;
      bodyGroup.add(cone);
      this.cones.push({ side, mesh: cone });

      if (isPlayer) {
        const spot = new THREE.SpotLight(0xedf6ff, 0, 105, 0.54, 0.58, 1.3);
        spot.position.copy(pt);
        const target = new THREE.Object3D();
        target.position.set(pt.x * 0.85, pt.y - 0.55, pt.z + 30);
        bodyGroup.add(spot);
        bodyGroup.add(target);
        spot.target = target;
        this.spots.push({ side, spot });
      }
    }
  }

  toggleManual() {
    if (this.manualOverride === null) {
      this.manualOverride = !this.headlightsOn;
    } else {
      this.manualOverride = !this.manualOverride;
    }
    this.refresh();
    return this.headlightsOn;
  }

  toggleIndicator(mode) {
    if (this.indicatorMode === mode) {
      this.indicatorMode = 'off';
    } else {
      this.indicatorMode = mode;
      this._blinkClock = 0;
      this._turnArmed = false;
    }
    this.refresh();
    return this.indicatorMode;
  }

  setAuto() {
    this.manualOverride = null;
    this.refresh();
  }

  update(nightFactor, braking, reversing, fogDensity = 0, dt = 0.016, steerInput = 0) {
    this.nightFactor = nightFactor;
    this.braking = braking;
    this.reversing = reversing;
    const wantOn = this.manualOverride !== null ? this.manualOverride : nightFactor > 0.25;
    this.headlightsOn = wantOn;

    // Auto-cancel left/right turn signal after completing a steering maneuver (just like a real steering column stalk!)
    if (this.isPlayer && (this.indicatorMode === 'left' || this.indicatorMode === 'right')) {
      const wantSign = this.indicatorMode === 'left' ? -1 : 1;
      if (steerInput * wantSign > 0.35) this._turnArmed = true;
      else if (this._turnArmed && Math.abs(steerInput) < 0.08) {
        this.indicatorMode = 'off';
        this._turnArmed = false;
      }
    }

    if (this.indicatorMode !== 'off') {
      this._blinkClock = (this._blinkClock + dt) % 0.68;
      const on = this._blinkClock < 0.34;
      this.blinkOnL = on && (this.indicatorMode === 'left' || this.indicatorMode === 'hazard');
      this.blinkOnR = on && (this.indicatorMode === 'right' || this.indicatorMode === 'hazard');
    } else {
      this.blinkOnL = false;
      this.blinkOnR = false;
    }

    this.refresh(fogDensity);
  }

  refresh(fogDensity = 0) {
    const dmg = this.vehicle.damage;
    const panels = this.vehicle.model.panels;
    const mats = this.vehicle.model.mats;

    for (const side of ['l', 'r']) {
      const broken = dmg ? dmg.brokenLights[side] : false;
      const active = this.headlightsOn && !broken;
      const hlPanel = panels[`headlight_${side}`];
      if (hlPanel) {
        // Crisp LED DRL signature in daytime (0.85), full bright beam at night (2.8)
        hlPanel.mesh.material.emissiveIntensity = broken ? 0 : active ? 2.8 : 0.85;
      }
      const coneEntry = this.cones.find((c) => c.side === side);
      if (coneEntry) {
        // Show subtle volumetric cone ONLY in dense fog; SpotLight handles real night road illumination cleanly!
        const showBeam = active && fogDensity > 0.0025;
        const coneAlpha = showBeam ? Math.min(0.045, fogDensity * 10) : 0;
        coneEntry.mesh.visible = coneAlpha > 0.008;
        coneEntry.mesh.material.opacity = coneAlpha;
      }
      const spotEntry = this.spots.find((s) => s.side === side);
      if (spotEntry) {
        spotEntry.spot.intensity = active ? 64 : 0;
      }
    }

    // Tail + high-intensity brake lights (respect broken rear lights!)
    const tailBrokenBoth = dmg && dmg.brokenLights.tailL && dmg.brokenLights.tailR;
    mats.taillight.emissiveIntensity = tailBrokenBoth
      ? 0
      : this.braking
        ? 3.8
        : this.headlightsOn
          ? 1.35
          : 0.42;
    mats.reverseLight.emissiveIntensity = this.reversing ? 2.6 : 0.0;

    // Blinking amber turn indicators (front, mirror, and rear!)
    if (mats.indicatorL) {
      mats.indicatorL.emissiveIntensity = this.blinkOnL && !(dmg && dmg.brokenLights.l && dmg.brokenLights.tailL) ? 3.2 : 0.0;
    }
    if (mats.indicatorR) {
      mats.indicatorR.emissiveIntensity = this.blinkOnR && !(dmg && dmg.brokenLights.r && dmg.brokenLights.tailR) ? 3.2 : 0.0;
    }
  }
}
