import RAPIER from '@dimforge/rapier2d-compat';
import { DEFAULT_GRAVITY_Y, FIXED_DT, MAX_SAFE_SPEED } from './units';

let rapierInitialized = false;
let rapierInitPromise: Promise<void> | null = null;

export async function ensureRapierInitialized(): Promise<void> {
  if (rapierInitialized) return;
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => {
      rapierInitialized = true;
    });
  }
  await rapierInitPromise;
}

export function isRapierReady(): boolean {
  return rapierInitialized;
}

export interface PhysicsWorldOptions {
  gravityX?: number;
  gravityY?: number;
  dt?: number;
  maxCcdSubsteps?: number;
  numSolverIterations?: number;
}

/**
 * Shared rigid-body physics engine wrapping Rapier 2D.
 * Enforces fixed simulation timestep (default 120 Hz), Continuous Collision Detection,
 * safe deferred body removal, and direction-preserving velocity safety bounds.
 */
export class PhysicsEngine {
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  readonly fixedDt: number;
  private simTime = 0;
  private accumulator = 0;
  private pendingBodyRemovals = new Set<number>();
  private pendingColliderRemovals = new Set<number>();
  private disposed = false;

  constructor(options: PhysicsWorldOptions = {}) {
    if (!rapierInitialized) {
      throw new Error('Rapier 2D must be initialized via ensureRapierInitialized() before creating PhysicsEngine.');
    }
    const gx = options.gravityX ?? 0;
    const gy = options.gravityY ?? DEFAULT_GRAVITY_Y;
    this.fixedDt = options.dt ?? FIXED_DT;

    this.world = new RAPIER.World({ x: gx, y: gy });
    this.world.integrationParameters.dt = this.fixedDt;
    this.world.integrationParameters.maxCcdSubsteps = options.maxCcdSubsteps ?? 4;
    this.world.integrationParameters.numSolverIterations = options.numSolverIterations ?? 8;

    this.eventQueue = new RAPIER.EventQueue(true);
  }

  get time(): number {
    return this.simTime;
  }

  /**
   * Creates a dynamic circular ball rigid body with CCD enabled and genuine mass/inertia.
   */
  createDynamicBall(params: {
    x: number;
    y: number;
    radius: number;
    vx?: number;
    vy?: number;
    angvel?: number;
    restitution?: number;
    friction?: number;
    density?: number;
    linearDamping?: number;
    angularDamping?: number;
    collisionGroups?: number;
  }): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(params.x, params.y)
      .setLinvel(params.vx ?? 0, params.vy ?? 0)
      .setAngvel(params.angvel ?? 0)
      .setLinearDamping(params.linearDamping ?? 0.0)
      .setAngularDamping(params.angularDamping ?? 0.02)
      .setCcdEnabled(true);

    const body = this.world.createRigidBody(rbDesc);

    const colDesc = RAPIER.ColliderDesc.ball(params.radius)
      .setRestitution(params.restitution ?? 0.92)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
      .setFriction(params.friction ?? 0.06)
      .setDensity(params.density ?? 1.0)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

    if (params.collisionGroups !== undefined) {
      colDesc.setCollisionGroups(params.collisionGroups);
    }

    const collider = this.world.createCollider(colDesc, body);
    return { body, collider };
  }

  /**
   * Clamps linear speed magnitude to `maxSpeed` while strictly preserving exact movement direction.
   * Never alters trajectory angle.
   */
  static clampBodySpeed(body: RAPIER.RigidBody, maxSpeed = MAX_SAFE_SPEED): void {
    const lv = body.linvel();
    const speed = Math.hypot(lv.x, lv.y);
    if (speed > maxSpeed && speed > 1e-9) {
      const scale = maxSpeed / speed;
      body.setLinvel({ x: lv.x * scale, y: lv.y * scale }, true);
    }
  }

  queueRemoveRigidBody(bodyHandle: number): void {
    this.pendingBodyRemovals.add(bodyHandle);
  }

  queueRemoveCollider(colliderHandle: number): void {
    this.pendingColliderRemovals.add(colliderHandle);
  }

  flushRemovals(): void {
    for (const ch of this.pendingColliderRemovals) {
      const col = this.world.getCollider(ch);
      if (col) {
        this.world.removeCollider(col, true);
      }
    }
    this.pendingColliderRemovals.clear();

    for (const bh of this.pendingBodyRemovals) {
      const rb = this.world.getRigidBody(bh);
      if (rb) {
        this.world.removeRigidBody(rb);
      }
    }
    this.pendingBodyRemovals.clear();
  }

  /**
   * Advances simulation by a single fixed timestep (e.g., 1/120s) and invokes collision callback.
   */
  stepOnce(onCollisionStarted?: (h1: number, h2: number, simTime: number) => void): void {
    if (this.disposed) return;
    this.flushRemovals();
    this.world.step(this.eventQueue);
    this.simTime += this.fixedDt;

    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (started && onCollisionStarted) {
        onCollisionStarted(h1, h2, this.simTime);
      }
    });

    this.flushRemovals();
  }

  /**
   * Advances simulation by `deltaSeconds` using fixed physics steps (`fixedDt`).
   * Increasing playback speed increases `deltaSeconds`, running more fixed `1/120s` steps
   * without ever enlarging `fixedDt`.
   */
  advance(
    deltaSeconds: number,
    callbacks: {
      onBeforeSubstep?: (simTime: number, dt: number) => void;
      onCollisionStarted?: (h1: number, h2: number, simTime: number) => void;
      onAfterSubstep?: (simTime: number, dt: number) => void;
      shouldStop?: () => boolean;
    } = {}
  ): number {
    if (this.disposed) return 0;
    this.accumulator += Math.min(deltaSeconds, 0.25);
    let stepsExecuted = 0;

    while (this.accumulator + 1e-9 >= this.fixedDt) {
      if (callbacks.shouldStop && callbacks.shouldStop()) {
        this.accumulator = 0;
        break;
      }
      callbacks.onBeforeSubstep?.(this.simTime, this.fixedDt);
      this.stepOnce(callbacks.onCollisionStarted);
      callbacks.onAfterSubstep?.(this.simTime, this.fixedDt);
      this.accumulator -= this.fixedDt;
      if (this.accumulator < 0) this.accumulator = 0;
      stepsExecuted += 1;
    }

    return stepsExecuted;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.eventQueue.free();
    this.world.free();
  }
}
