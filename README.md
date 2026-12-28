<<<<<<< HEAD
# HORIZON DRIVE — Open-World 3D Driving Simulator

A realistic, browser-based 3D open-world driving simulator built with **Three.js (WebGL2 PBR)**, **Rapier3D (WASM rigid-body & narrow-phase contact physics)**, **Web Audio API**, and **Vite**.

---

## Quick Start & Setup

### Prerequisites
- **Node.js** 18+ and **npm** 9+
- A modern desktop browser with WebGL2 support (Chrome, Edge, Firefox, or Safari)

### Install & Run
```bash
npm install
npm run dev
```
Open **`http://localhost:5173/`** in your browser.

### Production Build & Physics Benchmark
```bash
# Build production bundle into dist/
npm run build

# Run headless 120 Hz vehicle dynamics benchmark (0-100, top speed, 100-0 braking, cornering G)
node tools/physics-test.mjs
```

---

## Controls (Keyboard & Gamepad API)

| Action | Keyboard | Gamepad (XInput / DualShock) |
|---|---|---|
| Accelerate | `W` / `Arrow Up` | `RT` (Right Trigger — analog) |
| Brake / Reverse | `S` / `Arrow Down` | `LT` (Left Trigger — analog) |
| Steer Left / Right | `A`, `D` / `Arrow Left`, `Arrow Right` | Left Thumbstick |
| Handbrake | `Space` | `A` / `Cross` |
| Shift Gear Up (Manual) | `Shift` | `RB` / `R1` |
| Shift Gear Down (Manual) | `Ctrl` | `LB` / `L1` |
| Toggle Auto / Manual Gearbox | `M` | Settings Menu |
| Cycle 6 Camera Perspectives | `C` | `Y` / `Triangle` |
| Toggle Headlights | `L` | `X` / `Square` |
| Left / Right Turn Indicators | `[` or `Q` / `]` or `.` | — |
| Hazard Warning Flashers | `H` | — |
| Reset Vehicle onto Road | `R` | `B` / `Circle` |
| Open 3D Showroom Garage | `G` | HUD Garage Button |
| Open Festival Events & Stats | `Tab` | HUD Events Button |
| Gas Station / Event Gate Action | `E` | Context Prompt Button |
| Performance Monitor Overlay | `F3` | Settings Menu |
| Settings / Pause Menu | `Esc` | `Start` |
| Free-Look Orbit Camera | Left-Click + Drag | — |

---

## Core Architecture & Features

```
src/
  main.js                      # Application entry & loading screen
  core/
    Game.js                    # Master game coordinator
    GameLoop.js                # 120 Hz fixed-step physics accumulator + render telemetry
    SceneManager.js            # WebGL2 renderer, EffectComposer (Bloom, SMAA), Low..Ultra presets
    SaveSystem.js              # LocalStorage persistence (settings, garage, unlocks, records, stats)
    AssetManager.js            # GLTFLoader & TextureLoader cache
  physics/
    PhysicsWorld.js            # Rapier3D WASM world, collision groups, heightfield & trimeshes
    CollisionSystem.js         # Narrow-phase contact manifold extractor -> localized vehicle damage
  vehicles/
    VehicleDefs.js             # 6 playable classes + 6 NPC classes, dyno curves, gear ratios, tires
    VehiclePhysics.js          # Custom 4-wheel raycast suspension, Pacejka-style combined-slip tires, aero, ABS/TCS/ESC
    Drivetrain.js              # Torque-curve engine, turbo boost, slip clutch, Auto & Manual sequential gearbox
    CarModelBuilder.js         # High-tessellation sculpted 3D car geometry, 6 concave 3D rim designs, brake rotors, functional 1st-person cockpit
    VehicleDamage.js           # Progressive animated localized 3D vertex deformation, hood/trunk crumpling, cracked glass, broken lights, debris detachment, alignment pull
    VehicleLights.js           # SpotLight beams, DRLs, brake/tail/reverse LED blades, blinking turn indicators & hazard flashers
    VehicleAudio.js            # Procedural Web Audio multi-harmonic engine, turbo, shifts, tire screech/roll, wind, rain, impacts
    Vehicle.js                 # Unified vehicle entity (physics + visuals + fuel + engine thermal model)
    VehicleController.js       # Keyboard + Gamepad API input handler
  world/
    RoadSystem.js              # 2.4×2.4 km road graph, 4-lane highway loop, cable-stayed bridge, 300m mountain tunnel, gravel rally stage
    Terrain.js                 # Road-graded heightfield, biome vertex shading, river water, 6×6 chunked meshes
    Environment.js             # LOD skyscrapers, residential district, 2 interactive gas stations, parking plaza, instanced street lights/signs/forests
    WorldManager.js            # Spatial chunk streaming, safe road reset, pooled night street-lamp PointLights
  environment/
    ClearSkyDome.js            # True-linear GLSL Rayleigh/Mie atmospheric sky & self-shadowed 3D cumulus cloud dome
    DayNightCycle.js           # Automatic 24-hour sky transitions, sun/moon shadows, stars, live PBR envmap rebaking
    WeatherSystem.js           # Clear, Cloudy, Rain, Heavy Rain, Fog, Thunderstorm + 3D rain streaks, wet road reflections, windshield droplets, lightning
  traffic/
    TrafficManager.js          # Distance-based NPC object pool + 3D red/yellow/green intersection traffic signals
    TrafficAI.js               # IDM headway + pure-pursuit lane tracking + multi-lane overtaking + obstacle avoidance
    TrafficVehicle.js          # Pooled NPC wrapper sharing the player's Rapier VehiclePhysics & VehicleDamage framework
  camera/
    CameraManager.js           # 6 modes (Chase, Close Chase, Cockpit, Hood, Bumper, Cinematic), dynamic speed FOV, raycast collision avoidance
  gameplay/
    Challenges.js              # Checkpoint Race, Time Trial, Speed Trap, Drift Challenge, Distance Challenge + 3D beacons & arches
    Progression.js             # Free-roam drift/air skill combos, credits, vehicle unlocks, lifetime driving stats
  render/
    ProceduralTextures.js      # High-DPI 1024px asphalt, lane markings, brake rotors, contact AO, building night-window atlases, cracked glass, tire tread
    CrashFX.js                 # Pooled metallic collision sparks, tumbling 3D glass/paint shards, and damaged-radiator hood steam
    SkidAndParticles.js        # Ring-buffered asphalt tire skidmarks + pooled tire smoke, off-road dust & wet road spray
  ui/
    HUD.js                     # Canvas tachometer, damage diagram, rotating GPS minimap, vitals, assist tags, perf monitor
    Garage.js                  # Interactive 3D showroom, paint/wheel/rim customization, repair, spec comparison bars
    Settings.js                # Graphics, audio, assists, manual/auto time & weather, event launcher
```

### Technical Notes & Known Scope Decisions
- **Original Procedural Assets & Audio**: All 3D vehicle bodywork, world architecture, PBR textures, and multi-harmonic Web Audio engine/environmental sounds are 100% original and procedurally generated at runtime — zero copyrighted external models, branding, or audio samples are used. `AssetManager.js` (`GLTFLoader`) is included for dropping in external `.glb`/`.gltf` assets if desired.
- **Traffic Vehicle Classes**: NPC traffic includes Sedans, Hatchbacks, SUVs, Sports Coupes, Box Trucks, and City Buses running on the shared `VehiclePhysics` rigid-body/raycast-tire simulation; two-wheeled motorcycles and pedestrians are omitted per technical stability guidelines in the specification.
- **Offline Persistence**: All settings, customized vehicles, unlocked cars, credits, personal bests, and lifetime statistics save automatically to browser `LocalStorage` (no online account / Supabase configuration required).
=======
# gamedev-learning
>>>>>>> 42e65748373923290f42c660ded9b0f1a410fab1
