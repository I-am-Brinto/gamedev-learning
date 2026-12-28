import * as THREE from 'three';
import { SaveSystem } from './SaveSystem.js';
import { SceneManager } from './SceneManager.js';
import { GameLoop } from './GameLoop.js';
import { PhysicsWorld } from '../physics/PhysicsWorld.js';
import { CollisionSystem } from '../physics/CollisionSystem.js';
import { DayNightCycle } from '../environment/DayNightCycle.js';
import { WeatherSystem } from '../environment/WeatherSystem.js';
import { WorldManager } from '../world/WorldManager.js';
import { TrafficManager } from '../traffic/TrafficManager.js';
import { SkidAndParticles } from '../render/SkidAndParticles.js';
import { CrashFX } from '../render/CrashFX.js';
import { getVehicleDef } from '../vehicles/VehicleDefs.js';
import { Vehicle } from '../vehicles/Vehicle.js';
import { VehicleController } from '../vehicles/VehicleController.js';
import { VehicleAudio } from '../vehicles/VehicleAudio.js';
import { updateDebrisPool } from '../vehicles/VehicleDamage.js';
import { CameraManager } from '../camera/CameraManager.js';
import { ProgressionManager } from '../gameplay/Progression.js';
import { ChallengeManager } from '../gameplay/Challenges.js';
import { HUD } from '../ui/HUD.js';
import { GarageUI } from '../ui/Garage.js';
import { SettingsAndEventsUI } from '../ui/Settings.js';

/**
 * Top-level Game Coordinator connecting Rendering, Rapier3D Physics, Vehicle Simulation,
 * Localized Mesh Deformation, Open-World Streaming, AI Traffic, Day-Night & Weather,
 * Procedural Web Audio, Gameplay Challenges, and HUD / Garage / Settings UI.
 */
export class Game {
  constructor() {
    this.save = new SaveSystem();
    this.playerVehicle = null;
    this.contextAction = null;
    this._garageOrbitAngle = 0.65;
  }

  async init(onProgress) {
    onProgress?.(15, 'Initializing WebGL2 PBR renderer & post-processing…');
    const container = document.getElementById('game-container');
    const hudRoot = document.getElementById('hud-root');

    this.sceneManager = new SceneManager(container, this.save.settings);

    onProgress?.(35, 'Loading Rapier3D WASM rigid-body & contact physics…');
    this.pw = new PhysicsWorld();
    await this.pw.init();
    this.collisions = new CollisionSystem(this.pw);

    onProgress?.(55, 'Generating 2.4×2.4 km open world, mountain tunnel, river bridge & city…');
    this.dayNight = new DayNightCycle(this.sceneManager, this.save.settings);
    this.weather = new WeatherSystem(this.sceneManager.scene, this.dayNight);
    this.world = new WorldManager(this.sceneManager, this.pw, this.weather);
    this.fx = new SkidAndParticles(this.sceneManager.scene);
    this.crashFx = new CrashFX(this.sceneManager.scene, this.world.terrain);

    onProgress?.(75, 'Spawning AI NPC traffic pool & signalized intersections…');
    this.traffic = new TrafficManager(
      this.pw,
      this.sceneManager.scene,
      this.world.roads,
      this.sceneManager.preset.maxTraffic
    );

    onProgress?.(88, 'Building multi-panel deformable player vehicle & audio synthesizer…');
    this.audio = new VehicleAudio(this.save.settings);
    this.weather.onThunder = (intensity) => this.audio.playThunder(intensity);

    this.cameraManager = new CameraManager(
      this.sceneManager.camera,
      this.pw,
      this.sceneManager.renderer.domElement
    );
    this.cameraManager.mouseSensitivity = this.save.settings.mouseSensitivity;
    this.cameraManager.setMode(this.save.settings.cameraIndex || 0, true);

    this.controller = new VehicleController();
    this.progression = new ProgressionManager(this.save);
    this.challenges = new ChallengeManager(this.sceneManager.scene, this.world.terrain, this.save);

    const spawn = this.world.getDefaultSpawn();
    this._spawnPlayerVehicle(this.save.progression.selectedVehicle, spawn.position, spawn.yaw);
    this.traffic.populateInitial(this.playerVehicle.position);

    this._setupUI(hudRoot);
    this._bindEvents();

    this.loop = new GameLoop({
      fixedStep: this.pw.timestep,
      maxSubSteps: 5,
      onFixedUpdate: (dt) => this._fixedUpdate(dt),
      onRender: (dt, alpha, realDt) => this._renderUpdate(dt, alpha, realDt),
    });

    onProgress?.(100, 'Ready to drive!');
    this.loop.start();
  }

  _spawnPlayerVehicle(vehicleId, position, yaw) {
    const def = getVehicleDef(vehicleId) || getVehicleDef('vespera');
    const custom = this.save.getVehicleCustom(def.id, def);

    if (this.playerVehicle) {
      this.playerVehicle.dispose();
    }

    this.playerVehicle = new Vehicle(this.pw, this.sceneManager.scene, def, {
      isPlayer: true,
      position,
      yaw,
      paint: custom.paint,
      wheel: custom.wheel,
      rim: custom.rim,
      assists: this.save.settings.assists,
    });

    this.playerVehicle.physics.drivetrain.mode = this.save.settings.transmission || 'auto';
    this.playerVehicle.physics.drivetrain.onShift = (_gear, up) => this.audio.playGearShift(up);
    this.audio.configureForVehicle(def);
    this.cameraManager.snapToVehicle(this.playerVehicle);
  }

  _setupUI(hudRoot) {
    this.hud = new HUD(hudRoot, {
      onOpenGarage: () => this.toggleGarage(),
      onOpenChallenges: () => this.toggleChallenges(),
      onCycleCamera: () => this._cycleCamera(),
      onOpenSettings: () => this.toggleSettings(),
      onAbortChallenge: () => {
        this.challenges.abortChallenge();
        this.hud.showToast('EVENT ABORTED', 'Returned to Free Roam', '#ff9d1c');
      },
      onContextAction: () => this.contextAction?.(),
    });

    this.garage = new GarageUI(document.body, this.save, {
      getActiveVehicle: () => this.playerVehicle,
      onPreviewVehicle: (id) => {
        const pos = { x: this.playerVehicle.position.x, y: this.playerVehicle.position.y + 0.08, z: this.playerVehicle.position.z };
        const f = this.playerVehicle.physics.forwardVec;
        const yaw = Math.atan2(f.x, f.z);
        this._spawnPlayerVehicle(id, pos, yaw);
      },
      onSelectVehicle: (id) => {
        if (this.playerVehicle.def.id !== id) {
          const pos = { x: this.playerVehicle.position.x, y: this.playerVehicle.position.y + 0.08, z: this.playerVehicle.position.z };
          const f = this.playerVehicle.physics.forwardVec;
          const yaw = Math.atan2(f.x, f.z);
          this._spawnPlayerVehicle(id, pos, yaw);
        }
      },
      onCustomize: (id, custom) => {
        if (this.playerVehicle && this.playerVehicle.def.id === id) {
          this.playerVehicle.setPaint(custom.paint);
          this.playerVehicle.setWheelDesign(custom.wheel);
          this.playerVehicle.setRimColor(custom.rim);
        }
      },
      onRepair: () => {
        if (!this.playerVehicle || !this.playerVehicle.damage.isDamaged) return;
        const cost = this.playerVehicle.damage.repairCost;
        const paid = Math.min(this.save.progression.credits, cost);
        this.save.addCredits(-paid);
        this.playerVehicle.repair();
        this.hud.showToast('VEHICLE REPAIRED', 'Bodywork, glass, lights & alignment restored to factory spec', '#2ee59d');
      },
      onClose: () => this._syncPauseState(),
    });

    this.menus = new SettingsAndEventsUI(document.body, this.save, {
      onSettingsChanged: (s) => this._applySettings(s),
      onSetWeather: (val) => {
        if (val === 'auto') {
          this.weather.autoWeather = true;
        } else {
          this.weather.setWeatherById(val, false);
        }
      },
      onStartChallenge: (id) => {
        this.challenges.startChallenge(id, this.playerVehicle);
        this.cameraManager.snapToVehicle(this.playerVehicle);
        this._syncPauseState();
      },
      onResume: () => this._syncPauseState(),
    });

    this.progression.onToast = (title, sub, accent) => this.hud.showToast(title, sub, accent);
    this.challenges.onEventComplete = (res) => {
      if (res.timedOut) {
        this.hud.showToast(`${res.def.name} • TIME UP`, 'Try again!', '#ff3b47', 4.5);
      } else {
        const recBadge = res.isNewRecord ? ' • NEW PERSONAL BEST!' : '';
        this.hud.showToast(
          `${res.medal} MEDAL • ${res.formattedScore}${recBadge}`,
          `+${res.reward.toLocaleString()} CR earned in ${res.def.name}`,
          res.medal === 'GOLD' ? '#ffd700' : '#00d2ff',
          5.2
        );
      }
    };
  }

  _bindEvents() {
    // Cinematic collision feedback: localized progressive deformation + sparks/glass shards + metal/glass audio + directional camera kick + slow-mo on major wrecks!
    this.collisions.onImpact = (veh, impactOut, isPlayer) => {
      const { severity, glassBroken, worldPoint, worldNormal, impactEnergy } = impactOut;
      if (severity > 0.14 && this.crashFx) {
        const distToCam = worldPoint.distanceTo(this.sceneManager.camera.position);
        if (distToCam < 95) {
          this.crashFx.spawnCrashBurst(
            worldPoint,
            worldNormal,
            veh.physics.velocity,
            severity,
            glassBroken,
            veh.paintHex
          );
        }
      }
      if (isPlayer) {
        this.cameraManager.addImpactImpulse(worldNormal, severity);
        this.audio.playCollision(severity, glassBroken);
        this.progression.onCollision(impactEnergy);
        // Brief cinematic slow-motion (0.28x for 0.36s, smooth recovery over 0.55s) on major high-speed crashes!
        if (severity >= 0.48) {
          this.loop.triggerSlowMotion(0.28, 0.36, 0.55);
        }
      }
    };

    // Controller hotkeys
    const act = this.controller.actions;
    act.onCameraCycle = () => this._cycleCamera();
    act.onReset = () => {
      if (!this.playerVehicle) return;
      const f = this.playerVehicle.physics.forwardVec;
      const curYaw = Math.atan2(f.x, f.z);
      const safe = this.world.getSafeResetTransform(this.playerVehicle.position, curYaw);
      this.playerVehicle.reset(safe.position, safe.yaw);
      this.cameraManager.snapToVehicle(this.playerVehicle);
      this.hud.showToast('VEHICLE RESET', 'Placed back on nearest road', '#00d2ff', 2.0);
    };
    act.onToggleTransmission = () => {
      const dtn = this.playerVehicle.physics.drivetrain;
      dtn.mode = dtn.mode === 'auto' ? 'manual' : 'auto';
      this.save.settings.transmission = dtn.mode;
      this.save.save();
      this.hud.showToast(
        `TRANSMISSION: ${dtn.mode.toUpperCase()}`,
        dtn.mode === 'manual' ? 'Use Shift (Gear Up) & Ctrl (Gear Down)' : 'Automatic gear selection active',
        '#00d2ff',
        2.5
      );
    };
    act.onToggleHeadlights = () => {
      const on = this.playerVehicle.lights.toggleManual();
      this.hud.showToast(`HEADLIGHTS ${on ? 'ON' : 'OFF'}`, 'Press L to toggle', '#ff9d1c', 1.8);
    };
    act.onIndicatorLeft = () => {
      const mode = this.playerVehicle.lights.toggleIndicator('left');
      this.hud.showToast(mode === 'left' ? 'LEFT INDICATOR ON' : 'INDICATORS OFF', 'Keys: [ / ] / H', '#2ee59d', 1.4);
    };
    act.onIndicatorRight = () => {
      const mode = this.playerVehicle.lights.toggleIndicator('right');
      this.hud.showToast(mode === 'right' ? 'RIGHT INDICATOR ON' : 'INDICATORS OFF', 'Keys: [ / ] / H', '#2ee59d', 1.4);
    };
    act.onIndicatorHazard = () => {
      const mode = this.playerVehicle.lights.toggleIndicator('hazard');
      this.hud.showToast(mode === 'hazard' ? 'HAZARD LIGHTS ON' : 'HAZARD LIGHTS OFF', 'Press H to toggle', '#ff9d1c', 1.6);
    };
    act.onShiftUp = () => {
      this.playerVehicle?.physics.drivetrain.requestShift(1);
    };
    act.onShiftDown = () => {
      this.playerVehicle?.physics.drivetrain.requestShift(-1);
    };
    act.onGarage = () => this.toggleGarage();
    act.onPause = () => {
      if (this.garage.open) this.garage.hide();
      else if (this.menus.eventsOpen) this.menus.hideEvents();
      else this.toggleSettings();
    };

    // Additional global shortcuts: Tab (Events), E (Context Action), F3 (Performance Monitor)
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.toggleChallenges();
      } else if (e.code === 'KeyE' && !this.loop.paused && this.contextAction) {
        this.contextAction();
      } else if (e.code === 'F3') {
        e.preventDefault();
        this.save.settings.showPerf = !this.save.settings.showPerf;
        this.save.save();
      }
    });
  }

  _cycleCamera() {
    const mode = this.cameraManager.cycleMode();
    this.save.settings.cameraIndex = this.cameraManager.modeIndex;
    this.save.save();
    this.hud.showToast(`CAMERA: ${mode.name.toUpperCase()}`, 'Press C to switch perspective', '#00d2ff', 1.8);
  }

  toggleGarage() {
    if (this.garage.open) {
      this.garage.hide();
    } else {
      this.menus.hideSettings();
      this.menus.hideEvents();
      this.garage.show(this.playerVehicle);
    }
    this._syncPauseState();
  }

  toggleChallenges() {
    if (this.garage.open) this.garage.hide();
    if (this.menus.eventsOpen) this.menus.hideEvents();
    else this.menus.showEvents();
    this._syncPauseState();
  }

  toggleSettings() {
    if (this.garage.open) this.garage.hide();
    if (this.menus.settingsOpen) {
      this.menus.hideSettings();
    } else {
      this.menus.showSettings(
        this.cameraManager.modeIndex,
        this.weather.autoWeather,
        this.weather.currentWeather.id
      );
    }
    this._syncPauseState();
  }

  _syncPauseState() {
    const modalOpen = this.garage.open || this.menus.anyOpen;
    this.loop.paused = modalOpen;
    this.controller.enabled = !modalOpen;
  }

  _applySettings(s) {
    this.sceneManager.applyGraphicsSettings(s.graphics, s.resolutionScale);
    this.dayNight.onGraphicsChanged();
    this.dayNight.setManualTime(s.manualTimeOfDay);
    this.traffic.setMaxActive(this.sceneManager.preset.maxTraffic);
    this.audio.setVolumes(s.masterVolume, s.musicVolume);
    this.cameraManager.mouseSensitivity = s.mouseSensitivity;
    this.cameraManager.setMode(s.cameraIndex, false);
    if (this.playerVehicle) {
      this.playerVehicle.physics.drivetrain.mode = s.transmission;
      this.playerVehicle.physics.setAssists(s.assists);
    }
  }

  _fixedUpdate(dt) {
    const pv = this.playerVehicle;
    if (!pv) return;

    pv.physics.wetness = this.weather.wetness;
    const controls = this.controller.update(dt, pv);
    pv.stepPhysics(dt, controls);

    this.traffic.stepPhysics(dt, pv, this.weather.wetness);
    this.pw.step();
    pv.physics.readState();
    updateDebrisPool(dt, this.pw, this.sceneManager.scene);

    this.progression.update(dt, pv);
    this.challenges.update(dt, pv);
  }

  _renderUpdate(dt, _alpha, realDt = dt) {
    const pv = this.playerVehicle;
    if (!pv) return;

    // Update environment & streaming
    this.weather.update(dt, this.sceneManager.camera.position, pv.physics.velocity, this.cameraManager.mode.id);
    this.dayNight.update(this.loop.paused ? 0 : dt, pv.position);
    this.world.update(dt, pv.position, this.dayNight.nightFactor);

    // Sync vehicle visuals (progressive deformation animates smoothly with simulation dt)
    pv.syncVisuals(this.dayNight.nightFactor, this.weather.fogDensity, this.save.settings.speedUnit, dt);
    this.traffic.syncVisuals(this.dayNight.nightFactor, this.weather.fogDensity, dt);

    if (!this.loop.paused) {
      this.fx.update(dt, pv, this.weather.wetness);
      this.crashFx?.update(dt, pv, this.fx);
    }

    // Camera: live showroom 3D turntable framing when Garage is open vs normal driving camera!
    if (this.garage.open) {
      this._updateGarageCamera(realDt, pv);
    } else {
      this.cameraManager.update(realDt, pv);
    }

    // Contextual interactions (Gas Stations & Challenge Start Gates)
    let contextText = null;
    this.contextAction = null;
    const gs = this.world.getActiveGasStation(pv.position);
    if (gs && Math.abs(pv.speedKmh) < 18) {
      const needsService = pv.fuel < pv.fuelCapacity * 0.97 || pv.damage.isDamaged;
      contextText = needsService
        ? `${gs.name} — Refuel & Service Vehicle`
        : `${gs.name} — Tank Full & Vehicle Pristine`;
      if (needsService) {
        this.contextAction = () => {
          pv.refuel();
          pv.repair();
          this.hud.showToast('REFUELED & SERVICED', 'Full tank + bodywork restored!', '#2ee59d');
        };
      }
    } else if (!this.challenges.active && this.challenges.nearbyStartDef) {
      const cDef = this.challenges.nearbyStartDef;
      contextText = `${cDef.typeLabel}: ${cDef.name}`;
      this.contextAction = () => {
        this.challenges.startChallenge(cDef, pv);
      };
    }

    this.audio.update(dt, pv, this.weather, this.loop.paused);

    this.hud.update(dt, {
      vehicle: pv,
      dayNight: this.dayNight,
      weather: this.weather,
      cameraManager: this.cameraManager,
      world: this.world,
      traffic: this.traffic,
      challenges: this.challenges,
      progression: this.progression,
      save: this.save,
      loop: this.loop,
      sceneManager: this.sceneManager,
      contextInfo: contextText,
    });

    this.sceneManager.render();
  }

  _updateGarageCamera(dt, pv) {
    // Frame the live 3D car on the right side of the screen while slowly rotating or responding to mouse orbit
    this._garageOrbitAngle += dt * 0.25;
    const angle = this._garageOrbitAngle + this.cameraManager.orbitYaw * 1.4;
    const p = pv.position;
    const f = pv.physics.forwardVec;
    const baseYaw = Math.atan2(f.x, f.z) + angle;
    const dist = 5.4;
    const cam = this.sceneManager.camera;
    cam.fov = 46;
    cam.updateProjectionMatrix();

    cam.position.set(
      p.x + Math.sin(baseYaw) * dist,
      p.y + 1.55 + Math.sin(this.cameraManager.orbitPitch) * 1.2,
      p.z + Math.cos(baseYaw) * dist
    );
    // Offset lookAt slightly to car's screen-left so car renders cleanly in the right 60% of the viewport!
    const rightOfCam = new THREE.Vector3(Math.cos(baseYaw), 0, -Math.sin(baseYaw));
    const lookTarget = new THREE.Vector3(p.x, p.y + 0.72, p.z).addScaledVector(rightOfCam, -1.25);
    cam.up.set(0, 1, 0);
    cam.lookAt(lookTarget);
  }
}
