import RAPIER from '@dimforge/rapier3d-compat';

// Collision groups (membership bits)
export const GROUP = {
  WORLD: 0x0001,
  VEHICLE: 0x0002,
  DEBRIS: 0x0004,
  PROP: 0x0008,
};

/** Build Rapier interaction groups value: (membership << 16) | filter. */
export function groups(membership, filter) {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export const GROUPS = {
  world: groups(GROUP.WORLD, 0xffff),
  vehicle: groups(GROUP.VEHICLE, GROUP.WORLD | GROUP.VEHICLE | GROUP.DEBRIS | GROUP.PROP),
  debris: groups(GROUP.DEBRIS, GROUP.WORLD | GROUP.VEHICLE | GROUP.DEBRIS),
  prop: groups(GROUP.PROP, GROUP.WORLD | GROUP.VEHICLE | GROUP.PROP),
  wheelRay: groups(0xffff, GROUP.WORLD),
  cameraRay: groups(0xffff, GROUP.WORLD),
};

/**
 * Thin wrapper over the Rapier world: fixed timestep, collider metadata, contact-force dispatch.
 */
export class PhysicsWorld {
  constructor() {
    this.RAPIER = RAPIER;
    this.world = null;
    this.eventQueue = null;
    this.colliderInfo = new Map(); // collider handle -> { kind, surface, owner }
    this.contactListeners = [];
    this.timestep = 1 / 120;
    this.lastStepMs = 0;
    this.surfaceResolver = null; // (colliderInfo, x, z) => surface name
  }

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.timestep;
    this.world.integrationParameters.numSolverIterations = 4;
    this.eventQueue = new RAPIER.EventQueue(true);
  }

  register(collider, info) {
    this.colliderInfo.set(collider.handle, info);
    return collider;
  }

  unregister(collider) {
    this.colliderInfo.delete(collider.handle);
  }

  createFixedBody() {
    return this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  }

  /** Static box collider with optional rotation (quaternion {x,y,z,w}). */
  addStaticBox(cx, cy, cz, hx, hy, hz, info = { kind: 'static', surface: 'concrete' }, rot = null) {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(cx, cy, cz)
      .setCollisionGroups(GROUPS.world)
      .setFriction(0.6)
      .setRestitution(0.05);
    if (rot) desc.setRotation(rot);
    const c = this.world.createCollider(desc);
    return this.register(c, info);
  }

  addStaticCylinder(cx, cy, cz, halfH, r, info = { kind: 'static', surface: 'concrete' }) {
    const desc = RAPIER.ColliderDesc.cylinder(halfH, r).setTranslation(cx, cy, cz).setCollisionGroups(GROUPS.world).setFriction(0.6);
    const c = this.world.createCollider(desc);
    return this.register(c, info);
  }

  addTrimesh(vertices, indices, info = { kind: 'road', surface: 'asphalt' }, friction = 0.9) {
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setCollisionGroups(GROUPS.world)
      .setFriction(friction)
      .setRestitution(0.0);
    const c = this.world.createCollider(desc);
    return this.register(c, info);
  }

  addHeightfield(nrows, ncols, heights, scale, info = { kind: 'terrain', surface: 'grass' }) {
    const desc = RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, scale)
      .setCollisionGroups(GROUPS.world)
      .setFriction(0.8)
      .setRestitution(0.0);
    const c = this.world.createCollider(desc);
    return this.register(c, info);
  }

  onContactForce(fn) {
    this.contactListeners.push(fn);
  }

  step() {
    const t0 = performance.now();
    this.world.step(this.eventQueue);
    if (this.contactListeners.length) {
      this.eventQueue.drainContactForceEvents((ev) => {
        for (const fn of this.contactListeners) fn(ev);
      });
    } else {
      this.eventQueue.drainContactForceEvents(() => {});
    }
    this.eventQueue.drainCollisionEvents(() => {});
    this.lastStepMs = performance.now() - t0;
  }

  /** Raycast against world geometry only. Returns {toi, point, normal, collider} or null. */
  castWorldRay(origin, dir, maxDist, excludeBody = null) {
    const ray = new RAPIER.Ray(origin, dir);
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, GROUPS.wheelRay, undefined, excludeBody || undefined);
    if (!hit) return null;
    return {
      toi: hit.timeOfImpact,
      normal: hit.normal,
      collider: hit.collider,
      point: { x: origin.x + dir.x * hit.timeOfImpact, y: origin.y + dir.y * hit.timeOfImpact, z: origin.z + dir.z * hit.timeOfImpact },
    };
  }

  surfaceAt(collider, x, z) {
    const info = this.colliderInfo.get(collider.handle);
    if (!info) return 'asphalt';
    if (info.kind === 'terrain' && this.surfaceResolver) return this.surfaceResolver(x, z);
    return info.surface || 'asphalt';
  }
}
