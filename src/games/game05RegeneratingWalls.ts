import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import { GameMetadata, RenderArc, RenderFrameState, SimulationConfig } from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_05_METADATA: GameMetadata = {
  id: 'game-05-regenerating-walls',
  number: 5,
  name: 'Regenerating Walls',
  defaultHook: 'Can One Ball Break Walls That Regrow?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 38,
};

interface RegrowSegment {
  ringIndex: number;
  segIndex: number;
  innerRadius: number;
  thickness: number;
  localStart: number;
  localEnd: number;
  maxHp: number;
  hp: number;
  colliderHandle: number | null;
  destroyedAt: number | null;
  regrowDelay: number;
}

/**
 * GAME 05 — Regenerating Walls
 *
 * Three concentric rotating internal rings built of individual destructible physical segments,
 * enclosed inside an intact outer safety boundary.
 * Valid impacts reduce segment HP; destroyed segments regenerate after an explicit visible delay,
 * waiting safely if the ball currently occupies that segment's space.
 * The ball has zero knowledge of broken openings and escapes only by physically passing outside all 3 internal rings.
 */
export class RegeneratingWallsGame extends BaseGameSimulation {
  private readonly outerSafetyRing: PhysicalRingHandle;
  private readonly ringBodies: RAPIER.RigidBody[] = [];
  private readonly ringRadii = [1.32, 2.05, 2.78, 3.52];
  private readonly ringThickness = 0.16;
  private readonly segments: RegrowSegment[] = [];
  private readonly colliderToSegment = new Map<number, RegrowSegment>();
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private readonly regrowDelay: number;
  private maxClearedRingCount = 0;

  constructor(config: SimulationConfig) {
    super(GAME_05_METADATA, config, { gravityY: 9.81 });

    this.ballRadius = 0.22 * config.ballSizeMultiplier;
    this.regrowDelay = this.rng.range(4.2, 5.6);

    // Intact outer safety boundary at radius 4.45m
    this.outerSafetyRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: 4.45,
      thickness: 0.16,
      restitution: 0.94,
    });

    const segCounts = [10, 14, 18, 22];
    for (let rIdx = 0; rIdx < this.ringRadii.length; rIdx++) {
      const omega = (rIdx % 2 === 0 ? 1 : -1) * this.rng.range(0.55, 1.05);
      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicVelocityBased()
          .setTranslation(ARENA_CENTER_X, ARENA_CENTER_Y)
          .setRotation(this.rng.range(0, Math.PI * 2))
          .setAngvel(omega)
      );
      this.ringBodies.push(rb);

      const nSeg = segCounts[rIdx];
      const step = (Math.PI * 2) / nSeg;
      const maxHp = rIdx >= 1 ? 2 : 1;

      for (let s = 0; s < nSeg; s++) {
        const seg: RegrowSegment = {
          ringIndex: rIdx,
          segIndex: s,
          innerRadius: this.ringRadii[rIdx],
          thickness: this.ringThickness,
          localStart: s * step + 0.015,
          localEnd: (s + 1) * step - 0.015,
          maxHp,
          hp: maxHp,
          colliderHandle: null,
          destroyedAt: null,
          regrowDelay: this.regrowDelay,
        };
        this.attachSegmentCollider(seg);
        this.segments.push(seg);
      }
    }

    // Spawn ball inside innermost ring with energetic physical velocity
    const launchAngle = this.rng.range(0, Math.PI * 2);
    const launchSpeed = this.rng.range(8.8, 11.2);
    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + this.rng.range(-0.35, 0.35),
      y: ARENA_CENTER_Y + this.rng.range(-0.35, 0.35),
      radius: this.ballRadius,
      vx: Math.cos(launchAngle) * launchSpeed,
      vy: Math.sin(launchAngle) * launchSpeed,
      restitution: 0.99,
      friction: 0.02,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  private attachSegmentCollider(seg: RegrowSegment): void {
    const rb = this.ringBodies[seg.ringIndex];
    const a0 = seg.localStart;
    const a1 = seg.localEnd;
    const mid = (a0 + a1) * 0.5;
    const rIn = seg.innerRadius;
    const rOut = seg.innerRadius + seg.thickness;

    const vertices = new Float32Array([
      Math.cos(a0) * rIn,
      Math.sin(a0) * rIn,
      Math.cos(mid) * rIn,
      Math.sin(mid) * rIn,
      Math.cos(a1) * rIn,
      Math.sin(a1) * rIn,
      Math.cos(a1) * rOut,
      Math.sin(a1) * rOut,
      Math.cos(mid) * rOut,
      Math.sin(mid) * rOut,
      Math.cos(a0) * rOut,
      Math.sin(a0) * rOut,
    ]);

    const desc = RAPIER.ColliderDesc.convexHull(vertices);
    if (!desc) return;
    desc
      .setRestitution(0.99)
      .setFriction(0.02)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

    const col = this.physics.world.createCollider(desc, rb);
    seg.colliderHandle = col.handle;
    this.colliderToSegment.set(col.handle, seg);
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBallA = h1 === this.ballCollider.handle;
    const isBallB = h2 === this.ballCollider.handle;
    if (!isBallA && !isBallB) return;

    const other = isBallA ? h2 : h1;
    const seg = this.colliderToSegment.get(other);

    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.04)) return;
    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.6) return;

    if (seg && seg.hp > 0) {
      seg.hp -= 1;
      if (seg.hp <= 0 && seg.colliderHandle !== null) {
        this.colliderToSegment.delete(seg.colliderHandle);
        this.physics.queueRemoveCollider(seg.colliderHandle);
        seg.colliderHandle = null;
        seg.destroyedAt = simTime;
        this.emitEvent({
          type: 'block_destroy',
          intensity: Math.min(1, 0.45 + relSpeed / 16),
          pitchSemitoneOffset: seg.ringIndex * 3,
          meaningful: true,
          countAsCollision: true,
        });
      } else {
        this.emitEvent({
          type: 'bounce',
          intensity: Math.min(1, 0.35 + relSpeed / 18),
          pitchSemitoneOffset: seg.ringIndex * 2,
          meaningful: true,
          countAsCollision: true,
        });
      }
    } else {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(1, 0.25 + relSpeed / 20),
        meaningful: false,
        countAsCollision: true,
      });
    }
  }

  private doesSegmentOverlapBall(seg: RegrowSegment): boolean {
    const pos = this.ballBody.translation();
    const dx = pos.x - ARENA_CENTER_X;
    const dy = pos.y - ARENA_CENTER_Y;
    const dist = Math.hypot(dx, dy);

    const rMin = seg.innerRadius - this.ballRadius - 0.06;
    const rMax = seg.innerRadius + seg.thickness + this.ballRadius + 0.06;
    if (dist < rMin || dist > rMax) return false;

    const rot = this.ringBodies[seg.ringIndex].rotation();
    const worldAngle = Math.atan2(dy, dx);
    let local = (worldAngle - rot) % (Math.PI * 2);
    if (local < 0) local += Math.PI * 2;
    const margin = Math.asin(Math.min(0.95, (this.ballRadius + 0.06) / Math.max(dist, 0.3)));
    return local >= seg.localStart - margin && local <= seg.localEnd + margin;
  }

  protected onAfterSubstep(simTime: number): void {
    // Regrow destroyed segments after explicit delay ONLY when clear of the ball
    for (const seg of this.segments) {
      if (seg.destroyedAt !== null && simTime - seg.destroyedAt >= seg.regrowDelay) {
        if (!this.doesSegmentOverlapBall(seg)) {
          seg.hp = seg.maxHp;
          seg.destroyedAt = null;
          this.attachSegmentCollider(seg);
          this.emitEvent({
            type: 'mechanical_click',
            intensity: 0.35,
            pitchSemitoneOffset: 4,
            meaningful: false,
          });
        }
      }
    }

    // Outer safety boundary protection
    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.ballRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.outerSafetyRing.innerRadius,
      restitution: 0.94,
    });

    PhysicsEngine.clampBodySpeed(this.ballBody, 28);

    // Check genuine radial escape outside outermost regenerating ring
    const pos = this.ballBody.translation();
    const dist = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y);

    let cleared = 0;
    for (let i = 0; i < this.ringRadii.length; i++) {
      if (dist - this.ballRadius > this.ringRadii[i] + this.ringThickness) {
        cleared = i + 1;
      }
    }
    if (cleared > this.maxClearedRingCount) {
      this.maxClearedRingCount = cleared;
      this.timeline.setCompletedStages(cleared);
      if (cleared < 3) {
        this.emitEvent({ type: 'stage_complete', intensity: 0.65, meaningful: true });
      }
    }

    if (cleared >= this.ringRadii.length) {
      this.finishSuccess(`Escaped All ${this.ringRadii.length} Regenerating Rings!`, this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    this.finishFailure('Walls Regrew — Escape Failed!');
  }

  getRenderState(): RenderFrameState {
    const arcs: RenderArc[] = [
      ...ringToRenderArcs(this.outerSafetyRing, 'THEME_MUTED', 0.45),
    ];

    for (const seg of this.segments) {
      const rot = this.ringBodies[seg.ringIndex].rotation();
      const midR = seg.innerRadius + seg.thickness * 0.5;
      if (seg.hp > 0) {
        const damaged = seg.hp < seg.maxHp;
        arcs.push({
          x: ARENA_CENTER_X,
          y: ARENA_CENTER_Y,
          radius: midR,
          thickness: seg.thickness,
          startAngle: seg.localStart + rot,
          endAngle: seg.localEnd + rot,
          stroke: damaged ? '#FBBF24' : 'THEME_WALL',
          opacity: damaged ? 0.8 : 1.0,
        });
      } else if (seg.destroyedAt !== null) {
        // Subtle regrow ghost indicator showing explicit regeneration progress
        const progress = Math.min(1, (this.physics.time - seg.destroyedAt) / seg.regrowDelay);
        if (progress > 0.65) {
          arcs.push({
            x: ARENA_CENTER_X,
            y: ARENA_CENTER_Y,
            radius: midR,
            thickness: seg.thickness * 0.45,
            startAngle: seg.localStart + rot,
            endAngle: seg.localEnd + rot,
            stroke: 'THEME_MUTED',
            opacity: (progress - 0.65) * 1.4,
          });
        }
      }
    }

    const pos = this.ballBody.translation();
    const posDist = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y);
    let currentEscaped = 0;
    for (let i = 0; i < this.ringRadii.length; i++) {
      if (posDist - this.ballRadius > this.ringRadii[i] + this.ringThickness) currentEscaped = i + 1;
    }

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Rings Cleared: ${currentEscaped} / ${this.ringRadii.length}`,
      result: this.result,
      polygons: [],
      arcs,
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
