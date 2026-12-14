import RAPIER from '@dimforge/rapier2d-compat';
import {
  attachRingWedges,
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import { GameMetadata, RenderFrameState, SimulationConfig } from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_01_METADATA: GameMetadata = {
  id: 'game-01-shrink-bounce',
  number: 1,
  name: 'Shrink Every Bounce',
  defaultHook: 'Every Bounce Makes the Arena Smaller!',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 34,
};

/**
 * GAME 01 — Shrink Every Bounce
 *
 * One dynamic ball bounces under real gravity inside a closed solid circular arena.
 * Every valid deduplicated ball-wall collision reduces the arena's inner radius,
 * rebuilding both the Rapier physical ring colliders and the visible ring geometry,
 * while resolving relative inward wall velocity and never shrinking through the ball.
 */
export class ShrinkEveryBounceGame extends BaseGameSimulation {
  private readonly initialRadius = 4.35;
  private currentInnerRadius: number;
  private readonly wallThickness = 0.20;
  private readonly minInnerRadius: number;
  private readonly shrinkStep: number;
  private readonly ballRadius: number;
  private ring: PhysicalRingHandle;
  private ballBody: RAPIER.RigidBody;
  private ballCollider: RAPIER.Collider;
  private ringColliderSet = new Set<number>();
  private bounceCount = 0;
  private pendingShrinkAmount = 0;

  constructor(config: SimulationConfig) {
    super(GAME_01_METADATA, config, { gravityY: 10.4 });

    this.ballRadius = 0.28 * config.ballSizeMultiplier;
    this.currentInnerRadius = this.initialRadius;
    this.minInnerRadius = Math.max(this.ballRadius * 2.25, 0.78);
    // Variation alters shrink step and initial launch dynamics meaningfully (tuned for ~22-30s duration)
    this.shrinkStep = this.rng.range(0.044, 0.054);

    this.ring = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.currentInnerRadius,
      thickness: this.wallThickness,
      restitution: 1.0,
      friction: 0.005,
    });
    this.ring.colliderHandles.forEach((h) => this.ringColliderSet.add(h));

    const spawnAngle = this.rng.range(-Math.PI * 0.82, -Math.PI * 0.18);
    const spawnDist = this.rng.range(1.1, 2.4);
    const launchSpeed = this.rng.range(7.8, 10.6);
    const launchAngle = spawnAngle + this.rng.sign() * this.rng.range(0.9, 1.45);

    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + Math.cos(spawnAngle) * spawnDist,
      y: ARENA_CENTER_Y + Math.sin(spawnAngle) * spawnDist,
      radius: this.ballRadius,
      vx: Math.cos(launchAngle) * launchSpeed,
      vy: Math.sin(launchAngle) * launchSpeed,
      angvel: this.rng.range(-4, 4),
      restitution: 1.0,
      friction: 0.005,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBallA = h1 === this.ballCollider.handle;
    const isBallB = h2 === this.ballCollider.handle;
    if (!isBallA && !isBallB) return;

    const other = isBallA ? h2 : h1;
    if (!this.ringColliderSet.has(other)) return;

    // Deduplicate wall impact across neighboring arc wedges
    if (!this.deduplicator.canRegisterImpact(this.ballCollider.handle, -1001, simTime, 0.045)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.45) return;

    this.bounceCount += 1;
    this.pendingShrinkAmount += this.shrinkStep;

    const shrinkProgress =
      1 - (this.currentInnerRadius - this.minInnerRadius) / (this.initialRadius - this.minInnerRadius);

    this.emitEvent({
      type: 'bounce',
      intensity: Math.min(1, 0.28 + relSpeed / 18),
      pitchSemitoneOffset: shrinkProgress * 12,
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(_simTime: number, dt: number): void {
    let inwardWallSpeed = 0;

    if (this.pendingShrinkAmount > 0 && this.currentInnerRadius > this.minInnerRadius) {
      const pos = this.ballBody.translation();
      const ballDist = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y);

      // Never shrink the arena through the ball: clamp to ball's physical clearance
      const safeFloor = Math.max(this.minInnerRadius, ballDist + this.ballRadius + 0.008);
      const targetRadius = Math.max(safeFloor, this.currentInnerRadius - this.pendingShrinkAmount);
      const actualDelta = this.currentInnerRadius - targetRadius;

      if (actualDelta > 1e-4) {
        this.currentInnerRadius = targetRadius;
        inwardWallSpeed = Math.min(6.0, actualDelta / Math.max(dt, 1 / 120) * 0.22);
        this.rebuildRingGeometry();
        this.pendingShrinkAmount = Math.max(0, this.pendingShrinkAmount - actualDelta);
      }
    }

    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.ballRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.currentInnerRadius,
      restitution: 1.0,
      inwardWallSpeed,
    });

    PhysicsEngine.clampBodySpeed(this.ballBody, 34);

    const pctRemaining = Math.round((this.currentInnerRadius / this.initialRadius) * 100);
    this.timeline.setCompletedStages(Math.floor((100 - pctRemaining) / 10));

    if (this.currentInnerRadius <= this.minInnerRadius + 0.015) {
      this.finishSuccess(`Minimum Arena Reached (${this.bounceCount} Bounces)!`, this.config.ballColor);
    }
  }

  private rebuildRingGeometry(): void {
    for (const ch of this.ring.colliderHandles) {
      const col = this.physics.world.getCollider(ch);
      if (col) this.physics.world.removeCollider(col, false);
    }
    this.ringColliderSet.clear();

    const newHandles = attachRingWedges({
      world: this.physics.world,
      body: this.ring.body,
      innerRadius: this.currentInnerRadius,
      thickness: this.wallThickness,
      segmentCount: 90,
      restitution: 1.0,
      friction: 0.005,
    });
    this.ring.innerRadius = this.currentInnerRadius;
    this.ring.outerRadius = this.currentInnerRadius + this.wallThickness;
    this.ring.colliderHandles = newHandles;
    newHandles.forEach((h) => this.ringColliderSet.add(h));
  }

  protected onTimeExpired(): void {
    const pct = Math.round((this.currentInnerRadius / this.initialRadius) * 100);
    this.finishFailure(`Time Up — Arena Shrunk to ${pct}%`);
  }

  getRenderState(): RenderFrameState {
    const pos = this.ballBody.translation();
    const pct = Math.max(
      Math.round((this.minInnerRadius / this.initialRadius) * 100),
      Math.round((this.currentInnerRadius / this.initialRadius) * 100)
    );

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Arena Size: ${pct}%`,
      result: this.result,
      polygons: [],
      arcs: [
        // Subtle initial reference ring outline
        {
          x: ARENA_CENTER_X,
          y: ARENA_CENTER_Y,
          radius: this.initialRadius + this.wallThickness * 0.5,
          thickness: 0.03,
          startAngle: 0,
          endAngle: Math.PI * 2,
          stroke: 'THEME_MUTED',
          opacity: 0.35,
        },
        ...ringToRenderArcs(this.ring, 'THEME_WALL'),
      ],
      boxes: [],
      segments: [],
      circles: [
        {
          x: pos.x,
          y: pos.y,
          radius: this.ballRadius,
          fill: this.config.ballColor,
          rotation: this.ballBody.rotation(),
        },
      ],
      labels: [],
    };
  }
}
