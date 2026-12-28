import {
  estimatePerformance,
  PAINT_COLORS,
  PLAYER_VEHICLES,
  WHEEL_DESIGNS,
} from '../vehicles/VehicleDefs.js';
import { clamp } from '../utils/math.js';

const RIM_COLORS = [
  { name: 'Alloy Silver', hex: '#c7ccd1' },
  { name: 'Satin Black', hex: '#181a1e' },
  { name: 'Gunmetal', hex: '#494f56' },
  { name: 'Motorsport Gold', hex: '#c79c42' },
  { name: 'Bronze', hex: '#8c6645' },
  { name: 'Ice White', hex: '#e9ecef' },
];

/**
 * Interactive 3D Showroom Garage:
 * - Select & preview all 6 vehicle classes in real-time 3D (Sports, SUV, Off-Road, Supercar, Hypercar)
 * - Unlock new vehicles with earned Credits
 * - Customize Paint Color, 3D Wheel Rim Design, and Rim Finish Color
 * - Repair vehicle mesh deformation & mechanical wear
 * - Compare Acceleration, Top Speed, Braking, and Handling side-by-side against equipped car
 */
export class GarageUI {
  constructor(container, saveSystem, callbacks) {
    this.container = container;
    this.save = saveSystem;
    this.cb = callbacks; // { onPreviewVehicle, onSelectVehicle, onCustomize, onRepair, onClose }
    this.open = false;
    this.previewId = saveSystem.progression.selectedVehicle;

    this._buildDOM();
  }

  _buildDOM() {
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay garage-overlay hidden';
    this.overlay.innerHTML = `
      <div class="garage-panel glass-card">
        <div class="modal-header">
          <div>
            <div class="brand-badge" style="margin:0">HORIZON GARAGE</div>
            <div class="modal-title" id="gar-car-title">Vespera GT</div>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            <span class="credits-badge" id="gar-credits">30,000 CR</span>
            <button class="close-btn" id="gar-close">Drive</button>
          </div>
        </div>

        <div id="gar-car-desc" style="font-size:12px;color:#93a3b8;line-height:1.45"></div>

        <div>
          <div class="section-label">Vehicles</div>
          <div class="car-selector-grid" id="gar-car-grid"></div>
        </div>

        <!-- Specs & Side-by-Side Comparison -->
        <div>
          <div class="section-label">Specifications & Comparison (vs Equipped)</div>
          <div class="spec-bars" id="gar-specs"></div>
        </div>

        <!-- Paint Customization -->
        <div>
          <div class="section-label">Body Paint</div>
          <div class="swatch-row" id="gar-paints"></div>
        </div>

        <!-- Wheel Design Customization -->
        <div>
          <div class="section-label">3D Wheel Design</div>
          <div class="wheel-grid" id="gar-wheels"></div>
        </div>

        <!-- Rim Color Customization -->
        <div>
          <div class="section-label">Rim Finish</div>
          <div class="swatch-row" id="gar-rims"></div>
        </div>

        <!-- Actions: Drive / Unlock + Repair -->
        <div style="display:flex;gap:8px;margin-top:4px">
          <button class="primary-action-btn" id="gar-btn-select">Drive Vehicle</button>
          <button class="primary-action-btn warm" id="gar-btn-repair">Repair (Pristine)</button>
        </div>
        <div style="font-size:11px;color:#93a3b8;text-align:center">
          Tip: Drag with your mouse on the right to orbit around your vehicle in 3D.
        </div>
      </div>
    `;
    this.container.appendChild(this.overlay);

    document.getElementById('gar-close').addEventListener('click', () => this.hide());
    document.getElementById('gar-btn-select').addEventListener('click', () => this._handlePrimaryAction());
    document.getElementById('gar-btn-repair').addEventListener('click', () => {
      this.cb.onRepair?.();
      this.refresh();
    });
  }

  show(currentVehicle) {
    this.open = true;
    this.currentVehicle = currentVehicle;
    this.previewId = this.save.progression.selectedVehicle;
    this.overlay.classList.remove('hidden');
    this.refresh();
  }

  hide() {
    if (!this.open) return;
    this.open = false;
    this.overlay.classList.add('hidden');
    // Ensure equipped car is restored if player was previewing an unowned vehicle
    if (this.previewId !== this.save.progression.selectedVehicle) {
      this.cb.onSelectVehicle?.(this.save.progression.selectedVehicle);
    }
    this.cb.onClose?.();
  }

  refresh() {
    const def = PLAYER_VEHICLES.find((v) => v.id === this.previewId) || PLAYER_VEHICLES[0];
    const equippedDef = PLAYER_VEHICLES.find((v) => v.id === this.save.progression.selectedVehicle) || def;
    const custom = this.save.getVehicleCustom(def.id, def);
    const unlocked = this.save.isUnlocked(def.id);

    document.getElementById('gar-car-title').textContent = `${def.name} • ${def.category}`;
    document.getElementById('gar-car-desc').textContent =
      `${def.description} (${def.engine.layout} • ${def.drive} • ${def.mass} kg)`;
    document.getElementById('gar-credits').textContent = `${this.save.progression.credits.toLocaleString()} CR`;

    // Vehicle tiles
    const grid = document.getElementById('gar-car-grid');
    grid.innerHTML = '';
    for (const v of PLAYER_VEHICLES) {
      const isOwned = this.save.isUnlocked(v.id);
      const btn = document.createElement('button');
      btn.className = `car-tile ${v.id === this.previewId ? 'selected' : ''}`;
      btn.innerHTML = `
        <div class="car-tile-cat">${v.category} • ${v.drive}</div>
        <div class="car-tile-name">${v.name}</div>
        <div class="car-tile-price ${isOwned ? 'owned' : ''}">
          ${v.id === this.save.progression.selectedVehicle ? 'EQUIPPED' : isOwned ? 'OWNED' : `${v.price.toLocaleString()} CR`}
        </div>
      `;
      btn.addEventListener('click', () => {
        this.previewId = v.id;
        this.cb.onPreviewVehicle?.(v.id);
        this.refresh();
      });
      grid.appendChild(btn);
    }

    // Comparison spec bars (preview vs currently equipped vehicle)
    const pEst = estimatePerformance(def);
    const bEst = estimatePerformance(equippedDef);
    const specs = [
      {
        label: 'Top Speed',
        txt: `${Math.round(pEst.topSpeedKmh)} km/h (${Math.round(pEst.peakPowerHP)} hp)`,
        p: clamp(pEst.topSpeedKmh / 410, 0.1, 1),
        b: clamp(bEst.topSpeedKmh / 410, 0.1, 1),
      },
      {
        label: 'Acceleration (0–100)',
        txt: `${pEst.zeroTo100.toFixed(1)} s`,
        p: clamp((11 - pEst.zeroTo100) / 8.8, 0.12, 1),
        b: clamp((11 - bEst.zeroTo100) / 8.8, 0.12, 1),
      },
      {
        label: 'Braking',
        txt: `${(pEst.braking * 8.5).toFixed(1)} / 10`,
        p: clamp(pEst.braking / 1.32, 0.15, 1),
        b: clamp(bEst.braking / 1.32, 0.15, 1),
      },
      {
        label: 'Handling & Downforce',
        txt: `${(pEst.handling * 7.8).toFixed(1)} / 10`,
        p: clamp(pEst.handling / 1.35, 0.15, 1),
        b: clamp(bEst.handling / 1.35, 0.15, 1),
      },
    ];

    const specEl = document.getElementById('gar-specs');
    specEl.innerHTML = specs
      .map(
        (s) => `
      <div class="spec-bar-item">
        <div class="spec-bar-head"><span>${s.label}</span><span style="color:#9adfff">${s.txt}</span></div>
        <div class="spec-track">
          <div class="spec-fill-base" style="width:${(s.b * 100).toFixed(1)}%"></div>
          <div class="spec-fill-preview" style="width:${(s.p * 100).toFixed(1)}%;opacity:0.85"></div>
        </div>
      </div>
    `
      )
      .join('');

    // Paint swatches
    const paintRow = document.getElementById('gar-paints');
    paintRow.innerHTML = '';
    for (const p of PAINT_COLORS) {
      const sw = document.createElement('button');
      sw.className = `color-swatch ${custom.paint.toLowerCase() === p.hex.toLowerCase() ? 'active' : ''}`;
      sw.style.background = p.hex;
      sw.title = p.name;
      sw.addEventListener('click', () => {
        custom.paint = p.hex;
        this.save.save();
        this.cb.onCustomize?.(def.id, custom);
        this.refresh();
      });
      paintRow.appendChild(sw);
    }

    // Wheel designs
    const wheelGrid = document.getElementById('gar-wheels');
    wheelGrid.innerHTML = '';
    for (const w of WHEEL_DESIGNS) {
      const wb = document.createElement('button');
      wb.className = `wheel-btn ${custom.wheel === w.id ? 'active' : ''}`;
      wb.textContent = w.name;
      wb.addEventListener('click', () => {
        custom.wheel = w.id;
        this.save.save();
        this.cb.onCustomize?.(def.id, custom);
        this.refresh();
      });
      wheelGrid.appendChild(wb);
    }

    // Rim finishes
    const rimRow = document.getElementById('gar-rims');
    rimRow.innerHTML = '';
    for (const r of RIM_COLORS) {
      const sw = document.createElement('button');
      sw.className = `color-swatch ${custom.rim.toLowerCase() === r.hex.toLowerCase() ? 'active' : ''}`;
      sw.style.background = r.hex;
      sw.title = r.name;
      sw.addEventListener('click', () => {
        custom.rim = r.hex;
        this.save.save();
        this.cb.onCustomize?.(def.id, custom);
        this.refresh();
      });
      rimRow.appendChild(sw);
    }

    // Primary button (Drive vs Unlock)
    const selectBtn = document.getElementById('gar-btn-select');
    if (unlocked) {
      selectBtn.disabled = false;
      selectBtn.textContent =
        def.id === this.save.progression.selectedVehicle ? 'Continue Driving' : `Drive ${def.name}`;
    } else {
      const canAfford = this.save.progression.credits >= def.price;
      selectBtn.disabled = !canAfford;
      selectBtn.textContent = canAfford
        ? `Unlock (${def.price.toLocaleString()} CR)`
        : `Need ${def.price.toLocaleString()} CR`;
    }

    // Repair button
    const repBtn = document.getElementById('gar-btn-repair');
    const activeVeh = this.cb.getActiveVehicle?.();
    if (activeVeh && activeVeh.damage.isDamaged) {
      const cost = activeVeh.damage.repairCost;
      const healthPct = Math.round(activeVeh.damage.overallHealth * 100);
      repBtn.disabled = false;
      repBtn.textContent = `Repair (${healthPct}% • ${cost} CR)`;
    } else {
      repBtn.disabled = true;
      repBtn.textContent = '100% Pristine';
    }
  }

  _handlePrimaryAction() {
    const def = PLAYER_VEHICLES.find((v) => v.id === this.previewId);
    if (!def) return;
    if (!this.save.isUnlocked(def.id)) {
      if (this.save.unlockVehicle(def.id, def.price)) {
        this.save.progression.selectedVehicle = def.id;
        this.save.save();
        this.cb.onSelectVehicle?.(def.id);
        this.refresh();
      }
      return;
    }
    this.save.progression.selectedVehicle = def.id;
    this.save.save();
    this.cb.onSelectVehicle?.(def.id);
    this.hide();
  }
}
