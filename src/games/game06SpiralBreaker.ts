import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import {
  GameMetadata,
  RenderBox,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_06_METADATA: GameMetadata = {
  id: 'game-06-spiral-breaker',
  number: 6,
  name: 'Spiral Breaker',
  defaultHook: 'Can the Ball Destroy the Entire Spiral?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 38,
};

interface SpiralSegment {
  id: number;
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  rotation: number;
  bodyHandle: number;
  colliderHandle: number;
  destroyed: boolean;
  color: string;
}

interface VisualShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  color: string;
}

/**
 * GAME 06 — Spiral Breaker
 *
 * An Archimedean spiral wall composed of individual physical rigid-body segments inside
 * a closed outer arena. The ball bounces purely via physics and destroys spiral segments
 * on genuine collision, spawning brief visual fracture chips and tracking exact remaining segments.
 */
export class SpiralBreakerGame extends BaseGameSimulation {
  private readonly outerRing: PhysicalRingHandle;
  private readonly spiralSegments: SpiralSegment[] = [];
  private readonly colliderToSpiral = new Map<number, SpiralSegment>();
  private readonly shards: VisualShard[] = [];
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private remainingCount = 0;
  private readonly totalCount: number;

  constructor(config: SimulationConfig) {
    super(GAME_06_METADATA, config, { gravityY: 9.81 });

    this.ballRadius = 0.23 * config.ballSizeMultiplier;

    this.outerRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: 4.42,
      thickness: 0.2,
      restitution: 1.0,
      friction: 0.01,
    });

    // Build Archimedean spiral from r=0.85m out to r=3.75m across ~2.5 turns
    const turns = this.rng.range(2.25, 2.75);
    const thetaMax = turns * Math.PI * 2;
    const angleOffset = this.rng.range(0, Math.PI * 2);
    const rStart = 0.85;
    const rEnd = 3.75;
    const bCoeff = (rEnd - rStart) / thetaMax;

    // Step along arc length ~0.44m per segment
    let theta = 0.25;
    let idCounter = 1;
    const segColors = ['#E2E8F0', '#CBD5E1', '#94A3B8'];

    while (theta < thetaMax) {
      const r = rStart + bCoeff * theta;
      const dTheta = Math.min(0.36, 0.43 / Math.max(0.7, r));
      const midTheta = theta + dTheta * 0.5;
      const midR = rStart + bCoeff * midTheta;

      const x0 = ARENA_CENTER_X + Math.cos(theta + angleOffset) * r;
      const y0 = ARENA_CENTER_Y + Math.sin(theta + angleOffset) * r;
      const r1 = rStart + bCoeff * (theta + dTheta);
      const x1 = ARENA_CENTER_X + Math.cos(theta + dTheta + angleOffset) * r1;
      const y1 = ARENA_CENTER_Y + Math.sin(theta + dTheta + angleOffset) * r1;

      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      const rot = Math.atan2(y1 - y0, x1 - x0);

      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(rot)
      );
      const halfW = segLen * 0.47;
      const halfH = 0.075;
      const col = this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(halfW, halfH)
          .setRestitution(1.0)
          .setFriction(0.01)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        rb
      );

      const seg: SpiralSegment = {
        id: idCounter++,
        x: cx,
        y: cy,
        halfW,
        halfH,
        rotation: rot,
        bodyHandle: rb.handle,
        colliderHandle: col.handle,
        destroyed: false,
        color: segColors[Math.floor((midR / rEnd) * segColors.length) % segColors.length],
      };
      this.spiralSegments.push(seg);
      this.colliderToSpiral.set(col.handle, seg);

      theta += dTheta;
    }

    this.totalCount = this.spiralSegments.length;
    this.remainingCount = this.totalCount;

    // Launch ball from outer corridor or center based on seed
    const spawnOuter = this.rng.next() < 0.5;
    const spawnDist = spawnOuter ? 4.0 : 0.25;
    const spawnAng = this.rng.range(0, Math.PI * 2);
    const launchSpeed = this.rng.range(10.8, 13.4);
    const launchDir = spawnAng + Math.PI * 0.5 + this.rng.range(-0.35, 0.35);

    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + Math.cos(spawnAng) * spawnDist,
      y: ARENA_CENTER_Y + Math.sin(spawnAng) * spawnDist,
      radius: this.ballRadius,
      vx: Math.cos(launchDir) * launchSpeed,
      vy: Math.sin(launchDir) * launchSpeed,
      restitution: 1.0,
      friction: 0.005,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    const seg = this.colliderToSpiral.get(other);
    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);

    if (seg && !seg.destroyed) {
      seg.destroyed = true;
      this.remainingCount -= 1;
      this.colliderToSpiral.delete(other);
      this.physics.queueRemoveRigidBody(seg.bodyHandle);

      // Spawn purely visual fracture chips (no physical interference with ball)
      for (let i = 0; i < 3; i++) {
        const a = seg.rotation + (i - 1) * 0.9;
        this.shards.push({
          x: seg.x,
          y: seg.y,
          vx: Math.cos(a) * (1.8 + i * 0.7),
          vy: Math.sin(a) * (1.8 + i * 0.7) - 1.2,
          rot: seg.rotation,
          vRot: (i - 1) * 6,
          life: 0,
          maxLife: 0.42,
          color: seg.color,
        });
      }

      const clearedRatio = 1 - this.remainingCount / Math.max(1, this.totalCount);
      this.emitEvent({
        type: 'block_destroy',
        intensity: Math.min(0.95, 0.35 + relSpeed / 18),
        pitchSemitoneOffset: clearedRatio * 12,
        meaningful: true,
        countAsCollision: true,
      });
    } else if (this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.04) && relSpeed > 0.8) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.6, relSpeed / 22),
        meaningful: false,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(_simTime: number, dt: number): void {
    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.ballRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.outerRing.innerRadius,
      restitution: 1.0,
    });

    // Keep ball energetic enough above stall speed without ever steering direction
    const lv = this.ballBody.linvel();
    const sp = Math.hypot(lv.x, lv.y);
    if (sp > 28) {
      PhysicsEngine.clampBodySpeed(this.ballBody, 28);
    }

    // Advance ephemeral visual fracture shards
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const sh = this.shards[i];
      sh.life += dt;
      if (sh.life >= sh.maxLife) {
        this.shards.splice(i, 1);
      } else {
        sh.vy += 9.81 * dt;
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        sh.rot += sh.vRot * dt;
      }
    }

    const cleared = this.totalCount - this.remainingCount;
    this.timeline.setCompletedStages(Math.floor((cleared / Math.max(1, this.totalCount)) * 10));

    if (this.remainingCount <= 0) {
      this.finishSuccess('Entire Spiral Destroyed!', this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    if (this.remainingCount <= 0) {
      this.finishSuccess('Entire Spiral Destroyed!', this.config.ballColor);
    } else {
      this.finishFailure(`${this.remainingCount} Spiral Segments Survived`);
    }
  }

  getRenderState(): RenderFrameState {
    const boxes: RenderBox[] = [];

    for (const seg of this.spiralSegments) {
      if (seg.destroyed) continue;
      boxes.push({
        x: seg.x,
        y: seg.y,
        halfW: seg.halfW,
        halfH: seg.halfH,
        rotation: seg.rotation,
        fill: seg.color,
      });
    }

    for (const sh of this.shards) {
      boxes.push({
        x: sh.x,
        y: sh.y,
        halfW: 0.09,
        halfH: 0.045,
        rotation: sh.rot,
        fill: sh.color,
        opacity: Math.max(0, 1 - sh.life / sh.maxLife),
      });
    }

    const pos = this.ballBody.translation();

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Spiral Left: ${this.remainingCount} / ${this.totalCount}`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.outerRing, 'THEME_WALL'),
      boxes,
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
