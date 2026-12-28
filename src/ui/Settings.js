import { CAMERA_MODES } from '../camera/CameraManager.js';
import { WEATHER_TYPES } from '../environment/WeatherSystem.js';
import { CHALLENGE_DEFS } from '../gameplay/Challenges.js';
import { formatTime } from '../utils/math.js';

/**
 * Settings & Gameplay Events Menus:
 * 1. Settings Modal: Graphics Quality (Low/Med/High/Ultra), Resolution Scaling, Master/Music Volume,
 *    Mouse Sensitivity, Camera Perspective, Speed Unit (KM/H vs MPH), Transmission (Auto/Manual),
 *    Driving Assists (ABS, TCS, ESC, Counter-Steer), Manual/Auto Time of Day, Dynamic Weather,
 *    Performance Overlay toggle, and full Keyboard/Gamepad Controls Reference.
 * 2. Events & Driving Statistics Modal: Launch any of the 5 Challenge modes immediately, view
 *    Personal Best medals/records, and inspect lifetime Driving Statistics.
 */
export class SettingsAndEventsUI {
  constructor(container, saveSystem, callbacks) {
    this.container = container;
    this.save = saveSystem;
    this.cb = callbacks;
    this.settingsOpen = false;
    this.eventsOpen = false;

    this._buildSettingsModal();
    this._buildEventsModal();
  }

  _buildSettingsModal() {
    this.settingsEl = document.createElement('div');
    this.settingsEl.className = 'modal-overlay hidden';
    this.settingsEl.innerHTML = `
      <div class="modal-card glass-card">
        <div class="modal-header">
          <div>
            <div class="brand-badge" style="margin:0">SYSTEM CONFIGURATION</div>
            <div class="modal-title">Game Settings & Controls</div>
          </div>
          <button class="close-btn" id="set-close">Resume <kbd>Esc</kbd></button>
        </div>

        <div class="settings-grid">
          <div class="setting-item">
            <label><span>Graphics Preset</span></label>
            <select id="set-graphics">
              <option value="Low">Low</option>
              <option value="Medium">Medium</option>
              <option value="High">High</option>
              <option value="Ultra">Ultra</option>
            </select>
          </div>

          <div class="setting-item">
            <label><span>Resolution Scale</span><span id="val-res">100%</span></label>
            <input type="range" id="set-res" min="0.5" max="1.25" step="0.05" />
          </div>

          <div class="setting-item">
            <label><span>Sound Volume</span><span id="val-vol">80%</span></label>
            <input type="range" id="set-vol" min="0" max="1" step="0.05" />
          </div>

          <div class="setting-item">
            <label><span>Music Volume</span><span id="val-mus">35%</span></label>
            <input type="range" id="set-mus" min="0" max="1" step="0.05" />
          </div>

          <div class="setting-item">
            <label><span>Mouse Sensitivity</span><span id="val-sens">1.0x</span></label>
            <input type="range" id="set-sens" min="0.3" max="2.5" step="0.1" />
          </div>

          <div class="setting-item">
            <label><span>Camera Perspective</span></label>
            <select id="set-cam">
              ${CAMERA_MODES.map((m, i) => `<option value="${i}">${m.name}</option>`).join('')}
            </select>
          </div>

          <div class="setting-item">
            <label><span>Transmission Mode</span></label>
            <select id="set-trans">
              <option value="auto">Automatic</option>
              <option value="manual">Manual (Shift / Ctrl)</option>
            </select>
          </div>

          <div class="setting-item">
            <label><span>Speedometer Unit</span></label>
            <select id="set-unit">
              <option value="KMH">Kilometers (KM/H)</option>
              <option value="MPH">Miles (MPH)</option>
            </select>
          </div>

          <div class="setting-item">
            <label><span>Time of Day</span><span id="val-time">Auto 24h</span></label>
            <input type="range" id="set-time" min="-1" max="23.5" step="0.5" />
            <span style="font-size:10px;color:#93a3b8">Slide left (-1) for Automatic 24-Hour Cycle</span>
          </div>

          <div class="setting-item">
            <label><span>Dynamic Weather</span></label>
            <select id="set-weather">
              <option value="auto">Automatic Dynamic Weather</option>
              ${WEATHER_TYPES.map((w) => `<option value="${w.id}">${w.label}</option>`).join('')}
            </select>
          </div>
        </div>

        <div>
          <div class="section-label">Driving Assists & Telemetry</div>
          <div class="settings-grid">
            <div class="setting-item toggle-row"><label>ABS (Anti-Lock Brakes)</label><input type="checkbox" id="set-abs" /></div>
            <div class="setting-item toggle-row"><label>TCS (Traction Control)</label><input type="checkbox" id="set-tcs" /></div>
            <div class="setting-item toggle-row"><label>ESC (Stability Control)</label><input type="checkbox" id="set-esc" /></div>
            <div class="setting-item toggle-row"><label>Counter-Steer Assist</label><input type="checkbox" id="set-str" /></div>
            <div class="setting-item toggle-row"><label>Performance Monitor (F3)</label><input type="checkbox" id="set-perf" /></div>
          </div>
        </div>

        <div>
          <div class="section-label">Controls Reference (Keyboard & Gamepad)</div>
          <div class="controls-legend">
            <div><strong>W / Up / RT:</strong> Accelerate</div>
            <div><strong>S / Down / LT:</strong> Brake / Reverse</div>
            <div><strong>A, D / Left, Right / Stick:</strong> Steer</div>
            <div><strong>Space / A Button:</strong> Handbrake</div>
            <div><strong>Shift / RB:</strong> Gear Up (Manual)</div>
            <div><strong>Ctrl / LB:</strong> Gear Down (Manual)</div>
            <div><strong>M:</strong> Toggle Auto / Manual</div>
            <div><strong>C / Y Button:</strong> Cycle 6 Cameras</div>
            <div><strong>L / X Button:</strong> Toggle Headlights</div>
            <div><strong>[ , ] / H:</strong> Turn Signals & Hazards</div>
            <div><strong>R / B Button:</strong> Reset Vehicle to Road</div>
            <div><strong>G:</strong> Open 3D Garage</div>
            <div><strong>Tab / E:</strong> Events & Gas Stations</div>
          </div>
        </div>
      </div>
    `;
    this.container.appendChild(this.settingsEl);

    document.getElementById('set-close').addEventListener('click', () => this.hideSettings());
    const bind = (id, ev, fn) => document.getElementById(id).addEventListener(ev, fn);

    bind('set-graphics', 'change', (e) => this._apply({ graphics: e.target.value }));
    bind('set-res', 'input', (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('val-res').textContent = `${Math.round(v * 100)}%`;
      this._apply({ resolutionScale: v });
    });
    bind('set-vol', 'input', (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('val-vol').textContent = `${Math.round(v * 100)}%`;
      this._apply({ masterVolume: v });
    });
    bind('set-mus', 'input', (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('val-mus').textContent = `${Math.round(v * 100)}%`;
      this._apply({ musicVolume: v });
    });
    bind('set-sens', 'input', (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('val-sens').textContent = `${v.toFixed(1)}x`;
      this._apply({ mouseSensitivity: v });
    });
    bind('set-cam', 'change', (e) => this._apply({ cameraIndex: parseInt(e.target.value, 10) }));
    bind('set-trans', 'change', (e) => this._apply({ transmission: e.target.value }));
    bind('set-unit', 'change', (e) => this._apply({ speedUnit: e.target.value }));
    bind('set-time', 'input', (e) => {
      const v = parseFloat(e.target.value);
      const manual = v < 0 ? null : v;
      document.getElementById('val-time').textContent =
        manual === null ? 'Auto 24h' : `${Math.floor(v).toString().padStart(2, '0')}:${v % 1 ? '30' : '00'}`;
      this._apply({ manualTimeOfDay: manual });
    });
    bind('set-weather', 'change', (e) => {
      this.cb.onSetWeather?.(e.target.value);
    });
    bind('set-abs', 'change', (e) => this._applyAssist('abs', e.target.checked));
    bind('set-tcs', 'change', (e) => this._applyAssist('tcs', e.target.checked));
    bind('set-esc', 'change', (e) => this._applyAssist('esc', e.target.checked));
    bind('set-str', 'change', (e) => this._applyAssist('steering', e.target.checked));
    bind('set-perf', 'change', (e) => this._apply({ showPerf: e.target.checked }));
  }

  _buildEventsModal() {
    this.eventsEl = document.createElement('div');
    this.eventsEl.className = 'modal-overlay hidden';
    this.eventsEl.innerHTML = `
      <div class="modal-card glass-card">
        <div class="modal-header">
          <div>
            <div class="brand-badge" style="margin:0">HORIZON FESTIVAL EVENTS</div>
            <div class="modal-title">Challenges, Records & Driving Stats</div>
          </div>
          <button class="close-btn" id="ev-close">Close</button>
        </div>

        <div class="settings-grid" id="ev-stats-grid"></div>

        <div>
          <div class="section-label">Select Challenge Event (or roam freely in Free Roam)</div>
          <div class="challenge-list" id="ev-list"></div>
        </div>
      </div>
    `;
    this.container.appendChild(this.eventsEl);
    document.getElementById('ev-close').addEventListener('click', () => this.hideEvents());
  }

  _apply(patch) {
    Object.assign(this.save.settings, patch);
    this.save.save();
    this.cb.onSettingsChanged?.(this.save.settings);
  }

  _applyAssist(key, val) {
    this.save.settings.assists[key] = val;
    this.save.save();
    this.cb.onSettingsChanged?.(this.save.settings);
  }

  showSettings(currentCamIdx, currentWeatherAuto, currentWeatherId) {
    this.hideEvents();
    this.settingsOpen = true;
    const s = this.save.settings;

    document.getElementById('set-graphics').value = s.graphics;
    document.getElementById('set-res').value = s.resolutionScale;
    document.getElementById('val-res').textContent = `${Math.round(s.resolutionScale * 100)}%`;
    document.getElementById('set-vol').value = s.masterVolume;
    document.getElementById('val-vol').textContent = `${Math.round(s.masterVolume * 100)}%`;
    document.getElementById('set-mus').value = s.musicVolume;
    document.getElementById('val-mus').textContent = `${Math.round(s.musicVolume * 100)}%`;
    document.getElementById('set-sens').value = s.mouseSensitivity;
    document.getElementById('val-sens').textContent = `${s.mouseSensitivity.toFixed(1)}x`;
    document.getElementById('set-cam').value = String(currentCamIdx);
    document.getElementById('set-trans').value = s.transmission;
    document.getElementById('set-unit').value = s.speedUnit;

    const mt = s.manualTimeOfDay;
    document.getElementById('set-time').value = mt === null ? -1 : mt;
    document.getElementById('val-time').textContent =
      mt === null ? 'Auto 24h' : `${Math.floor(mt).toString().padStart(2, '0')}:${mt % 1 ? '30' : '00'}`;

    document.getElementById('set-weather').value = currentWeatherAuto ? 'auto' : currentWeatherId;

    document.getElementById('set-abs').checked = !!s.assists.abs;
    document.getElementById('set-tcs').checked = !!s.assists.tcs;
    document.getElementById('set-esc').checked = !!s.assists.esc;
    document.getElementById('set-str').checked = !!s.assists.steering;
    document.getElementById('set-perf').checked = !!s.showPerf;

    this.settingsEl.classList.remove('hidden');
  }

  hideSettings() {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.settingsEl.classList.add('hidden');
    this.cb.onResume?.();
  }

  showEvents() {
    this.hideSettings();
    this.eventsOpen = true;
    const stats = this.save.progression.stats;
    const records = this.save.progression.records;

    document.getElementById('ev-stats-grid').innerHTML = `
      <div class="setting-item"><label><span>Distance Driven</span><span style="color:#00d2ff">${(stats.totalDistanceMeters / 1000).toFixed(2)} km</span></label></div>
      <div class="setting-item"><label><span>Top Speed Recorded</span><span style="color:#00d2ff">${Math.round(stats.topSpeedKmh)} km/h</span></label></div>
      <div class="setting-item"><label><span>Lifetime Drift Score</span><span style="color:#ff9d1c">${Math.round(stats.totalDriftScore).toLocaleString()} pts</span></label></div>
      <div class="setting-item"><label><span>Events Completed</span><span style="color:#2ee59d">${stats.challengesCompleted}</span></label></div>
    `;

    const listEl = document.getElementById('ev-list');
    listEl.innerHTML = '';
    for (const ch of CHALLENGE_DEFS) {
      const rec = records[ch.id];
      const recStr = rec
        ? `Best: ${
            ch.type === 'checkpoint' || ch.type === 'timetrial'
              ? formatTime(rec.best)
              : ch.type === 'speed'
                ? `${rec.best.toFixed(1)} km/h`
                : ch.type === 'drift'
                  ? `${Math.round(rec.best).toLocaleString()} pts`
                  : `${(rec.best / 1000).toFixed(2)} km`
          } (${rec.medal})`
        : 'No Record Yet';

      const row = document.createElement('div');
      row.className = 'challenge-row';
      row.innerHTML = `
        <div style="flex:1">
          <div style="font-size:10px;font-weight:800;color:#00d2ff;text-transform:uppercase">${ch.typeLabel} • Gold Reward ${ch.rewardGold.toLocaleString()} CR</div>
          <div style="font-size:15px;font-weight:800;margin:2px 0">${ch.name}</div>
          <div style="font-size:12px;color:#93a3b8">${ch.description}</div>
          <div style="font-size:11px;color:#ffb347;font-weight:700;margin-top:4px">${recStr}</div>
        </div>
        <button class="hud-btn" style="background:rgba(0,210,255,0.2);border-color:#00d2ff">Start Event</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        this.hideEvents();
        this.cb.onStartChallenge?.(ch.id);
      });
      listEl.appendChild(row);
    }

    this.eventsEl.classList.remove('hidden');
  }

  hideEvents() {
    if (!this.eventsOpen) return;
    this.eventsOpen = false;
    this.eventsEl.classList.add('hidden');
    this.cb.onResume?.();
  }

  get anyOpen() {
    return this.settingsOpen || this.eventsOpen;
  }
}
