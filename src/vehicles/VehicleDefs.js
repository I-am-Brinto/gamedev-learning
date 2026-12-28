// Vehicle definitions: physical parameters + procedural body style.
// All vehicles, names and designs are original (no real-world brands).

/** Surface base properties. mu = friction multiplier, rolling = rolling resistance coeff. */
export const SURFACES = {
  asphalt: { mu: 1.0, rolling: 0.013, wet: 0.7, rough: 0.0, label: 'Asphalt' },
  concrete: { mu: 0.97, rolling: 0.013, wet: 0.72, rough: 0.0, label: 'Concrete' },
  gravel: { mu: 0.7, rolling: 0.032, wet: 0.88, rough: 0.35, label: 'Gravel' },
  dirt: { mu: 0.66, rolling: 0.04, wet: 0.7, rough: 0.5, label: 'Dirt' },
  grass: { mu: 0.6, rolling: 0.055, wet: 0.75, rough: 0.45, label: 'Grass' },
  sand: { mu: 0.55, rolling: 0.11, wet: 1.0, rough: 0.3, label: 'Sand' },
  rock: { mu: 0.85, rolling: 0.02, wet: 0.75, rough: 0.7, label: 'Rock' },
  snow: { mu: 0.38, rolling: 0.04, wet: 1.0, rough: 0.2, label: 'Snow' },
};

/** Per tire compound grip multiplier on each surface. */
export const TIRE_TYPES = {
  street: { asphalt: 1.0, concrete: 0.97, gravel: 0.95, dirt: 0.92, grass: 0.9, sand: 0.85, rock: 0.95, snow: 0.9, B: 15, C: 1.38, latPeak: 0.13 },
  sport: { asphalt: 1.1, concrete: 1.05, gravel: 0.9, dirt: 0.85, grass: 0.82, sand: 0.75, rock: 0.9, snow: 0.75, B: 18, C: 1.4, latPeak: 0.11 },
  semislick: { asphalt: 1.22, concrete: 1.15, gravel: 0.82, dirt: 0.78, grass: 0.72, sand: 0.65, rock: 0.85, snow: 0.6, B: 20, C: 1.45, latPeak: 0.1 },
  allterrain: { asphalt: 0.98, concrete: 0.95, gravel: 1.12, dirt: 1.15, grass: 1.12, sand: 1.15, rock: 1.05, snow: 1.2, B: 13, C: 1.35, latPeak: 0.15 },
  offroad: { asphalt: 0.9, concrete: 0.88, gravel: 1.22, dirt: 1.28, grass: 1.25, sand: 1.35, rock: 1.12, snow: 1.35, B: 11, C: 1.32, latPeak: 0.17 },
  truck: { asphalt: 0.9, concrete: 0.88, gravel: 0.95, dirt: 0.9, grass: 0.85, sand: 0.8, rock: 0.9, snow: 0.85, B: 11, C: 1.3, latPeak: 0.16 },
};

export const PAINT_COLORS = [
  { name: 'Racing Red', hex: '#b3121c' },
  { name: 'Ice White', hex: '#e9ecef' },
  { name: 'Obsidian', hex: '#0b0d10' },
  { name: 'Graphite', hex: '#3a3f46' },
  { name: 'Liquid Silver', hex: '#a9b0b8' },
  { name: 'Ocean Blue', hex: '#0f3d8c' },
  { name: 'Electric Cyan', hex: '#00a3c7' },
  { name: 'Lime Rush', hex: '#7cc520' },
  { name: 'British Green', hex: '#0e3b26' },
  { name: 'Solar Yellow', hex: '#f2c40c' },
  { name: 'Sunset Orange', hex: '#f0590e' },
  { name: 'Royal Purple', hex: '#4b1d84' },
  { name: 'Rose Gold', hex: '#c58f7d' },
  { name: 'Desert Sand', hex: '#b9a07a' },
];

export const WHEEL_DESIGNS = [
  { id: 'fivespoke', name: 'Classic 5-Spoke' },
  { id: 'multispoke', name: 'Multi-Spoke 10' },
  { id: 'mesh', name: 'Cross Mesh' },
  { id: 'turbine', name: 'Turbine' },
  { id: 'offroad', name: 'Beadlock Off-Road' },
  { id: 'split', name: 'Split 7-Spoke' },
];

const torque = (pts) => pts; // documentation helper

export const PLAYER_VEHICLES = [
  {
    id: 'vespera',
    name: 'Vespera GT',
    category: 'Sports',
    price: 0,
    description: 'Front-engined V8 grand tourer. Balanced, playful rear-drive handling.',
    mass: 1480,
    weightFront: 0.52,
    cgHeight: 0.47,
    inertiaScale: 0.92,
    wheelbase: 2.62,
    trackF: 1.6,
    trackR: 1.62,
    axleShift: 0.02,
    engine: {
      layout: 'V8', cylinders: 8, idle: 850, redline: 7400, limiter: 7600, inertia: 0.24, friction: 38,
      torque: torque([[800, 300], [1500, 360], [2500, 420], [3500, 455], [4500, 470], [5500, 462], [6500, 432], [7200, 400], [7700, 350]]),
      sound: 'v8', turbo: 0,
    },
    gearbox: { ratios: [3.62, 2.19, 1.54, 1.21, 1.0, 0.82], reverse: 3.3, final: 3.45, shiftTime: 0.16, efficiency: 0.88, launchRPM: 3600 },
    drive: 'RWD', awdFront: 0, diff: { type: 'lsd', lock: 0.35 },
    brakes: { front: 3100, rear: 1900, handbrake: 3600 },
    steering: { maxAngle: 0.6, ackermann: 0.65, rate: 3.0 },
    suspension: { freqF: 1.85, freqR: 1.95, dampBump: 0.32, dampRebound: 0.5, travel: 0.17, arbF: 0.55, arbR: 0.35, rcHeight: 0.12 },
    tires: { radius: 0.34, width: 0.275, type: 'sport', inertia: 1.4, loadSens: 0.1 },
    aero: { cdA: 0.66, clF: 0.06, clR: 0.12 },
    fuelCapacity: 68, topSpeedLimit: 0,
    defaultPaint: '#b3121c', defaultWheel: 'fivespoke', defaultRim: '#c7ccd1',
    body: {
      length: 4.62, width: 1.94, height: 1.29, clearance: 0.13,
      noseH: 0.56, hoodH: 0.86, deckH: 0.95, tailH: 0.86, beltH: 0.88, roofH: 1.29,
      tRear: 0.22, tRoofR: 0.36, tRoofF: 0.55, tCowl: 0.68,
      tumble: 0.7, nose: 0.06, tail: 0.05, flare: 0.035, wheelArch: 0.4,
      spoiler: 'lip', hoodScoop: false, sideIntake: false, diffuser: true, exhaust: 'quad', lights: 'sleek',
    },
  },
  {
    id: 'atlas',
    name: 'Atlas Sport',
    category: 'SUV',
    price: 0,
    description: 'Twin-turbo performance SUV with all-wheel drive and adaptive air suspension.',
    mass: 2150,
    weightFront: 0.54,
    cgHeight: 0.66,
    inertiaScale: 0.95,
    wheelbase: 2.98,
    trackF: 1.68,
    trackR: 1.7,
    axleShift: 0.0,
    engine: {
      layout: 'V8T', cylinders: 8, idle: 700, redline: 6600, limiter: 6800, inertia: 0.3, friction: 45,
      torque: torque([[700, 380], [1500, 600], [2000, 770], [4500, 770], [5500, 700], [6200, 610], [6800, 520]]),
      sound: 'v8t', turbo: 1,
    },
    gearbox: { ratios: [4.71, 3.14, 2.11, 1.67, 1.29, 1.0, 0.84, 0.67], reverse: 3.3, final: 3.2, shiftTime: 0.22, efficiency: 0.86, launchRPM: 2800 },
    drive: 'AWD', awdFront: 0.4, diff: { type: 'lsd', lock: 0.25 },
    brakes: { front: 4200, rear: 2600, handbrake: 4000 },
    steering: { maxAngle: 0.6, ackermann: 0.7, rate: 2.6 },
    suspension: { freqF: 1.45, freqR: 1.5, dampBump: 0.33, dampRebound: 0.52, travel: 0.22, arbF: 0.8, arbR: 0.55, rcHeight: 0.22 },
    tires: { radius: 0.38, width: 0.285, type: 'street', inertia: 2.0, loadSens: 0.12 },
    aero: { cdA: 1.02, clF: 0.0, clR: 0.02 },
    fuelCapacity: 85, topSpeedLimit: 69.4,
    defaultPaint: '#0e3b26', defaultWheel: 'split', defaultRim: '#2b2e33',
    body: {
      length: 4.92, width: 2.0, height: 1.7, clearance: 0.22,
      noseH: 0.82, hoodH: 1.08, deckH: 1.18, tailH: 1.1, beltH: 1.08, roofH: 1.7,
      tRear: 0.06, tRoofR: 0.12, tRoofF: 0.6, tCowl: 0.72,
      tumble: 0.82, nose: 0.05, tail: 0.035, flare: 0.04, wheelArch: 0.46,
      spoiler: 'roof', hoodScoop: false, sideIntake: false, diffuser: false, exhaust: 'dual', lights: 'sleek', roofRails: true,
    },
  },
  {
    id: 'kestrel',
    name: 'Kestrel RS',
    category: 'Sports',
    price: 18000,
    description: 'Turbocharged all-wheel-drive hot hatch. Grippy, agile and forgiving.',
    mass: 1450,
    weightFront: 0.58,
    cgHeight: 0.5,
    inertiaScale: 0.9,
    wheelbase: 2.6,
    trackF: 1.56,
    trackR: 1.55,
    axleShift: 0.05,
    engine: {
      layout: 'I4T', cylinders: 4, idle: 900, redline: 6900, limiter: 7100, inertia: 0.16, friction: 28,
      torque: torque([[900, 220], [1800, 380], [2500, 440], [5000, 440], [5800, 410], [6500, 360], [7100, 300]]),
      sound: 'i4t', turbo: 1,
    },
    gearbox: { ratios: [3.36, 2.09, 1.47, 1.10, 0.87, 0.71], reverse: 3.2, final: 4.1, shiftTime: 0.14, efficiency: 0.87, launchRPM: 4000 },
    drive: 'AWD', awdFront: 0.45, diff: { type: 'lsd', lock: 0.3 },
    brakes: { front: 3000, rear: 1600, handbrake: 3400 },
    steering: { maxAngle: 0.62, ackermann: 0.7, rate: 3.2 },
    suspension: { freqF: 2.0, freqR: 2.1, dampBump: 0.33, dampRebound: 0.5, travel: 0.16, arbF: 0.5, arbR: 0.6, rcHeight: 0.12 },
    tires: { radius: 0.33, width: 0.245, type: 'sport', inertia: 1.2, loadSens: 0.1 },
    aero: { cdA: 0.7, clF: 0.05, clR: 0.08 },
    fuelCapacity: 55, topSpeedLimit: 75,
    defaultPaint: '#0f3d8c', defaultWheel: 'multispoke', defaultRim: '#1d1f22',
    body: {
      length: 4.32, width: 1.86, height: 1.44, clearance: 0.14,
      noseH: 0.6, hoodH: 0.92, deckH: 1.05, tailH: 1.0, beltH: 0.95, roofH: 1.44,
      tRear: 0.04, tRoofR: 0.12, tRoofF: 0.58, tCowl: 0.71,
      tumble: 0.76, nose: 0.055, tail: 0.03, flare: 0.04, wheelArch: 0.4,
      spoiler: 'roof', hoodScoop: true, sideIntake: false, diffuser: true, exhaust: 'center', lights: 'sleek',
    },
  },
  {
    id: 'ridgeback',
    name: 'Ridgeback 4x4',
    category: 'Off-Road',
    price: 25000,
    description: 'Body-on-frame off-roader with long-travel suspension and locking 4WD.',
    mass: 2350,
    weightFront: 0.53,
    cgHeight: 0.78,
    inertiaScale: 0.95,
    wheelbase: 2.85,
    trackF: 1.72,
    trackR: 1.72,
    axleShift: 0.05,
    engine: {
      layout: 'V6T', cylinders: 6, idle: 700, redline: 5800, limiter: 6000, inertia: 0.32, friction: 40,
      torque: torque([[700, 360], [1500, 560], [2200, 620], [3800, 620], [4800, 560], [5500, 480], [6000, 420]]),
      sound: 'v6t', turbo: 1,
    },
    gearbox: { ratios: [4.17, 2.34, 1.52, 1.14, 0.87, 0.69], reverse: 3.9, final: 4.1, shiftTime: 0.24, efficiency: 0.84, launchRPM: 2400 },
    drive: 'AWD', awdFront: 0.5, diff: { type: 'locked', lock: 0.8 },
    brakes: { front: 4200, rear: 3000, handbrake: 4200 },
    steering: { maxAngle: 0.62, ackermann: 0.75, rate: 2.4 },
    suspension: { freqF: 1.15, freqR: 1.2, dampBump: 0.35, dampRebound: 0.55, travel: 0.32, arbF: 0.5, arbR: 0.35, rcHeight: 0.3 },
    tires: { radius: 0.43, width: 0.3, type: 'offroad', inertia: 2.8, loadSens: 0.12 },
    aero: { cdA: 1.35, clF: 0, clR: 0 },
    fuelCapacity: 90, topSpeedLimit: 50,
    defaultPaint: '#b9a07a', defaultWheel: 'offroad', defaultRim: '#1d1f22',
    body: {
      length: 4.85, width: 2.02, height: 1.95, clearance: 0.36,
      noseH: 1.02, hoodH: 1.32, deckH: 1.34, tailH: 1.3, beltH: 1.32, roofH: 1.95,
      tRear: 0.03, tRoofR: 0.06, tRoofF: 0.62, tCowl: 0.7,
      tumble: 0.9, nose: 0.035, tail: 0.02, flare: 0.06, wheelArch: 0.52,
      spoiler: 'none', hoodScoop: false, sideIntake: false, diffuser: false, exhaust: 'side', lights: 'round', roofRails: true, bullbar: true, spare: true, boxy: true,
    },
  },
  {
    id: 'aurora',
    name: 'Aurora V10',
    category: 'Supercar',
    price: 65000,
    description: 'Mid-engined naturally aspirated V10 supercar with AWD and a dual-clutch gearbox.',
    mass: 1570,
    weightFront: 0.42,
    cgHeight: 0.43,
    inertiaScale: 0.85,
    wheelbase: 2.65,
    trackF: 1.67,
    trackR: 1.62,
    axleShift: -0.05,
    engine: {
      layout: 'V10', cylinders: 10, idle: 1000, redline: 8500, limiter: 8700, inertia: 0.2, friction: 42,
      torque: torque([[1000, 330], [2500, 420], [4000, 490], [5500, 540], [6500, 560], [7500, 548], [8250, 520], [8700, 470]]),
      sound: 'v10', turbo: 0,
    },
    gearbox: { ratios: [3.13, 2.59, 1.96, 1.55, 1.24, 1.0, 0.8], reverse: 2.9, final: 3.8, shiftTime: 0.07, efficiency: 0.89, launchRPM: 4500 },
    drive: 'AWD', awdFront: 0.3, diff: { type: 'lsd', lock: 0.4 },
    brakes: { front: 3800, rear: 2600, handbrake: 3600 },
    steering: { maxAngle: 0.56, ackermann: 0.6, rate: 3.4 },
    suspension: { freqF: 2.2, freqR: 2.35, dampBump: 0.34, dampRebound: 0.52, travel: 0.13, arbF: 0.6, arbR: 0.45, rcHeight: 0.1 },
    tires: { radius: 0.345, width: 0.305, type: 'sport', inertia: 1.4, loadSens: 0.1 },
    aero: { cdA: 0.68, clF: 0.18, clR: 0.3 },
    fuelCapacity: 80, topSpeedLimit: 0,
    defaultPaint: '#7cc520', defaultWheel: 'turbine', defaultRim: '#1d1f22',
    body: {
      length: 4.52, width: 1.99, height: 1.17, clearance: 0.11,
      noseH: 0.42, hoodH: 0.72, deckH: 0.96, tailH: 0.88, beltH: 0.82, roofH: 1.17,
      tRear: 0.17, tRoofR: 0.37, tRoofF: 0.53, tCowl: 0.68,
      tumble: 0.66, nose: 0.05, tail: 0.04, flare: 0.05, wheelArch: 0.39,
      spoiler: 'wing', hoodScoop: false, sideIntake: true, diffuser: true, exhaust: 'quad', lights: 'aggressive', midEngine: true,
    },
  },
  {
    id: 'zenith',
    name: 'Zenith X1',
    category: 'Hypercar',
    price: 160000,
    description: 'Carbon-tub twin-turbo hypercar. Over 1000 hp, active aero and enormous downforce.',
    mass: 1380,
    weightFront: 0.41,
    cgHeight: 0.4,
    inertiaScale: 0.82,
    wheelbase: 2.7,
    trackF: 1.7,
    trackR: 1.66,
    axleShift: -0.05,
    engine: {
      layout: 'V8TT', cylinders: 8, idle: 1000, redline: 8800, limiter: 9000, inertia: 0.19, friction: 45,
      torque: torque([[1000, 420], [2500, 720], [3500, 930], [5500, 1000], [7000, 980], [8000, 920], [8800, 840], [9000, 780]]),
      sound: 'v8tt', turbo: 1,
    },
    gearbox: { ratios: [3.13, 2.19, 1.68, 1.33, 1.09, 0.91, 0.78], reverse: 2.9, final: 3.7, shiftTime: 0.06, efficiency: 0.9, launchRPM: 4200 },
    drive: 'RWD', awdFront: 0, diff: { type: 'lsd', lock: 0.45 },
    brakes: { front: 4400, rear: 3000, handbrake: 3500 },
    steering: { maxAngle: 0.55, ackermann: 0.55, rate: 3.6 },
    suspension: { freqF: 2.5, freqR: 2.7, dampBump: 0.36, dampRebound: 0.55, travel: 0.11, arbF: 0.6, arbR: 0.5, rcHeight: 0.08 },
    tires: { radius: 0.35, width: 0.335, type: 'semislick', inertia: 1.5, loadSens: 0.09 },
    aero: { cdA: 0.8, clF: 0.55, clR: 0.85 },
    fuelCapacity: 72, topSpeedLimit: 0,
    defaultPaint: '#e9ecef', defaultWheel: 'mesh', defaultRim: '#0b0d10',
    body: {
      length: 4.68, width: 2.05, height: 1.1, clearance: 0.1,
      noseH: 0.36, hoodH: 0.64, deckH: 0.92, tailH: 0.92, beltH: 0.76, roofH: 1.1,
      tRear: 0.2, tRoofR: 0.38, tRoofF: 0.52, tCowl: 0.7,
      tumble: 0.6, nose: 0.045, tail: 0.04, flare: 0.07, wheelArch: 0.4,
      spoiler: 'big', hoodScoop: false, sideIntake: true, diffuser: true, exhaust: 'center', lights: 'aggressive', midEngine: true, fin: true,
    },
  },
];

// ---------------- NPC traffic vehicles ----------------
const npcBase = (o) => ({
  inertiaScale: 0.95,
  diff: { type: 'open', lock: 0 },
  steering: { maxAngle: 0.6, ackermann: 0.7, rate: 2.5 },
  topSpeedLimit: 0,
  fuelCapacity: 60,
  aero: { cdA: 0.75, clF: 0, clR: 0 },
  defaultWheel: 'multispoke',
  defaultRim: '#9aa0a6',
  ...o,
});

export const NPC_VEHICLES = [
  npcBase({
    id: 'npc_sedan', name: 'Sedan', category: 'Sedan', mass: 1420, weightFront: 0.6, cgHeight: 0.55,
    wheelbase: 2.75, trackF: 1.56, trackR: 1.56, axleShift: 0.05,
    engine: { layout: 'I4', cylinders: 4, idle: 750, redline: 6200, limiter: 6400, inertia: 0.18, friction: 25,
      torque: [[750, 140], [2000, 180], [4000, 200], [5500, 190], [6400, 160]], sound: 'i4', turbo: 0 },
    gearbox: { ratios: [3.5, 2.05, 1.38, 1.03, 0.82, 0.68], reverse: 3.3, final: 3.9, shiftTime: 0.3, efficiency: 0.88, launchRPM: 2000 },
    drive: 'FWD', awdFront: 1,
    brakes: { front: 2600, rear: 1300, handbrake: 2500 },
    suspension: { freqF: 1.45, freqR: 1.5, dampBump: 0.32, dampRebound: 0.48, travel: 0.17, arbF: 0.6, arbR: 0.4, rcHeight: 0.15 },
    tires: { radius: 0.32, width: 0.215, type: 'street', inertia: 1.1, loadSens: 0.12 },
    aero: { cdA: 0.64, clF: 0, clR: 0 },
    body: {
      length: 4.75, width: 1.84, height: 1.45, clearance: 0.16,
      noseH: 0.66, hoodH: 0.92, deckH: 1.02, tailH: 0.98, beltH: 0.95, roofH: 1.45,
      tRear: 0.2, tRoofR: 0.3, tRoofF: 0.6, tCowl: 0.71,
      tumble: 0.78, nose: 0.06, tail: 0.05, flare: 0.015, wheelArch: 0.4,
      spoiler: 'none', exhaust: 'single', lights: 'sleek',
    },
  }),
  npcBase({
    id: 'npc_hatch', name: 'Hatchback', category: 'Sedan', mass: 1220, weightFront: 0.62, cgHeight: 0.55,
    wheelbase: 2.55, trackF: 1.52, trackR: 1.5, axleShift: 0.08,
    engine: { layout: 'I4', cylinders: 4, idle: 800, redline: 6300, limiter: 6500, inertia: 0.15, friction: 22,
      torque: [[800, 110], [2000, 140], [4000, 155], [5500, 148], [6500, 120]], sound: 'i4', turbo: 0 },
    gearbox: { ratios: [3.6, 2.1, 1.4, 1.05, 0.84], reverse: 3.4, final: 4.1, shiftTime: 0.3, efficiency: 0.88, launchRPM: 2000 },
    drive: 'FWD', awdFront: 1,
    brakes: { front: 2300, rear: 1100, handbrake: 2300 },
    suspension: { freqF: 1.5, freqR: 1.6, dampBump: 0.32, dampRebound: 0.48, travel: 0.16, arbF: 0.6, arbR: 0.4, rcHeight: 0.15 },
    tires: { radius: 0.31, width: 0.195, type: 'street', inertia: 1.0, loadSens: 0.12 },
    aero: { cdA: 0.62, clF: 0, clR: 0 },
    body: {
      length: 4.05, width: 1.76, height: 1.48, clearance: 0.15,
      noseH: 0.66, hoodH: 0.94, deckH: 1.05, tailH: 1.0, beltH: 0.96, roofH: 1.48,
      tRear: 0.03, tRoofR: 0.1, tRoofF: 0.58, tCowl: 0.72,
      tumble: 0.78, nose: 0.06, tail: 0.03, flare: 0.015, wheelArch: 0.38,
      spoiler: 'roof', exhaust: 'single', lights: 'sleek',
    },
  }),
  npcBase({
    id: 'npc_suv', name: 'SUV', category: 'SUV', mass: 1900, weightFront: 0.56, cgHeight: 0.7,
    wheelbase: 2.85, trackF: 1.64, trackR: 1.64, axleShift: 0.03,
    engine: { layout: 'V6', cylinders: 6, idle: 700, redline: 6000, limiter: 6200, inertia: 0.25, friction: 32,
      torque: [[700, 220], [2000, 300], [4000, 340], [5200, 320], [6200, 270]], sound: 'v6', turbo: 0 },
    gearbox: { ratios: [4.4, 2.7, 1.8, 1.35, 1.0, 0.78], reverse: 3.4, final: 3.5, shiftTime: 0.3, efficiency: 0.86, launchRPM: 2000 },
    drive: 'AWD', awdFront: 0.4,
    brakes: { front: 3400, rear: 1900, handbrake: 3000 },
    suspension: { freqF: 1.35, freqR: 1.4, dampBump: 0.32, dampRebound: 0.5, travel: 0.2, arbF: 0.7, arbR: 0.5, rcHeight: 0.22 },
    tires: { radius: 0.37, width: 0.245, type: 'allterrain', inertia: 1.8, loadSens: 0.12 },
    aero: { cdA: 1.0, clF: 0, clR: 0 },
    body: {
      length: 4.7, width: 1.9, height: 1.72, clearance: 0.22,
      noseH: 0.84, hoodH: 1.1, deckH: 1.2, tailH: 1.12, beltH: 1.1, roofH: 1.72,
      tRear: 0.05, tRoofR: 0.11, tRoofF: 0.6, tCowl: 0.73,
      tumble: 0.85, nose: 0.05, tail: 0.03, flare: 0.03, wheelArch: 0.45,
      spoiler: 'roof', exhaust: 'single', lights: 'sleek', roofRails: true,
    },
  }),
  npcBase({
    id: 'npc_sport', name: 'Coupe', category: 'Sports', mass: 1450, weightFront: 0.53, cgHeight: 0.48,
    wheelbase: 2.6, trackF: 1.58, trackR: 1.6, axleShift: 0.02,
    engine: { layout: 'V6T', cylinders: 6, idle: 850, redline: 7000, limiter: 7200, inertia: 0.2, friction: 30,
      torque: [[850, 250], [2000, 380], [4500, 420], [6000, 390], [7200, 320]], sound: 'v6t', turbo: 1 },
    gearbox: { ratios: [3.5, 2.2, 1.55, 1.2, 1.0, 0.82], reverse: 3.3, final: 3.6, shiftTime: 0.2, efficiency: 0.88, launchRPM: 2500 },
    drive: 'RWD', awdFront: 0, diff: { type: 'lsd', lock: 0.25 },
    brakes: { front: 3000, rear: 1800, handbrake: 3200 },
    suspension: { freqF: 1.8, freqR: 1.9, dampBump: 0.32, dampRebound: 0.5, travel: 0.16, arbF: 0.55, arbR: 0.35, rcHeight: 0.12 },
    tires: { radius: 0.335, width: 0.255, type: 'sport', inertia: 1.3, loadSens: 0.1 },
    aero: { cdA: 0.65, clF: 0.04, clR: 0.08 },
    defaultWheel: 'fivespoke',
    body: {
      length: 4.5, width: 1.88, height: 1.32, clearance: 0.13,
      noseH: 0.56, hoodH: 0.86, deckH: 0.96, tailH: 0.9, beltH: 0.88, roofH: 1.32,
      tRear: 0.2, tRoofR: 0.34, tRoofF: 0.56, tCowl: 0.69,
      tumble: 0.72, nose: 0.06, tail: 0.05, flare: 0.03, wheelArch: 0.39,
      spoiler: 'lip', exhaust: 'dual', lights: 'sleek',
    },
  }),
  npcBase({
    id: 'npc_truck', name: 'Box Truck', category: 'Truck', mass: 7200, weightFront: 0.42, cgHeight: 1.3,
    wheelbase: 4.6, trackF: 2.0, trackR: 1.9, axleShift: -0.3,
    engine: { layout: 'I6D', cylinders: 6, idle: 600, redline: 2600, limiter: 2700, inertia: 1.2, friction: 90,
      torque: [[600, 700], [1100, 1100], [1600, 1100], [2200, 950], [2700, 750]], sound: 'diesel', turbo: 1 },
    gearbox: { ratios: [6.5, 4.2, 2.8, 1.9, 1.35, 1.0, 0.8], reverse: 6.0, final: 4.2, shiftTime: 0.45, efficiency: 0.86, launchRPM: 1200 },
    drive: 'RWD', awdFront: 0,
    brakes: { front: 9000, rear: 11000, handbrake: 12000 },
    steering: { maxAngle: 0.62, ackermann: 0.8, rate: 1.8 },
    suspension: { freqF: 1.5, freqR: 1.6, dampBump: 0.33, dampRebound: 0.5, travel: 0.18, arbF: 1.0, arbR: 1.0, rcHeight: 0.45 },
    tires: { radius: 0.48, width: 0.29, type: 'truck', inertia: 9, loadSens: 0.08 },
    aero: { cdA: 5.5, clF: 0, clR: 0 },
    defaultWheel: 'offroad', defaultRim: '#d9dde1',
    body: {
      truck: true, length: 7.4, width: 2.35, height: 3.4, clearance: 0.45, cabLength: 2.0,
      noseH: 1.2, hoodH: 1.5, deckH: 2.4, tailH: 2.4, beltH: 1.55, roofH: 2.55,
      tRear: 0.0, tRoofR: 0.08, tRoofF: 0.55, tCowl: 0.8,
      tumble: 0.92, nose: 0.06, tail: 0.02, flare: 0.0, wheelArch: 0.56,
      spoiler: 'none', exhaust: 'stack', lights: 'round',
    },
  }),
  npcBase({
    id: 'npc_bus', name: 'City Bus', category: 'Bus', mass: 11500, weightFront: 0.35, cgHeight: 1.25,
    wheelbase: 6.0, trackF: 2.1, trackR: 1.95, axleShift: -0.6,
    engine: { layout: 'I6D', cylinders: 6, idle: 600, redline: 2400, limiter: 2500, inertia: 1.5, friction: 100,
      torque: [[600, 900], [1000, 1500], [1500, 1500], [2000, 1300], [2500, 1000]], sound: 'diesel', turbo: 1 },
    gearbox: { ratios: [5.5, 3.2, 2.0, 1.4, 1.0, 0.8], reverse: 5.0, final: 4.6, shiftTime: 0.45, efficiency: 0.86, launchRPM: 1100 },
    drive: 'RWD', awdFront: 0,
    brakes: { front: 12000, rear: 16000, handbrake: 16000 },
    steering: { maxAngle: 0.65, ackermann: 0.8, rate: 1.6 },
    suspension: { freqF: 1.3, freqR: 1.35, dampBump: 0.33, dampRebound: 0.5, travel: 0.16, arbF: 1.2, arbR: 1.2, rcHeight: 0.5 },
    tires: { radius: 0.5, width: 0.3, type: 'truck', inertia: 11, loadSens: 0.08 },
    aero: { cdA: 6.5, clF: 0, clR: 0 },
    defaultWheel: 'offroad', defaultRim: '#d9dde1',
    body: {
      bus: true, length: 11.5, width: 2.5, height: 3.1, clearance: 0.32,
      noseH: 1.0, hoodH: 1.0, deckH: 3.0, tailH: 2.9, beltH: 1.15, roofH: 3.1,
      tRear: 0.015, tRoofR: 0.03, tRoofF: 0.95, tCowl: 0.985,
      tumble: 0.95, nose: 0.012, tail: 0.01, flare: 0.0, wheelArch: 0.58,
      spoiler: 'none', exhaust: 'none', lights: 'round', pillars: 7,
    },
  }),
];

export const NPC_PAINTS = ['#e9ecef', '#0b0d10', '#3a3f46', '#a9b0b8', '#7a1016', '#14305f', '#264a33', '#6b5b45', '#c9c3b6', '#5d6d7e', '#8a1f2d', '#2c3e50', '#d4d0c8', '#4a4a4a'];

export function getVehicleDef(id) {
  return PLAYER_VEHICLES.find((v) => v.id === id) || NPC_VEHICLES.find((v) => v.id === id);
}

/** Rough performance estimates for the garage comparison bars. */
export function estimatePerformance(def) {
  let peakPower = 0;
  for (const [rpm, t] of def.engine.torque) peakPower = Math.max(peakPower, (t * rpm * Math.PI) / 30);
  const pw = peakPower / def.mass; // W/kg
  const eff = def.gearbox.efficiency;
  // top speed: solve P*eff = 0.5 rho CdA v^3 + Crr m g v
  let v = 10;
  for (let i = 0; i < 60; i++) {
    const f = 0.6125 * def.aero.cdA * v * v * v + 0.013 * def.mass * 9.81 * v - peakPower * eff;
    const df = 3 * 0.6125 * def.aero.cdA * v * v + 0.013 * def.mass * 9.81;
    v -= f / df;
  }
  if (def.topSpeedLimit) v = Math.min(v, def.topSpeedLimit);
  const tireMu = TIRE_TYPES[def.tires.type].asphalt;
  const tractionLimit = def.drive === 'AWD' ? 1 : def.drive === 'RWD' ? 1 - def.weightFront + 0.08 : def.weightFront - 0.05;
  const accel0 = Math.min(tractionLimit * tireMu * 9.81, (peakPower * eff) / (def.mass * 12));
  const zeroTo100 = Math.max(2.1, 27.8 / (0.55 * accel0 + 0.45 * Math.min(accel0, pw * 0.042)) + def.gearbox.shiftTime * 2);
  const downforce = (def.aero.clF + def.aero.clR) / def.mass * 1000;
  const braking = tireMu * (1 + downforce * 0.15);
  const handling = tireMu * (1 + downforce * 0.2) * (1.15 - def.cgHeight * 0.4) * (1.6 / Math.max(1.2, def.mass / 1000)) ** 0.15;
  return {
    peakPowerKW: peakPower / 1000,
    peakPowerHP: peakPower / 745.7,
    peakTorque: Math.max(...def.engine.torque.map((t) => t[1])),
    topSpeedKmh: v * 3.6,
    zeroTo100,
    braking,
    handling,
  };
}
