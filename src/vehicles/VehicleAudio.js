import { clamp, lerp } from '../utils/math.js';

/**
 * 100% Original Web Audio API Procedural Sound Engine.
 * Generates multi-harmonic RPM & load-reactive engine audio (per cylinder layout),
 * turbo spool, gear-shift mechanical transients, tire screech, surface-specific tire rolling rumble,
 * brake pad hiss, suspension thuds, metallic collision crunches, high-speed wind rush,
 * rain patter, thunder rumbles, city/countryside ambience, and an optional procedural driving synth pad.
 */
export class VehicleAudio {
  constructor(settings) {
    this.ctx = null;
    this.started = false;
    this.masterVol = settings.masterVolume ?? 0.8;
    this.musicVol = settings.musicVolume ?? 0.35;
    this.engineProfile = 'v8';
    this.cylinders = 8;

    this._noiseBuffer = null;
    this._musicStep = 0;
    this._musicTimer = 0;

    // Unlock Web Audio on first user interaction
    const unlock = () => this.init();
    window.addEventListener('keydown', unlock, { once: false });
    window.addEventListener('pointerdown', unlock, { once: false });
  }

  init() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.started = true;

    const ctx = this.ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.masterVol;
    this.masterGain.connect(ctx.destination);

    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = 1.0;
    this.sfxGain.connect(this.masterGain);

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.musicVol * 0.18;
    this.musicGain.connect(ctx.destination);

    // Shared 2-second white noise buffer for tires, wind, rain, brakes, impacts & ambience
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, sr * 2, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this._noiseBuffer = buf;

    this._setupEngineGraph();
    this._setupTireAndSurfaceGraph();
    this._setupEnvironmentGraph();
  }

  _makeLoopNoise() {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    src.loop = true;
    src.start();
    return src;
  }

  _makeDistortionCurve(amount = 18) {
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  _setupEngineGraph() {
    const ctx = this.ctx;
    // 3 harmonic oscillators + intake noise -> saturation waveshaper -> load-reactive lowpass -> engine bus
    this.engBus = ctx.createGain();
    this.engBus.gain.value = 0.0;

    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 320;
    this.engFilter.Q.value = 1.3;

    this.engShaper = ctx.createWaveShaper();
    this.engShaper.curve = this._makeDistortionCurve(14);

    this.osc1 = ctx.createOscillator(); // primary firing frequency
    this.osc1.type = 'sawtooth';
    this.osc1Gain = ctx.createGain();
    this.osc1Gain.gain.value = 0.42;

    this.osc2 = ctx.createOscillator(); // sub-order burble / cross-plane rumble
    this.osc2.type = 'triangle';
    this.osc2Gain = ctx.createGain();
    this.osc2Gain.gain.value = 0.34;

    this.osc3 = ctx.createOscillator(); // upper mechanical harmonic
    this.osc3.type = 'square';
    this.osc3Gain = ctx.createGain();
    this.osc3Gain.gain.value = 0.14;

    // Intake air roar noise
    this.intakeNoise = this._makeLoopNoise();
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'bandpass';
    this.intakeFilter.frequency.value = 450;
    this.intakeFilter.Q.value = 1.8;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0.0;

    // Turbocharger whistle oscillator
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 1800;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0.0;

    this.osc1.connect(this.osc1Gain).connect(this.engShaper);
    this.osc2.connect(this.osc2Gain).connect(this.engShaper);
    this.osc3.connect(this.osc3Gain).connect(this.engShaper);
    this.intakeNoise.connect(this.intakeFilter).connect(this.intakeGain).connect(this.engFilter);
    this.engShaper.connect(this.engFilter).connect(this.engBus).connect(this.sfxGain);
    this.turboOsc.connect(this.turboGain).connect(this.sfxGain);

    this.osc1.start();
    this.osc2.start();
    this.osc3.start();
    this.turboOsc.start();
  }

  _setupTireAndSurfaceGraph() {
    const ctx = this.ctx;

    // Tire screech (dual resonant peak bandpass filters for realistic rubber squeal)
    const screechSrc = this._makeLoopNoise();
    this.screechFilter1 = ctx.createBiquadFilter();
    this.screechFilter1.type = 'bandpass';
    this.screechFilter1.frequency.value = 1250;
    this.screechFilter1.Q.value = 11;

    this.screechFilter2 = ctx.createBiquadFilter();
    this.screechFilter2.type = 'bandpass';
    this.screechFilter2.frequency.value = 1880;
    this.screechFilter2.Q.value = 9;

    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;
    screechSrc.connect(this.screechFilter1).connect(this.screechGain);
    screechSrc.connect(this.screechFilter2).connect(this.screechGain);
    this.screechGain.connect(this.sfxGain);

    // Tire rolling noise (changes cutoff between smooth asphalt hum and crunchy gravel/grass)
    const rollSrc = this._makeLoopNoise();
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'bandpass';
    this.rollFilter.frequency.value = 210;
    this.rollFilter.Q.value = 0.9;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    rollSrc.connect(this.rollFilter).connect(this.rollGain).connect(this.sfxGain);

    // Brake disc pad hiss / light squeal
    const brakeSrc = this._makeLoopNoise();
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = 'bandpass';
    this.brakeFilter.frequency.value = 3400;
    this.brakeFilter.Q.value = 4.5;
    this.brakeGain = ctx.createGain();
    this.brakeGain.gain.value = 0;
    brakeSrc.connect(this.brakeFilter).connect(this.brakeGain).connect(this.sfxGain);
  }

  _setupEnvironmentGraph() {
    const ctx = this.ctx;

    // Aerodynamic wind rush
    const windSrc = this._makeLoopNoise();
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 380;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.sfxGain);

    // Rain patter
    const rainSrc = this._makeLoopNoise();
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'bandpass';
    this.rainFilter.frequency.value = 1350;
    this.rainFilter.Q.value = 0.65;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(this.rainFilter).connect(this.rainGain).connect(this.sfxGain);

    // City / countryside ambient bed
    const ambSrc = this._makeLoopNoise();
    this.ambFilter = ctx.createBiquadFilter();
    this.ambFilter.type = 'lowpass';
    this.ambFilter.frequency.value = 260;
    this.ambGain = ctx.createGain();
    this.ambGain.gain.value = 0.025;
    ambSrc.connect(this.ambFilter).connect(this.ambGain).connect(this.sfxGain);
  }

  setVolumes(master, music) {
    this.masterVol = master;
    this.musicVol = music;
    if (!this.started) return;
    this.masterGain.gain.setTargetAtTime(master, this.ctx.currentTime, 0.05);
    this.musicGain.gain.setTargetAtTime(music * 0.18, this.ctx.currentTime, 0.08);
  }

  configureForVehicle(def) {
    this.engineProfile = def.engine.sound || 'v8';
    this.cylinders = def.engine.cylinders || 8;
  }

  update(dt, vehicle, weather, paused = false) {
    if (!this.started || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (paused || !vehicle) {
      this.engBus.gain.setTargetAtTime(0, now, 0.06);
      this.screechGain.gain.setTargetAtTime(0, now, 0.05);
      this.rollGain.gain.setTargetAtTime(0, now, 0.05);
      this.windGain.gain.setTargetAtTime(0, now, 0.05);
      this.brakeGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const phys = vehicle.physics;
    const dtn = phys.drivetrain;
    const rpm = dtn.rpm;
    const rpmNorm = clamp(dtn.rpmNorm, 0.08, 1.15);
    const thr = clamp(dtn.throttle, 0, 1);
    const load = clamp(dtn.load, -0.3, 1);
    const speedMs = phys.speedAbs;

    // 1. RPM & Load-dependent multi-harmonic engine synthesis
    // Firing frequency for 4-stroke engine: (RPM / 60) * (cylinders / 2)
    const firingHz = Math.max(24, (rpm / 60) * (this.cylinders / 2));
    const subRatio = this.cylinders === 8 ? 0.5 : this.cylinders === 10 ? 0.6 : 0.5;
    const upperRatio = this.cylinders === 10 ? 1.5 : 2.0;

    this.osc1.frequency.setTargetAtTime(firingHz, now, 0.02);
    this.osc2.frequency.setTargetAtTime(firingHz * subRatio, now, 0.02);
    this.osc3.frequency.setTargetAtTime(firingHz * upperRatio, now, 0.02);

    // Filter opens dramatically under throttle/load and closes into a deep muted burble off-throttle
    const cutoff = lerp(190, 1850, clamp(rpmNorm * 0.62 + Math.max(0, load) * 0.45, 0, 1));
    this.engFilter.frequency.setTargetAtTime(cutoff, now, 0.03);

    const engVol = dtn.running ? 0.13 + thr * 0.11 + rpmNorm * 0.08 : 0.0;
    this.engBus.gain.setTargetAtTime(engVol, now, 0.03);
    this.intakeGain.gain.setTargetAtTime(thr * rpmNorm * 0.18, now, 0.04);
    this.intakeFilter.frequency.setTargetAtTime(320 + rpmNorm * 1100, now, 0.04);

    // Turbo spool whine
    if (vehicle.def.engine.turbo) {
      this.turboOsc.frequency.setTargetAtTime(1600 + dtn.boost * 2600, now, 0.05);
      this.turboGain.gain.setTargetAtTime(dtn.boost * 0.022, now, 0.05);
    } else {
      this.turboGain.gain.setTargetAtTime(0, now, 0.05);
    }

    // 2. Tire screech & surface rolling sound
    let maxSkidPaved = 0;
    let groundedCount = 0;
    let offroadFrac = 0;
    for (const w of phys.wheels) {
      if (!w.grounded) continue;
      groundedCount++;
      const paved = w.surface === 'asphalt' || w.surface === 'concrete';
      if (paved) maxSkidPaved = Math.max(maxSkidPaved, w.skid);
      else offroadFrac += 0.25;
    }

    const wetMute = 1 - (weather ? weather.wetness * 0.45 : 0);
    const screechVol = clamp((maxSkidPaved - 2.2) / 14, 0, 1) * 0.2 * wetMute;
    this.screechGain.gain.setTargetAtTime(screechVol, now, 0.03);
    this.screechFilter1.frequency.setTargetAtTime(1080 + clamp(maxSkidPaved * 22, 0, 420), now, 0.04);

    const rollVol = groundedCount > 0 ? clamp(speedMs / 38, 0, 1) * (0.065 + offroadFrac * 0.11) : 0;
    this.rollFilter.frequency.setTargetAtTime(offroadFrac > 0.2 ? 680 : 195 + speedMs * 4, now, 0.06);
    this.rollGain.gain.setTargetAtTime(rollVol, now, 0.04);

    // 3. Brake sound
    const brakeAmt = phys.controls.brake > 0.25 && speedMs > 3 ? phys.controls.brake * clamp(speedMs / 25, 0, 1) * 0.028 : 0;
    this.brakeGain.gain.setTargetAtTime(brakeAmt, now, 0.04);

    // 4. Suspension bottoming/bump thud
    if (phys.suspensionHits > 0.15) {
      this.playSuspensionThud(clamp(phys.suspensionHits, 0.15, 1));
      phys.suspensionHits = 0;
    }

    // 5. High-speed aerodynamic wind rush
    const windAmt = clamp((speedMs - 14) / 65, 0, 1);
    this.windFilter.frequency.setTargetAtTime(280 + windAmt * 900, now, 0.08);
    this.windGain.gain.setTargetAtTime(windAmt * windAmt * 0.16, now, 0.06);

    // 6. Rain & ambient city/countryside soundscape
    const rainAmt = weather ? weather.rainIntensity : 0;
    this.rainGain.gain.setTargetAtTime(rainAmt * 0.14, now, 0.12);

    const inCity = Math.abs(vehicle.position.x) < 320 && Math.abs(vehicle.position.z) < 320;
    this.ambFilter.frequency.setTargetAtTime(inCity ? 185 : 520, now, 0.4);
    this.ambGain.gain.setTargetAtTime(inCity ? 0.032 : 0.018, now, 0.4);

    // 7. Gentle procedural ambient Horizon synth chord pulse (only when musicVol > 0.02)
    if (this.musicVol > 0.02) {
      this._updateAmbientMusic(dt);
    }
  }

  playGearShift(up = true) {
    if (!this.started || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Short mechanical gearbox clunk + subtle turbo blow-off / exhaust burp
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(up ? 145 : 195, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.075);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  playSuspensionThud(strength = 0.5) {
    if (!this.started || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.11);
    g.gain.setValueAtTime(0.18 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playCollision(severity = 0.5, glassBroken = false) {
    if (!this.started || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const norm = clamp(severity > 2 ? severity / 22 : severity, 0.14, 1.0);

    // 1. Heavy chassis kinetic sub-bass thump
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.28);
    og.gain.setValueAtTime(0.46 * norm, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(og).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.31);

    // 2. Sheet-metal crumple & twisting body-panel creak resonance
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(720 + norm * 1250, now);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.34);
    bp.Q.value = 1.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.5 * norm, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.26 + norm * 0.28);
    src.connect(bp).connect(ng).connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.58);

    // Metallic torsional groan harmonic on medium/severe impacts
    if (norm > 0.28) {
      const metalOsc = ctx.createOscillator();
      const mg = ctx.createGain();
      metalOsc.type = 'square';
      metalOsc.frequency.setValueAtTime(310 + norm * 140, now + 0.02);
      metalOsc.frequency.exponentialRampToValueAtTime(115, now + 0.36);
      mg.gain.setValueAtTime(0.09 * norm, now + 0.02);
      mg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      metalOsc.connect(mg).connect(this.sfxGain);
      metalOsc.start(now + 0.02);
      metalOsc.stop(now + 0.4);
    }

    // 3. Synchronized crystalline glass-shatter & tinkle bursts when headlights/windshield/windows crack or break!
    if (glassBroken || norm > 0.62) {
      const glassSrc = ctx.createBufferSource();
      glassSrc.buffer = this._noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3400, now);
      const gg = ctx.createGain();
      gg.gain.setValueAtTime(0.32 * norm, now);
      gg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      glassSrc.connect(hp).connect(gg).connect(this.sfxGain);
      glassSrc.start(now);
      glassSrc.stop(now + 0.35);

      // Scattered falling glass shard chimes
      for (let k = 0; k < 5; k++) {
        const delay = 0.03 + k * 0.045 + Math.random() * 0.03;
        const chime = ctx.createOscillator();
        const cg = ctx.createGain();
        chime.type = 'sine';
        chime.frequency.setValueAtTime(3600 + Math.random() * 3800, now + delay);
        cg.gain.setValueAtTime(0.055 * norm, now + delay);
        cg.gain.exponentialRampToValueAtTime(0.0008, now + delay + 0.09);
        chime.connect(cg).connect(this.sfxGain);
        chime.start(now + delay);
        chime.stop(now + delay + 0.1);
      }
    }
  }

  playThunder(intensity = 0.8) {
    if (!this.started || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, now);
    lp.frequency.exponentialRampToValueAtTime(55, now + 1.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.42 * intensity, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.0);
    src.connect(lp).connect(g).connect(this.sfxGain);
    src.start(now);
    src.stop(now + 2.0);
  }

  _updateAmbientMusic(dt) {
    this._musicTimer -= dt;
    if (this._musicTimer > 0) return;
    this._musicTimer = 2.4;

    // Warm atmospheric open-world chord progression (Fm9 -> DbMaj7 -> AbMaj7 -> Eb6)
    const chords = [
      [174.61, 207.65, 261.63, 311.13],
      [138.59, 174.61, 207.65, 261.63],
      [207.65, 261.63, 311.13, 392.0],
      [155.56, 196.0, 233.08, 261.63],
    ];
    const notes = chords[this._musicStep % chords.length];
    this._musicStep++;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const freq of notes) {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      lp.type = 'lowpass';
      lp.frequency.value = 620;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      osc.connect(lp).connect(g).connect(this.musicGain);
      osc.start(now);
      osc.stop(now + 2.65);
    }
  }
}
