import RAPIER from '@dimforge/rapier2d-compat';
import { PhysicsEngine } from './physics';

export interface ManagedBall {
  id: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
  color: string;
  consumed: boolean;
  /** Cycle ID during which this ball was spawned; blocks recursive splitting in the same machine cycle */
  protectedCycleId: number;
  /** Sim timestamp until which this newly spawned ball is immune to immediate re-splitting */
  spawnProtectionUntil: number;
  /** Last activated gate IDs to require full clearance before re-entering */
  gateHistory: Map<number, number>;
}

export interface DeferredSpawnRequest {
  preferredX: number;
  preferredY: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  cycleId: number;
  protectionDuration: number;
}

/**
 * Enforces Section 7 — Correct Multiplication rules:
 * - ONE VALID CRUSHED BALL = EXACTLY TWO REPLACEMENT BALLS (net +1).
 * - Exact factor `k` for Multiplication Gates (`x2` => 2 replacements, `x3` => 3 replacements).
 * - Unique ball IDs, `consumed` state flag, collision event deduplication, and `machineCycleId` protection.
 * - Validated spawn positions (never inside walls, solid machinery, or outside arena).
 * - Safe deferral queue if valid spawn space is temporarily congested.
 */
export class MultiplicationController {
  private nextBallId = 1;
  private balls = new Map<number, ManagedBall>();
  private colliderToBallId = new Map<number, number>();
  private processedCollisionEvents = new Set<string>();
  private deferredQueue: DeferredSpawnRequest[] = [];
  readonly maxPopulation: number;

  constructor(maxPopulation = 520) {
    this.maxPopulation = maxPopulation;
  }

  get activeCount(): number {
    let count = 0;
    for (const b of this.balls.values()) {
      if (!b.consumed) count++;
    }
    return count + this.deferredQueue.length;
  }

  get activePhysicalBalls(): ManagedBall[] {
    const out: ManagedBall[] = [];
    for (const b of this.balls.values()) {
      if (!b.consumed) out.push(b);
    }
    return out;
  }

  get pendingCount(): number {
    return this.deferredQueue.length;
  }

  getBallByCollider(colliderHandle: number): ManagedBall | undefined {
    const id = this.colliderToBallId.get(colliderHandle);
    if (id === undefined) return undefined;
    const b = this.balls.get(id);
    if (!b || b.consumed) return undefined;
    return b;
  }

  spawnInitialBall(params: {
    physics: PhysicsEngine;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    color: string;
    restitution?: number;
    friction?: number;
  }): ManagedBall {
    const { body, collider } = params.physics.createDynamicBall({
      x: params.x,
      y: params.y,
      vx: params.vx,
      vy: params.vy,
      radius: params.radius,
      restitution: params.restitution ?? 0.88,
      friction: params.friction ?? 0.05,
    });

    const ball: ManagedBall = {
      id: this.nextBallId++,
      body,
      collider,
      radius: params.radius,
      color: params.color,
      consumed: false,
      protectedCycleId: -1,
      spawnProtectionUntil: -1,
      gateHistory: new Map(),
    };
    this.balls.set(ball.id, ball);
    this.colliderToBallId.set(collider.handle, ball.id);
    return ball;
  }

  /**
   * Consumes ONE valid ball on a crushing/splitting event and replaces it with EXACTLY TWO balls.
   * Returns true if valid consumption occurred; false if already consumed, protected in this cycle, or at capacity.
   */
  crushAndSplitOneToTwo(params: {
    ball: ManagedBall;
    collisionEventKey: string;
    machineCycleId: number;
    simTime: number;
    physics: PhysicsEngine;
    spawnCenterX: number;
    spawnCenterY: number;
    baseVx: number;
    baseVy: number;
    spreadAngleRad?: number;
    protectionDuration?: number;
    isValidSpawnPosition: (x: number, y: number, radius: number) => boolean;
    paletteNextColor?: (index: number) => string;
  }): boolean {
    return this.multiplyBallExactFactor({
      ...params,
      factor: 2,
    });
  }

  /**
   * Replaces ONE valid ball with EXACTLY `factor` replacement balls (e.g. factor=2 for crush/x2, factor=3 for x3).
   */
  multiplyBallExactFactor(params: {
    ball: ManagedBall;
    factor: number;
    collisionEventKey: string;
    machineCycleId: number;
    simTime: number;
    physics: PhysicsEngine;
    spawnCenterX: number;
    spawnCenterY: number;
    baseVx: number;
    baseVy: number;
    spreadAngleRad?: number;
    protectionDuration?: number;
    isValidSpawnPosition: (x: number, y: number, radius: number) => boolean;
    paletteNextColor?: (index: number) => string;
  }): boolean {
    const {
      ball,
      factor,
      collisionEventKey,
      machineCycleId,
      simTime,
      physics,
      spawnCenterX,
      spawnCenterY,
      baseVx,
      baseVy,
      spreadAngleRad = 0.36,
      protectionDuration = 0.22,
      isValidSpawnPosition,
      paletteNextColor,
    } = params;

    if (factor < 2) return false;
    if (ball.consumed) return false;
    if (ball.protectedCycleId === machineCycleId) return false;
    if (simTime < ball.spawnProtectionUntil) return false;
    if (this.processedCollisionEvents.has(collisionEventKey)) return false;

    const netIncrease = factor - 1;
    if (this.activeCount + netIncrease > this.maxPopulation) {
      return false;
    }

    // Mark consumed FIRST so no duplicate callback can ever touch this ball
    this.processedCollisionEvents.add(collisionEventKey);
    ball.consumed = true;
    this.colliderToBallId.delete(ball.collider.handle);
    physics.queueRemoveRigidBody(ball.body.handle);

    const speed = Math.max(2.6, Math.hypot(baseVx, baseVy));
    const baseAngle = Math.atan2(baseVy, baseVx);

    for (let i = 0; i < factor; i++) {
      const centeredIdx = i - (factor - 1) * 0.5;
      const theta = baseAngle + centeredIdx * spreadAngleRad;
      const lateralX = -Math.sin(baseAngle) * centeredIdx * (ball.radius * 2.15);
      const lateralY = Math.cos(baseAngle) * centeredIdx * (ball.radius * 2.15);

      const req: DeferredSpawnRequest = {
        preferredX: spawnCenterX + lateralX,
        preferredY: spawnCenterY + lateralY,
        vx: Math.cos(theta) * speed,
        vy: Math.sin(theta) * speed,
        radius: ball.radius,
        color: paletteNextColor ? paletteNextColor(this.nextBallId + i) : ball.color,
        cycleId: machineCycleId,
        protectionDuration,
      };

      if (!this.trySpawnImmediate(req, simTime, physics, isValidSpawnPosition)) {
        this.deferredQueue.push(req);
      }
    }

    return true;
  }

  /**
   * Attempts to flush any deferred replacement balls as soon as valid non-overlapping arena space opens.
   */
  flushDeferredSpawns(
    simTime: number,
    physics: PhysicsEngine,
    isValidSpawnPosition: (x: number, y: number, radius: number) => boolean
  ): number {
    if (this.deferredQueue.length === 0) return 0;
    let spawned = 0;
    const remaining: DeferredSpawnRequest[] = [];

    for (const req of this.deferredQueue) {
      if (spawned < 6 && this.trySpawnImmediate(req, simTime, physics, isValidSpawnPosition)) {
        spawned++;
      } else {
        remaining.push(req);
      }
    }
    this.deferredQueue = remaining;
    return spawned;
  }

  private trySpawnImmediate(
    req: DeferredSpawnRequest,
    simTime: number,
    physics: PhysicsEngine,
    isValidSpawnPosition: (x: number, y: number, radius: number) => boolean
  ): boolean {
    const candidateOffsets = [
      { dx: 0, dy: 0 },
      { dx: req.radius * 1.4, dy: 0 },
      { dx: -req.radius * 1.4, dy: 0 },
      { dx: 0, dy: req.radius * 1.4 },
      { dx: 0, dy: -req.radius * 1.4 },
      { dx: req.radius * 2.2, dy: req.radius * 1.2 },
      { dx: -req.radius * 2.2, dy: req.radius * 1.2 },
    ];

    for (const off of candidateOffsets) {
      const cx = req.preferredX + off.dx;
      const cy = req.preferredY + off.dy;
      if (!isValidSpawnPosition(cx, cy, req.radius)) continue;
      if (this.overlapsExistingBall(cx, cy, req.radius * 0.92)) continue;

      const { body, collider } = physics.createDynamicBall({
        x: cx,
        y: cy,
        vx: req.vx,
        vy: req.vy,
        radius: req.radius,
        restitution: 0.86,
        friction: 0.05,
      });

      const newBall: ManagedBall = {
        id: this.nextBallId++,
        body,
        collider,
        radius: req.radius,
        color: req.color,
        consumed: false,
        protectedCycleId: req.cycleId,
        spawnProtectionUntil: simTime + req.protectionDuration,
        gateHistory: new Map(),
      };
      this.balls.set(newBall.id, newBall);
      this.colliderToBallId.set(collider.handle, newBall.id);
      return true;
    }

    return false;
  }

  private overlapsExistingBall(x: number, y: number, minRadius: number): boolean {
    for (const b of this.balls.values()) {
      if (b.consumed) continue;
      const p = b.body.translation();
      const minDist = b.radius + minRadius;
      const dx = p.x - x;
      const dy = p.y - y;
      if (dx * dx + dy * dy < minDist * minDist * 0.85) {
        return true;
      }
    }
    return false;
  }
}
