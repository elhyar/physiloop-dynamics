import RAPIER from '@dimforge/rapier2d-compat';
import {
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

export const GAME_02_METADATA: GameMetadata = {
  id: 'game-02-grow-bounce',
  number: 2,
  name: 'Grow Every Bounce',
  defaultHook: 'How Big Can This Ball Get?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 34,
};

/**
 * GAME 02 — Grow Every Bounce
 *
 * Starts with one small bouncing ball inside a closed solid circular arena.
 * Every valid deduplicated wall impact slightly increases its physical radius and mass,
 * rebuilding its Rapier collider with safe radial geometry validation so growth never penetrates walls.
 */
export class GrowEveryBounceGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.35;
  private readonly targetFillRatio = 0.84;
  private readonly targetRadius: number;
  private readonly growthStep: number;
  private readonly ring: PhysicalRingHandle;
  private readonly ringHandles = new Set<number>();
  private readonly ballBody: RAPIER.RigidBody;
  private ballCollider: RAPIER.Collider;
  private currentBallRadius: number;
  private pendingGrowth = 0;
  private bounceCount = 0;

  constructor(config: SimulationConfig) {
    super(GAME_02_METADATA, config, { gravityY: 10.2 });

    this.currentBallRadius = 0.16 * config.ballSizeMultiplier;
    this.targetRadius = this.arenaRadius * this.targetFillRatio;
    this.growthStep = this.rng.range(0.048, 0.062);

    this.ring = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.2,
      restitution: 1.0,
      friction: 0.01,
    });
    this.ring.colliderHandles.forEach((h) => this.ringHandles.add(h));

    const angle = this.rng.range(-Math.PI * 0.85, -Math.PI * 0.15);
    const speed = this.rng.range(8.5, 11.2);
    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + this.rng.range(-1.4, 1.4),
      y: ARENA_CENTER_Y - 1.5,
      radius: this.currentBallRadius,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      restitution: 1.0,
      friction: 0.01,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    if (!this.ringHandles.has(other)) return;

    if (!this.deduplicator.canRegisterImpact(this.ballBody.handle, -2001, simTime, 0.048)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.4) return;

    this.bounceCount += 1;
    this.pendingGrowth += this.growthStep;

    const ratio = this.currentBallRadius / this.targetRadius;
    this.emitEvent({
      type: 'bounce',
      intensity: Math.min(1, 0.35 + ratio * 0.55),
      pitchSemitoneOffset: 8 - ratio * 14, // Pitch deepens naturally as ball grows heavier!
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(): void {
    if (this.pendingGrowth > 0 && this.currentBallRadius < this.targetRadius) {
      const nextRadius = Math.min(this.targetRadius, this.currentBallRadius + this.pendingGrowth);
      this.pendingGrowth = 0;

      // Safe geometry validation: ensure new radius does not penetrate closed arena wall
      const pos = this.ballBody.translation();
      const dx = pos.x - ARENA_CENTER_X;
      const dy = pos.y - ARENA_CENTER_Y;
      const dist = Math.hypot(dx, dy);
      const maxDist = this.arenaRadius - nextRadius - 0.008;

      if (maxDist > 0) {
        if (dist > maxDist && dist > 1e-6) {
          this.ballBody.setTranslation(
            {
              x: ARENA_CENTER_X + (dx / dist) * maxDist,
              y: ARENA_CENTER_Y + (dy / dist) * maxDist,
            },
            true
          );
        }

        // Replace collider with updated physical radius
        this.physics.world.removeCollider(this.ballCollider, false);
        const colDesc = RAPIER.ColliderDesc.ball(nextRadius)
          .setRestitution(1.0)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
          .setFriction(0.01)
          .setDensity(1.0)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
        this.ballCollider = this.physics.world.createCollider(colDesc, this.ballBody);
        this.currentBallRadius = nextRadius;
      }
    }

    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.currentBallRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      restitution: 1.0,
    });

    PhysicsEngine.clampBodySpeed(this.ballBody, 28);

    const fillPct = Math.round((this.currentBallRadius / this.arenaRadius) * 100);
    this.timeline.setCompletedStages(Math.floor(fillPct / 10));

    if (this.currentBallRadius >= this.targetRadius - 1e-3) {
      this.finishSuccess(`Maximum Size Reached (${this.bounceCount} Bounces)!`, this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    const pct = Math.round((this.currentBallRadius / this.arenaRadius) * 100);
    this.finishFailure(`Time Up — Reached ${pct}% Arena Size`);
  }

  getRenderState(): RenderFrameState {
    const pos = this.ballBody.translation();
    const pct = Math.round((this.currentBallRadius / this.arenaRadius) * 100);
    const targetPct = Math.round(this.targetFillRatio * 100);

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Size: ${pct}% / ${targetPct}%`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.ring, 'THEME_WALL'),
      boxes: [],
      segments: [],
      circles: [
        {
          x: pos.x,
          y: pos.y,
          radius: this.currentBallRadius,
          fill: this.config.ballColor,
          rotation: this.ballBody.rotation(),
        },
      ],
      labels: [],
    };
  }
}
