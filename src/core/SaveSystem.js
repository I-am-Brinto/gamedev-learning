const STORAGE_KEY = 'horizon_drive_save_v1';

export const DEFAULT_SAVE = {
  settings: {
    graphics: 'High', // 'Low' | 'Medium' | 'High' | 'Ultra'
    resolutionScale: 1.0, // 0.5 .. 1.25
    masterVolume: 0.8,
    musicVolume: 0.35,
    mouseSensitivity: 1.0,
    speedUnit: 'KMH', // 'KMH' | 'MPH'
    transmission: 'auto', // 'auto' | 'manual'
    cameraIndex: 0,
    timeScale: 1.0, // 1.0 = 24 min full 24h cycle; 0 = manual frozen
    manualTimeOfDay: null, // null = auto cycle, or 0..24
    assists: {
      abs: true,
      tcs: true,
      esc: false,
      steering: true,
    },
    showPerf: false,
  },
  progression: {
    credits: 30000,
    xp: 0,
    selectedVehicle: 'vespera',
    unlockedVehicles: ['vespera', 'atlas'],
    customizations: {
      vespera: { paint: '#b3121c', wheel: 'fivespoke', rim: '#c7ccd1' },
      atlas: { paint: '#0e3b26', wheel: 'split', rim: '#2b2e33' },
    },
    records: {}, // challengeId -> { best: number, medal: string }
    stats: {
      totalDistanceMeters: 0,
      topSpeedKmh: 0,
      totalDriftScore: 0,
      LongestJumpMeters: 0,
      collisions: 0,
      challengesCompleted: 0,
      driveTimeSeconds: 0,
    },
  },
};

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  for (const key of Object.keys(source)) {
    const sv = source[key];
    const tv = target[key];
    if (sv && typeof sv === 'object' && !Array.isArray(sv) && tv && typeof tv === 'object' && !Array.isArray(tv)) {
      deepMerge(tv, sv);
    } else if (sv !== undefined) {
      target[key] = Array.isArray(sv) ? [...sv] : sv;
    }
  }
  return target;
}

export class SaveSystem {
  constructor() {
    this.data = structuredClone(DEFAULT_SAVE);
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        deepMerge(this.data, parsed);
      }
    } catch (err) {
      console.warn('SaveSystem: using default save state', err);
    }
    return this.data;
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (err) {
      console.warn('SaveSystem: failed to persist save', err);
    }
  }

  get settings() {
    return this.data.settings;
  }

  get progression() {
    return this.data.progression;
  }

  getVehicleCustom(vehicleId, def) {
    if (!this.progression.customizations[vehicleId]) {
      this.progression.customizations[vehicleId] = {
        paint: def.defaultPaint,
        wheel: def.defaultWheel,
        rim: def.defaultRim,
      };
    }
    return this.progression.customizations[vehicleId];
  }

  isUnlocked(vehicleId) {
    return this.progression.unlockedVehicles.includes(vehicleId);
  }

  unlockVehicle(vehicleId, cost) {
    if (this.isUnlocked(vehicleId)) return true;
    if (this.progression.credits < cost) return false;
    this.progression.credits -= cost;
    this.progression.unlockedVehicles.push(vehicleId);
    this.save();
    return true;
  }

  addCredits(amount) {
    this.progression.credits = Math.max(0, Math.round(this.progression.credits + amount));
    this.save();
  }
}
