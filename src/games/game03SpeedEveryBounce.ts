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
import { ARENA_CENTER_X, ARENA_CENTER_Y, MAX_SAFE_SPEED } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_03_METADATA: GameMetadata = {
  id: 'game-03-speed-bounce',
  number: 3,
  name: 'Speed Every Bounce',
  defaultHook: 'How Fast Can This Ball Become?',
  supportsBallSize: true,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Target Speed (km/h)',
  defaultTargetQuantity: 135,
  minTargetQuantity: 80,
  maxTargetQuantity: 160,
  targetQuantityStep: 5,
  defaultDurationSeconds: 34,
};

/**
 * GAME 03 — Speed Every Bounce
 *
 * Starts with a dynamic ball moving at moderate speed inside a closed circular arena.
 * Each valid deduplicated wall collision multiplies its post-bounce velocity magnitude
 * by a fixed percentage while strictly preserving the natural reflected direction.
 * Uses high-substep CCD (`maxCcdSubsteps = 8`) and safe ceiling clamping.
 */
export class SpeedEveryBounceGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.35;
  private readonly ring: PhysicalRingHandle;
  private readonly ringHandles = new Set<number>();
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private readonly targetSpeedMs: number;
  private readonly targetSpeedKmh: number;
  private readonly boostMultiplier: number;
  private pendingSpeedBoost = false;
  private peakSpeedMs = 0;

  constructor(config: SimulationConfig) {
    super(GAME_03_METADATA, config, { gravityY: 9.81, maxCcdSubsteps: 8 });

    this.ballRadius = 0.24 * config.ballSizeMultiplier;
    this.targetSpeedKmh = Math.max(70, Math.min(162, Math.round(config.targetQuantity || 135)));
    this.targetSpeedMs = this.targetSpeedKmh / 3.6;
    this.boostMultiplier = this.rng.range(1.036, 1.048);

    this.ring = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.22,
      restitution: 1.0,
      friction: 0.0,
    });
    this.ring.colliderHandles.forEach((h) => this.ringHandles.add(h));

    const startSpeed = this.rng.range(5.2, 6.4);
    const angle = this.rng.range(-Math.PI * 0.8, -Math.PI * 0.2);

    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + this.rng.range(-1.2, 1.2),
      y: ARENA_CENTER_Y - 0.8,
      radius: this.ballRadius,
      vx: Math.cos(angle) * startSpeed,
      vy: Math.sin(angle) * startSpeed,
      restitution: 1.0,
      friction: 0.0,
      linearDamping: 0.0,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
    this.peakSpeedMs = startSpeed;
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    if (!this.ringHandles.has(other)) return;

    if (!this.deduplicator.canRegisterImpact(this.ballCollider.handle, -3001, simTime, 0.032)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.5) return;

    this.pendingSpeedBoost = true;

    const ratio = Math.min(1, this.peakSpeedMs / this.targetSpeedMs);
    this.emitEvent({
      type: 'bounce',
      intensity: Math.min(1, 0.25 + ratio * 0.72),
      pitchSemitoneOffset: ratio * 15,
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(): void {
    if (this.pendingSpeedBoost) {
      this.pendingSpeedBoost = false;
      const lv = this.ballBody.linvel();
      const speed = Math.hypot(lv.x, lv.y);
      if (speed > 1e-5) {
        // Strictly preserve natural reflected velocity unit vector!
        const nextSpeed = Math.min(MAX_SAFE_SPEED, speed * this.boostMultiplier);
        const scale = nextSpeed / speed;
        this.ballBody.setLinvel({ x: lv.x * scale, y: lv.y * scale }, true);
      }
    }

    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.ballRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      restitution: 1.0,
    });

    PhysicsEngine.clampBodySpeed(this.ballBody, MAX_SAFE_SPEED);

    const lv = this.ballBody.linvel();
    const currSpeed = Math.hypot(lv.x, lv.y);
    if (currSpeed > this.peakSpeedMs) {
      this.peakSpeedMs = currSpeed;
    }

    this.timeline.setCompletedStages(Math.floor((this.peakSpeedMs / this.targetSpeedMs) * 10));

    if (currSpeed >= this.targetSpeedMs) {
      const hitKmh = Math.round(currSpeed * 3.6);
      this.finishSuccess(`Reached ${hitKmh} km/h!`, this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    const peakKmh = Math.round(this.peakSpeedMs * 3.6);
    this.finishFailure(`Time Up — Peak Speed ${peakKmh} / ${this.targetSpeedKmh} km/h`);
  }

  getRenderState(): RenderFrameState {
    const pos = this.ballBody.translation();
    const lv = this.ballBody.linvel();
    const currKmh = Math.round(Math.hypot(lv.x, lv.y) * 3.6);

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Speed: ${currKmh} / ${this.targetSpeedKmh} km/h`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.ring, 'THEME_WALL'),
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
