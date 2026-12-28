import { clamp, formatTime } from '../utils/math.js';

/**
 * Complete AAA Driving Interface:
 * - High-DPI Canvas circular Tachometer with dynamic redline arc & needle sweep
 * - Speedometer (KM/H or MPH), Gear Indicator, Transmission Mode
 * - Fuel Level & Engine Coolant Temperature (°C) bars
 * - Real-time 6-zone Localized Vehicle Damage chassis diagram
 * - Live Driving Assistance badges (ABS, TCS, ESC, STR)
 * - Rotating 2D Canvas Mini-Map showing full Road Network, River, Buildings, NPC Traffic, Gas Stations, Events & Checkpoints
 * - Time of Day, Weather Status, Credits, Live Skill Combos, Active Challenge Banner, Context Prompts, and Performance Monitor
 */
export class HUD {
  constructor(rootEl, callbacks) {
    this.root = rootEl;
    this.cb = callbacks;
    this._toastTimer = 0;

    this._renderDOM();
    this._bindButtons();

    this.tachCanvas = document.getElementById('tach-canvas');
    this.tachCtx = this.tachCanvas.getContext('2d');
    this.dmgCanvas = document.getElementById('damage-canvas');
    this.dmgCtx = this.dmgCanvas.getContext('2d');
    this.mapCanvas = document.getElementById('minimap-canvas');
    this.mapCtx = this.mapCanvas.getContext('2d');
  }

  _renderDOM() {
    this.root.innerHTML = `
      <div class="hud-top-bar">
        <div class="world-status-strip glass-card">
          <div class="status-pill">
            <span class="status-dot"></span>
            <span id="hud-clock">09:30 • Morning</span>
          </div>
          <span style="opacity:0.25">|</span>
          <div id="hud-weather">Clear Sky</div>
          <span style="opacity:0.25">|</span>
          <div id="hud-car-name" style="color:#9adfff">Vespera GT</div>
          <span style="opacity:0.25">|</span>
          <div class="credits-badge" id="hud-credits">30,000 CR</div>
        </div>

        <div class="hud-nav-buttons">
          <button class="hud-btn" id="btn-open-garage">Garage <kbd>G</kbd></button>
          <button class="hud-btn" id="btn-open-challenges">Events <kbd>Tab</kbd></button>
          <button class="hud-btn" id="btn-cycle-camera">Camera <kbd>C</kbd></button>
          <button class="hud-btn" id="btn-open-settings">Settings <kbd>Esc</kbd></button>
        </div>
      </div>

      <!-- Performance Monitor (Section 14) -->
      <div class="perf-overlay glass-card hidden" id="perf-overlay"></div>

      <!-- Center Active Challenge / Skill Chain / Notification Stack -->
      <div class="center-hud-stack">
        <div class="challenge-live-banner glass-card hidden" id="challenge-banner">
          <div>
            <div class="ch-title" id="ch-banner-title">CHECKPOINT RACE</div>
            <div style="font-size:12px;color:#93a3b8" id="ch-banner-sub">Checkpoint 1 / 8</div>
          </div>
          <div class="ch-metric" id="ch-banner-metric">0:00.000</div>
          <button class="hud-btn" style="pointer-events:auto;padding:5px 10px" id="btn-abort-challenge">Abort</button>
        </div>
        <div class="skill-banner hidden" id="skill-banner">DRIFT • 0 PTS</div>
        <div class="toast-banner glass-card hidden" id="toast-banner">
          <div style="font-weight:800;font-size:13px" id="toast-title"></div>
          <div style="font-size:11px;color:#93a3b8" id="toast-sub"></div>
        </div>
      </div>

      <!-- Contextual Prompt (Gas Station Refuel/Repair or Nearby World Challenge Gate) -->
      <div class="context-prompt glass-card hidden" id="context-prompt">
        <span id="context-prompt-text" style="font-size:13px;font-weight:700"></span>
        <button class="hud-btn" id="btn-context-action">Activate <kbd>E</kbd></button>
      </div>

      <!-- Rotating Mini-Map -->
      <div class="minimap-card glass-card">
        <canvas id="minimap-canvas" width="240" height="240"></canvas>
        <div class="minimap-footer">
          <span id="hud-surface">Asphalt</span>
          <span id="hud-camera-name">Chase Cam</span>
        </div>
      </div>

      <!-- Bottom-Right Telemetry Cluster -->
      <div class="telemetry-cluster">
        <div class="damage-vitals-card glass-card">
          <div class="vital-row">
            <div class="vital-label"><span>FUEL</span><span id="hud-fuel-txt">100%</span></div>
            <div class="vital-bar"><div class="vital-fill" id="hud-fuel-bar"></div></div>
          </div>
          <div class="vital-row">
            <div class="vital-label"><span>TEMP</span><span id="hud-temp-txt">88°C</span></div>
            <div class="vital-bar"><div class="vital-fill" id="hud-temp-bar"></div></div>
          </div>
          <div class="damage-row">
            <canvas id="damage-canvas" width="64" height="94"></canvas>
            <div class="assists-grid">
              <div class="assist-tag on" id="tag-abs">ABS</div>
              <div class="assist-tag on" id="tag-tcs">TCS</div>
              <div class="assist-tag" id="tag-esc">ESC</div>
              <div class="assist-tag on" id="tag-str">STR</div>
            </div>
          </div>
        </div>

        <div class="tach-card glass-card">
          <canvas id="tach-canvas" width="280" height="280"></canvas>
          <div class="tach-readout">
            <div class="speed-value" id="hud-speed">0</div>
            <div class="speed-unit" id="hud-unit">KM/H</div>
            <div class="gear-row">
              <div class="gear-badge" id="hud-gear">1</div>
              <div class="trans-mode" id="hud-trans">AUTO</div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.els = {
      clock: document.getElementById('hud-clock'),
      weather: document.getElementById('hud-weather'),
      carName: document.getElementById('hud-car-name'),
      credits: document.getElementById('hud-credits'),
      perf: document.getElementById('perf-overlay'),
      chBanner: document.getElementById('challenge-banner'),
      chTitle: document.getElementById('ch-banner-title'),
      chSub: document.getElementById('ch-banner-sub'),
      chMetric: document.getElementById('ch-banner-metric'),
      skill: document.getElementById('skill-banner'),
      toast: document.getElementById('toast-banner'),
      toastTitle: document.getElementById('toast-title'),
      toastSub: document.getElementById('toast-sub'),
      ctxPrompt: document.getElementById('context-prompt'),
      ctxText: document.getElementById('context-prompt-text'),
      surface: document.getElementById('hud-surface'),
      camName: document.getElementById('hud-camera-name'),
      fuelTxt: document.getElementById('hud-fuel-txt'),
      fuelBar: document.getElementById('hud-fuel-bar'),
      tempTxt: document.getElementById('hud-temp-txt'),
      tempBar: document.getElementById('hud-temp-bar'),
      abs: document.getElementById('tag-abs'),
      tcs: document.getElementById('tag-tcs'),
      esc: document.getElementById('tag-esc'),
      str: document.getElementById('tag-str'),
      speed: document.getElementById('hud-speed'),
      unit: document.getElementById('hud-unit'),
      gear: document.getElementById('hud-gear'),
      trans: document.getElementById('hud-trans'),
    };
  }

  _bindButtons() {
    document.getElementById('btn-open-garage').addEventListener('click', () => this.cb.onOpenGarage?.());
    document.getElementById('btn-open-challenges').addEventListener('click', () => this.cb.onOpenChallenges?.());
    document.getElementById('btn-cycle-camera').addEventListener('click', () => this.cb.onCycleCamera?.());
    document.getElementById('btn-open-settings').addEventListener('click', () => this.cb.onOpenSettings?.());
    document.getElementById('btn-abort-challenge').addEventListener('click', () => this.cb.onAbortChallenge?.());
    document.getElementById('btn-context-action').addEventListener('click', () => this.cb.onContextAction?.());
  }

  showToast(title, subtitle = '', accent = '#00d2ff', duration = 3.4) {
    this.els.toastTitle.textContent = title;
    this.els.toastSub.textContent = subtitle;
    this.els.toast.style.borderLeftColor = accent;
    this.els.toast.classList.remove('hidden');
    this._toastTimer = duration;
  }

  update(dt, state) {
    const {
      vehicle,
      dayNight,
      weather,
      cameraManager,
      world,
      traffic,
      challenges,
      progression,
      save,
      loop,
      sceneManager,
      contextInfo,
    } = state;
    if (!vehicle) return;

    if (this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) this.els.toast.classList.add('hidden');
    }

    const phys = vehicle.physics;
    const dtn = phys.drivetrain;
    const settings = save.settings;
    const unit = settings.speedUnit;

    // Top bar
    this.els.clock.textContent = `${dayNight.formattedClock} • ${dayNight.phaseLabel}`;
    this.els.weather.textContent = weather.currentWeather.label;
    this.els.carName.textContent = vehicle.def.name;
    this.els.credits.textContent = `${save.progression.credits.toLocaleString()} CR`;

    // Speed, Gear, Transmission
    const spd = unit === 'MPH' ? Math.abs(vehicle.speedMph) : Math.abs(vehicle.speedKmh);
    this.els.speed.textContent = String(Math.round(spd));
    this.els.unit.textContent = unit === 'MPH' ? 'MPH' : 'KM/H';
    this.els.gear.textContent = dtn.gearLabel;
    this.els.gear.classList.toggle('redline', dtn.rpmNorm > 0.92);
    this.els.trans.textContent = dtn.mode === 'manual' ? 'MANUAL' : 'AUTO';

    // Fuel & Coolant Temp
    const fuelPct = clamp((vehicle.fuel / vehicle.fuelCapacity) * 100, 0, 100);
    this.els.fuelTxt.textContent = `${Math.round(fuelPct)}%`;
    this.els.fuelBar.style.width = `${fuelPct}%`;
    this.els.fuelBar.style.background = fuelPct < 18 ? '#ff3b47' : '#00d2ff';

    const temp = Math.round(vehicle.engineTemp);
    const tempPct = clamp(((temp - 60) / 70) * 100, 5, 100);
    this.els.tempTxt.textContent = `${temp}°C`;
    this.els.tempBar.style.width = `${tempPct}%`;
    this.els.tempBar.style.background = temp > 112 ? '#ff3b47' : temp > 103 ? '#ff9d1c' : '#2ee59d';

    // Driving Assists
    const setAssist = (el, enabled, intervening) => {
      el.classList.toggle('on', !!enabled);
      el.classList.toggle('active', !!enabled && !!intervening);
    };
    setAssist(this.els.abs, phys.assists.abs, phys.absActive);
    setAssist(this.els.tcs, phys.assists.tcs, phys.tcsActive);
    setAssist(this.els.esc, phys.assists.esc, phys.escActive);
    setAssist(this.els.str, phys.assists.steering, false);

    // Surface & Camera footer
    const surf = phys.wheels.find((w) => w.grounded)?.surface || 'Airborne';
    this.els.surface.textContent = surf.charAt(0).toUpperCase() + surf.slice(1) + (weather.wetness > 0.35 ? ' (Wet)' : '');
    this.els.camName.textContent = cameraManager.mode.name;

    // Live Skill Banner
    if (progression.liveSkill && progression.liveSkill.points >= 40) {
      this.els.skill.textContent = `${progression.liveSkill.type} • ${Math.round(progression.liveSkill.points).toLocaleString()} PTS`;
      this.els.skill.classList.remove('hidden');
    } else {
      this.els.skill.classList.add('hidden');
    }

    // Active Challenge HUD Banner
    if (challenges.active) {
      const act = challenges.active;
      const def = act.def;
      this.els.chBanner.classList.remove('hidden');
      this.els.chTitle.textContent = def.name;
      if (def.checkpoints) {
        this.els.chSub.textContent = `Checkpoint ${act.cpIndex + 1} / ${def.checkpoints.length} • Gold ${formatTime(def.gold)}`;
        this.els.chMetric.textContent = formatTime(act.elapsed);
      } else if (def.type === 'speed') {
        const rem = Math.max(0, def.timeLimit - act.elapsed);
        this.els.chSub.textContent = `Target ${def.gold} km/h • Time left ${rem.toFixed(1)}s`;
        this.els.chMetric.textContent = `${Math.round(Math.abs(vehicle.speedKmh))} km/h`;
      } else if (def.type === 'drift') {
        const rem = Math.max(0, def.timeLimit - act.elapsed);
        this.els.chSub.textContent = `Gold ${def.gold.toLocaleString()} pts • ${rem.toFixed(1)}s left`;
        this.els.chMetric.textContent = `${Math.round(act.driftPoints).toLocaleString()} PTS`;
      } else if (def.type === 'distance') {
        const rem = Math.max(0, def.timeLimit - act.elapsed);
        this.els.chSub.textContent = `Gold ${(def.gold / 1000).toFixed(1)} km • ${rem.toFixed(1)}s left`;
        this.els.chMetric.textContent = `${(act.distanceMeters / 1000).toFixed(2)} KM`;
      }
    } else {
      this.els.chBanner.classList.add('hidden');
    }

    // Contextual bottom prompt (Gas Station or Challenge Start Ring)
    if (contextInfo) {
      this.els.ctxText.textContent = contextInfo;
      this.els.ctxPrompt.classList.remove('hidden');
    } else {
      this.els.ctxPrompt.classList.add('hidden');
    }

    // Performance Monitor (Section 14)
    if (settings.showPerf) {
      this.els.perf.classList.remove('hidden');
      this.els.perf.innerHTML =
        `FPS: <strong>${loop.fps.toFixed(0)}</strong> (${loop.frameTimeMs.toFixed(2)} ms)<br>` +
        `Draw Calls: <strong>${sceneManager.drawCalls}</strong> | Tris: ${(sceneManager.triangles / 1000).toFixed(1)}k<br>` +
        `Active NPCs: <strong>${traffic.activeCount}</strong> / ${traffic.maxActive}<br>` +
        `Physics Step: <strong>${loop.physicsTimeMs.toFixed(2)} ms</strong> | Preset: ${sceneManager.presetName}`;
    } else {
      this.els.perf.classList.add('hidden');
    }

    // Canvas gauges & minimap
    this._drawTachometer(
      dtn.rpm,
      vehicle.def.engine.redline,
      vehicle.def.engine.limiter,
      vehicle.lights?.blinkOnL,
      vehicle.lights?.blinkOnR
    );
    this._drawDamageDiagram(vehicle.damage.zones);
    this._drawMinimap(vehicle, world, traffic, challenges);
  }

  _drawTachometer(rpm, redline, limiter, blinkL = false, blinkR = false) {
    const ctx = this.tachCtx;
    const W = 280;
    const H = 280;
    ctx.clearRect(0, 0, W, H);

    const cx = W / 2;
    const cy = H / 2;
    const R = 118;
    const startA = Math.PI * 0.76;
    const spanA = Math.PI * 1.48;
    const maxScale = Math.ceil(limiter / 1000) * 1000;

    // Background track
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.beginPath();
    ctx.arc(cx, cy, R, startA, startA + spanA);
    ctx.stroke();

    // Redline danger zone arc
    const redStart = startA + clamp(redline / maxScale, 0, 1) * spanA;
    ctx.strokeStyle = 'rgba(255, 46, 99, 0.42)';
    ctx.beginPath();
    ctx.arc(cx, cy, R, redStart, startA + spanA);
    ctx.stroke();

    // Live RPM arc
    const rpmFrac = clamp(rpm / maxScale, 0, 1);
    const curA = startA + rpmFrac * spanA;
    const grad = ctx.createLinearGradient(20, H, W - 20, 20);
    grad.addColorStop(0, '#00d2ff');
    grad.addColorStop(0.75, '#38ef7d');
    grad.addColorStop(1, '#ff2e63');
    ctx.strokeStyle = rpm >= redline * 0.96 ? '#ff2e63' : grad;
    ctx.beginPath();
    ctx.arc(cx, cy, R, startA, Math.max(startA + 0.02, curA));
    ctx.stroke();

    // 1,000 RPM ticks & labels
    const ticks = maxScale / 1000;
    ctx.fillStyle = 'rgba(225,235,248,0.65)';
    ctx.font = 'bold 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= ticks; i++) {
      const a = startA + (i / ticks) * spanA;
      const tx = cx + Math.cos(a) * (R - 23);
      const ty = cy + Math.sin(a) * (R - 23);
      ctx.fillStyle = i * 1000 >= redline ? '#ff5c7c' : 'rgba(225,235,248,0.65)';
      ctx.fillText(String(i), tx, ty);
    }

    // Functional blinking turn-signal indicator arrows inside gauge cluster
    if (blinkL) {
      ctx.fillStyle = '#2ee59d';
      ctx.font = 'bold 18px Inter, sans-serif';
      ctx.fillText('◀', cx - 54, cy - 42);
    }
    if (blinkR) {
      ctx.fillStyle = '#2ee59d';
      ctx.font = 'bold 18px Inter, sans-serif';
      ctx.fillText('▶', cx + 54, cy - 42);
    }
  }

  _drawDamageDiagram(zones) {
    const ctx = this.dmgCtx;
    ctx.clearRect(0, 0, 64, 94);

    const healthColor = (h) => {
      if (h > 0.85) return 'rgba(46, 229, 157, 0.72)';
      if (h > 0.52) return 'rgba(255, 157, 28, 0.86)';
      return 'rgba(255, 59, 71, 0.92)';
    };

    // Chassis silhouette split into Front, Rear, Left, Right, Cabin/Engine, Suspension wheels
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';

    // Front bumper/hood
    ctx.fillStyle = healthColor(zones.front);
    ctx.beginPath();
    ctx.roundRect(16, 6, 32, 20, [10, 10, 2, 2]);
    ctx.fill();
    ctx.stroke();

    // Engine block indicator inside hood
    ctx.fillStyle = healthColor(zones.engine);
    ctx.fillRect(24, 12, 16, 10);

    // Left flank
    ctx.fillStyle = healthColor(zones.left);
    ctx.fillRect(14, 28, 10, 36);

    // Right flank
    ctx.fillStyle = healthColor(zones.right);
    ctx.fillRect(40, 28, 10, 36);

    // Center cabin
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(25, 28, 14, 36);

    // Rear trunk/bumper
    ctx.fillStyle = healthColor(zones.rear);
    ctx.beginPath();
    ctx.roundRect(16, 66, 32, 20, [2, 2, 9, 9]);
    ctx.fill();
    ctx.stroke();

    // 4 Suspension/Wheel indicators
    ctx.fillStyle = healthColor(zones.suspension);
    for (const [wx, wy] of [[9, 16], [51, 16], [9, 64], [51, 64]]) {
      ctx.fillRect(wx, wy, 4, 13);
    }
  }

  _drawMinimap(vehicle, world, traffic, challenges) {
    const ctx = this.mapCtx;
    const S = 240;
    const half = S / 2;
    const scale = 0.24; // 1 world meter = 0.24 px (~500m radius view)

    ctx.fillStyle = '#0c131d';
    ctx.fillRect(0, 0, S, S);

    const px = vehicle.position.x;
    const pz = vehicle.position.z;
    const fwd = vehicle.physics.forwardVec;
    // Rotate map so vehicle's forward vector points straight UP on the minimap!
    const heading = Math.atan2(fwd.x, fwd.z);

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(heading);

    // Helper: world (wx, wz) -> local map (+X is world West? Let's verify:
    // Forward=(0,0,1) -> heading=0. Ahead (+Z) should map to screen UP (y < 0).
    // Right of car when facing +Z is -X! Because Three.js +X cross +Y = +Z => +Z cross +Y = (-1, 0, 0)!
    // Wait: in Three.js right-handed coords, facing +Z means screen-right is -X!
    // Let's check: when facing +Z (heading=0), left is +X, right is -X.
    // So mapX = -(wx - px) * scale, mapY = -(wz - pz) * scale!
    // Let's verify when heading = +PI/2 (facing +X):
    // ahead (+X): dx = +10, dz = 0 -> before rotate: (-10, 0); rotated by +PI/2 clockwise in canvas:
    // Canvas rotate(+a) maps (x, y) -> (x cos a - y sin a, x sin a + y cos a).
    // For (-10, 0) rotated by +PI/2: (0, -10) = SCREEN UP! Exact match!)
    const toMapX = (wx) => -(wx - px) * scale;
    const toMapY = (wz) => -(wz - pz) * scale;

    // River ribbon
    ctx.strokeStyle = '#153b54';
    ctx.lineWidth = 22;
    ctx.beginPath();
    for (let z = -1100; z <= 480; z += 80) {
      const rx = -430 + Math.sin(z * 0.0032) * 75;
      const mx = toMapX(rx);
      const my = toMapY(z);
      if (z === -1100) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    // Road segments
    ctx.lineCap = 'round';
    for (const seg of world.roads.segments) {
      ctx.strokeStyle = seg.surface === 'gravel' ? '#8a7256' : seg.tunnel ? '#466482' : seg.highway ? '#6b7d94' : '#4a586b';
      ctx.lineWidth = Math.max(2.2, seg.width * scale * 0.72);
      ctx.beginPath();
      const pts = seg.points;
      for (let i = 0; i < pts.length; i++) {
        const mx = toMapX(pts[i].x);
        const my = toMapY(pts[i].z);
        if (i === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      }
      ctx.stroke();
    }

    // Gas Stations (cyan squares)
    ctx.fillStyle = '#00d2ff';
    for (const gs of world.env.gasStations) {
      ctx.fillRect(toMapX(gs.position.x) - 3.5, toMapY(gs.position.z) - 3.5, 7, 7);
    }

    // Challenge Start Markers or Active Target Checkpoint!
    if (challenges.active && challenges.active.targetPos) {
      const tp = challenges.active.targetPos;
      // Glowing GPS route line from player to active checkpoint
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(toMapX(tp.x), toMapY(tp.z));
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#00f0ff';
      ctx.beginPath();
      ctx.arc(toMapX(tp.x), toMapY(tp.z), 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      for (const m of challenges.startMarkers) {
        ctx.fillStyle = '#ff9d1c';
        ctx.beginPath();
        ctx.arc(toMapX(m.pos.x), toMapY(m.pos.z), 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Active NPC Traffic vehicles
    ctx.fillStyle = '#dce6f2';
    for (const npc of traffic.pool) {
      if (!npc.active) continue;
      const np = npc.vehicle.position;
      const mx = toMapX(np.x);
      const my = toMapY(np.z);
      if (Math.abs(mx) < half && Math.abs(my) < half) {
        ctx.fillRect(mx - 2, my - 2, 4, 4);
      }
    }

    ctx.restore();

    // Player chevron arrow fixed at center pointing UP
    ctx.fillStyle = '#ff2e63';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(half, half - 8);
    ctx.lineTo(half + 6, half + 6);
    ctx.lineTo(half, half + 3);
    ctx.lineTo(half - 6, half + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // North 'N' compass indicator on outer ring
    const nAngle = heading - Math.PI * 0.5;
    const nx = half + Math.cos(nAngle) * (half - 13);
    const ny = half + Math.sin(nAngle) * (half - 13);
    ctx.fillStyle = '#00d2ff';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
  }
}
