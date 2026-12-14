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
  RenderFrameState,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_17_METADATA: GameMetadata = {
  id: 'game-17-bounce-drawing',
  number: 17,
  name: 'Bounce Drawing',
  defaultHook: 'What Will This Ball Draw?',
  supportsBallSize: true,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Target Bounces',
  defaultTargetQuantity: 110,
  minTargetQuantity: 40,
  maxTargetQuantity: 220,
  targetQuantityStep: 10,
  defaultDurationSeconds: 36,
};

const ART_PALETTE = [
  '#22D3EE',
  '#38BDF8',
  '#818CF8',
  '#F472B6',
  '#FB7185',
  '#FBBF24',
  '#34D399',
];

/**
 * GAME 17 — Bounce Drawing
 *
 * One dynamic ball moves under real gravity inside a physical geometric arena
 * (variations select circular, pentagonal, hexagonal, heptagonal, or octagonal solid walls).
 * Records the genuine physical trajectory at every substep and shifts stroke color on every
 * real wall collision. Never guides the ball toward a planned image.
 */
export class BounceDrawingGame extends BaseGameSimulation {
  private readonly useCircleArena: boolean;
  private readonly circleRing: PhysicalRingHandle | null = null;
  private readonly polygonWallSegments: RenderSegment[] = [];
  private readonly wallHandles = new Set<number>();
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private readonly targetBounces: number;
  private readonly trailSegments: RenderSegment[] = [];
  private lastRecordedPos: { x: number; y: number };
  private bounceCount = 0;
  private colorIndex = 0;

  constructor(config: SimulationConfig) {
    super(GAME_17_METADATA, config, { gravityY: 9.81 });

    this.ballRadius = 0.21 * config.ballSizeMultiplier;
    this.targetBounces = Math.max(30, Math.round(config.targetQuantity || 110));

    // Meaningful geometric variation: circle, pentagon, hexagon, heptagon, or octagon
    const shapeSides = this.rng.pick([0, 5, 6, 7, 8]); // 0 = circle
    this.useCircleArena = shapeSides === 0;
    const arenaRadius = 4.35;

    if (this.useCircleArena) {
      this.circleRing = createPhysicalRing({
        world: this.physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: arenaRadius,
        thickness: 0.18,
        restitution: 1.0,
        friction: 0.0,
      });
      this.circleRing.colliderHandles.forEach((h) => this.wallHandles.add(h));
    } else {
      const rotOffset = this.rng.range(0, Math.PI * 2);
      const vertices: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < shapeSides; i++) {
        const a = rotOffset + (i * Math.PI * 2) / shapeSides;
        vertices.push({
          x: ARENA_CENTER_X + Math.cos(a) * arenaRadius,
          y: ARENA_CENTER_Y + Math.sin(a) * arenaRadius,
        });
      }

      for (let i = 0; i < shapeSides; i++) {
        const p1 = vertices[i];
        const p2 = vertices[(i + 1) % shapeSides];
        const cx = (p1.x + p2.x) * 0.5;
        const cy = (p1.y + p2.y) * 0.5;
        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);

        const rb = this.physics.world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle)
        );
        const col = this.physics.world.createCollider(
          RAPIER.ColliderDesc.cuboid(len * 0.5 + 0.08, 0.12)
            .setRestitution(1.0)
            .setFriction(0.0)
            .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
          rb
        );
        this.wallHandles.add(col.handle);
        this.polygonWallSegments.push({
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          stroke: 'THEME_WALL',
          lineWidthPx: 18,
        });
      }
    }

    const startX = ARENA_CENTER_X + this.rng.range(-1.8, 1.8);
    const startY = ARENA_CENTER_Y + this.rng.range(-2.1, -0.4);
    const launchSpeed = this.rng.range(10.5, 13.8);
    const launchAngle = this.rng.range(-Math.PI * 0.85, -Math.PI * 0.15);

    const created = this.physics.createDynamicBall({
      x: startX,
      y: startY,
      radius: this.ballRadius,
      vx: Math.cos(launchAngle) * launchSpeed,
      vy: Math.sin(launchAngle) * launchSpeed,
      restitution: 1.0,
      friction: 0.0,
      linearDamping: 0.0,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
    this.lastRecordedPos = { x: startX, y: startY };
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    if (!this.wallHandles.has(other)) return;

    if (!this.deduplicator.canRegisterImpact(this.ballCollider.handle, -1700, simTime, 0.035)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.5) return;

    this.bounceCount += 1;
    this.colorIndex = (this.colorIndex + 1) % ART_PALETTE.length;

    const scaleNotes = [60, 62, 64, 67, 69, 72, 74, 76];
    this.emitEvent({
      type: 'musical_note',
      intensity: Math.min(0.75, 0.3 + relSpeed / 22),
      midiNote: scaleNotes[this.bounceCount % scaleNotes.length],
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(): void {
    if (this.useCircleArena && this.circleRing) {
      enforceCircularContainment({
        body: this.ballBody,
        ballRadius: this.ballRadius,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: this.circleRing.innerRadius,
        restitution: 1.0,
      });
    }

    PhysicsEngine.clampBodySpeed(this.ballBody, 26);

    const p = this.ballBody.translation();
    const distMoved = Math.hypot(p.x - this.lastRecordedPos.x, p.y - this.lastRecordedPos.y);
    if (distMoved >= 0.045) {
      this.trailSegments.push({
        x1: this.lastRecordedPos.x,
        y1: this.lastRecordedPos.y,
        x2: p.x,
        y2: p.y,
        stroke: ART_PALETTE[this.colorIndex],
        lineWidthPx: 4.5,
        opacity: 0.85,
      });
      this.lastRecordedPos = { x: p.x, y: p.y };
    }

    this.timeline.setCompletedStages(Math.floor(this.bounceCount / 15));

    if (this.bounceCount >= this.targetBounces) {
      this.finishComplete(`Artwork Complete (${this.bounceCount} Bounces)!`, ART_PALETTE[this.colorIndex]);
    }
  }

  protected onTimeExpired(): void {
    this.finishComplete(`Drawing Finished (${this.bounceCount} Bounces)`, ART_PALETTE[this.colorIndex]);
  }

  getRenderState(): RenderFrameState {
    const pos = this.ballBody.translation();
    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Bounces: ${this.bounceCount} / ${this.targetBounces}`,
      result: this.result,
      backgroundLines: this.trailSegments,
      polygons: [],
      arcs: this.circleRing ? ringToRenderArcs(this.circleRing, 'THEME_WALL') : [],
      boxes: [],
      segments: this.polygonWallSegments,
      circles: [
        {
          x: pos.x,
          y: pos.y,
          radius: this.ballRadius,
          fill: ART_PALETTE[this.colorIndex],
        },
      ],
      labels: [],
    };
  }
}
