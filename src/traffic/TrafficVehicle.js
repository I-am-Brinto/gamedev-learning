import { Vehicle } from '../vehicles/Vehicle.js';
import { NPC_PAINTS } from '../vehicles/VehicleDefs.js';

/**
 * Pooled AI Traffic Vehicle wrapping the full `Vehicle` physics + deformable 3D mesh entity.
 */
export class TrafficVehicle {
  constructor(pw, scene, def, index) {
    this.index = index;
    const paint = NPC_PAINTS[index % NPC_PAINTS.length];
    this.vehicle = new Vehicle(pw, scene, def, {
      isPlayer: false,
      paint,
      position: { x: 0, y: -50 - index * 6, z: 0 },
      yaw: 0,
      assists: { abs: true, tcs: true, esc: true, steering: false },
    });
    this.active = false;
    this.lane = null;
    this.waypointIndex = 0;
    this.cruiseFactor = 0.88 + (index % 7) * 0.035; // natural driver speed variance
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.laneChangeCooldown = 0;
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };

    this.deactivate();
  }

  activate(lane, ptIndex, position, yaw, initialSpeed = 8) {
    this.active = true;
    this.lane = lane;
    this.waypointIndex = ptIndex;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.laneChangeCooldown = 3.0;

    // Repair any prior crash deformation when recycled onto a fresh road
    if (this.vehicle.damage.isDamaged) {
      this.vehicle.repair();
    }
    const paint = NPC_PAINTS[Math.floor(Math.random() * NPC_PAINTS.length)];
    if (this.vehicle.def.id !== 'npc_truck' && this.vehicle.def.id !== 'npc_bus') {
      this.vehicle.setPaint(paint);
    }

    this.vehicle.physics.setEnabled(true);
    this.vehicle.model.root.visible = true;
    this.vehicle.reset(position, yaw);

    const vx = Math.sin(yaw) * initialSpeed;
    const vz = Math.cos(yaw) * initialSpeed;
    this.vehicle.physics.body.setLinvel({ x: vx, y: 0, z: vz }, true);
    for (const w of this.vehicle.physics.wheels) {
      w.omega = initialSpeed / w.radius;
    }
    this.vehicle.physics.readState();
  }

  deactivate() {
    this.active = false;
    this.lane = null;
    this.vehicle.model.root.visible = false;
    this.vehicle.physics.setEnabled(false);
    this.vehicle.physics.body.setTranslation({ x: 0, y: -60 - this.index * 5, z: 0 }, false);
  }
}
