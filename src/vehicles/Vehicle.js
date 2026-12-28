import * as THREE from 'three';
import { VehiclePhysics } from './VehiclePhysics.js';
import { buildCarModel, buildWheelMesh } from './CarModelBuilder.js';
import { VehicleDamage } from './VehicleDamage.js';
import { VehicleLights } from './VehicleLights.js';
import { clamp, lerp } from '../utils/math.js';

const _wheelLocal = new THREE.Vector3();

/**
 * Complete Vehicle entity: physics + multi-panel 3D visual model + localized animated mesh deformation
 * + headlights/taillights/indicators + underbody contact AO + fuel & engine temperature + garage customization.
 */
export class Vehicle {
  constructor(pw, scene, def, opts = {}) {
    this.pw = pw;
    this.scene = scene;
    this.def = def;
    this.isPlayer = !!opts.isPlayer;

    this.paintHex = opts.paint || def.defaultPaint || '#b3121c';
    this.rimHex = opts.rim || def.defaultRim || '#c7ccd1';
    this.wheelDesign = opts.wheel || def.defaultWheel || 'fivespoke';

    this.physics = new VehiclePhysics(pw, def, {
      position: opts.position,
      yaw: opts.yaw,
      ccd: this.isPlayer,
      assists: opts.assists,
      owner: this,
    });

    this.model = buildCarModel(def, {
      paint: this.paintHex,
      rim: this.rimHex,
      wheel: this.wheelDesign,
      isPlayer: this.isPlayer,
    });
    if (scene) scene.add(this.model.root);

    this.damage = new VehicleDamage(this);
    this.lights = new VehicleLights(this, this.isPlayer);

    this.fuelCapacity = def.fuelCapacity || 65;
    this.fuel = this.fuelCapacity;
    this.engineTemp = 86;
    this.odometerMeters = 0;

    this.syncVisuals(0, 0, 'KMH', 0.016);
  }

  get position() {
    return this.physics.position;
  }

  get quaternion() {
    return this.physics.quaternion;
  }

  get speedKmh() {
    return this.physics.speed * 3.6;
  }

  get speedMph() {
    return this.physics.speed * 2.236936;
  }

  stepPhysics(dt, controls) {
    if (this.fuel <= 0) this.physics.drivetrain.running = false;
    else this.physics.drivetrain.running = true;

    const heatPenalty = this.engineTemp > 115 ? clamp(1 - (this.engineTemp - 115) * 0.025, 0.55, 1) : 1;
    const damagePower = clamp(0.45 + 0.55 * this.damage.zones.engine, 0.45, 1);
    this.physics.powerMul = damagePower * heatPenalty;

    this.physics.step(dt, controls);
    this.physics.readState();

    if (this.isPlayer) {
      const dist = this.physics.speedAbs * dt;
      this.odometerMeters += dist;
      const rpmNorm = this.physics.drivetrain.rpmNorm;
      const thr = controls.throttle;
      const litersPerSec = (0.00025 + thr * rpmNorm * 0.011) * (this.def.mass / 1500);
      this.fuel = Math.max(0, this.fuel - litersPerSec * dt);

      const radiatorEff = 0.5 + 0.5 * this.damage.zones.front;
      const airflow = clamp(this.physics.speedAbs / 32, 0.18, 1.35) * radiatorEff;
      const heatGen = 84 + rpmNorm * 18 + thr * 16 + (1 - radiatorEff) * 22;
      const targetTemp = lerp(heatGen, 87, clamp(airflow * 0.55, 0, 0.85));
      this.engineTemp += (targetTemp - this.engineTemp) * clamp(dt * 0.18, 0, 1);
    }
  }

  syncVisuals(nightFactor = 0, fogDensity = 0, speedUnit = 'KMH', dt = 0.016) {
    const phys = this.physics;
    const root = this.model.root;
    root.position.copy(phys.position);
    root.quaternion.copy(phys.quaternion);

    // Advance smooth progressive vertex & panel crash deformation animations
    this.damage.update(dt);

    // Underbody contact shadow opacity scales naturally with wheel ground contact
    if (this.model.contactShadow) {
      const groundRatio = phys.groundedCount / 4;
      this.model.contactShadow.visible = groundRatio > 0;
      this.model.contactShadow.material.opacity = 0.72 * groundRatio * lerp(1.0, 0.45, nightFactor);
    }

    // Sync 4 wheels (suspension travel, steering knuckle angle, rolling spin, plus damaged rim wobble!)
    for (let i = 0; i < 4; i++) {
      const w = phys.wheels[i];
      const wm = this.model.wheels[i];
      phys.wheelLocalCenter(w, _wheelLocal);
      wm.wheelRoot.position.copy(_wheelLocal);
      wm.wheelRoot.rotation.y = w.steer;
      wm.spinGroup.rotation.x = w.spin;
      const baseCamber = w.camberDamage || 0;
      const wobble = w.rimWobble ? Math.sin(w.spin * 2) * w.rimWobble : 0;
      wm.spinGroup.rotation.z = baseCamber + wobble;
    }

    // Sync lights & turn signals
    const c = phys.controls;
    const braking = c.brake > 0.08;
    const reversing = phys.drivetrain.gear < 0;
    this.lights.update(nightFactor, braking, reversing, fogDensity, dt, phys.steerInput);

    // Sync cockpit steering wheel & live speedometer display (including blinking indicator arrows!)
    if (this.model.cockpit) {
      this.model.cockpit.steeringPivot.rotation.z = phys.steerAngle * 7.5;
      const spd = speedUnit === 'MPH' ? this.speedMph : this.speedKmh;
      this.model.cockpit.updateCluster(
        spd,
        speedUnit,
        phys.drivetrain.gearLabel,
        phys.drivetrain.rpmNorm,
        nightFactor,
        this.lights.blinkOnL,
        this.lights.blinkOnR
      );
    }
  }

  refuel() {
    this.fuel = this.fuelCapacity;
  }

  repair() {
    this.damage.repair();
    this.engineTemp = 88;
  }

  setPaint(hex) {
    this.paintHex = hex;
    this.model.mats.paint.color.set(hex);
  }

  setRimColor(hex) {
    this.rimHex = hex;
    this.model.mats.rim.color.set(hex);
  }

  setWheelDesign(designId) {
    if (this.wheelDesign === designId) return;
    this.wheelDesign = designId;
    for (let i = 0; i < 4; i++) {
      const old = this.model.wheels[i];
      this.model.root.remove(old.wheelRoot);
      const built = buildWheelMesh(this.def.tires.radius, this.def.tires.width, designId, this.model.mats, i % 2 === 0);
      this.model.root.add(built.wheelRoot);
      this.model.wheels[i] = built;
    }
  }

  reset(position, yaw) {
    this.physics.reset(position, yaw);
    this.syncVisuals(this.lights.nightFactor, 0, 'KMH', 0.016);
  }

  dispose() {
    if (this.scene && this.model.root) this.scene.remove(this.model.root);
    this.physics.dispose();
  }
}
