import RAPIER from '@dimforge/rapier2d-compat';
import {
  AngularOpening,
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  RingEscapeTracker,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderCircle,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_20_METADATA: GameMetadata = {
  id: 'game-20-hole-survival',
  number: 20,
  name: 'Hole Survival',
  defaultHook: 'Which Ball Will Be the Last Survivor?',
  supportsBallSize: false,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Competitors',
  defaultTargetQuantity: 10,
  minTargetQuantity: 6,
  maxTargetQuantity: 10,
  targetQuantityStep: 2,
  defaultDurationSeconds: 38,
};

const BALL_NAMES = [
  'Cyan',
  'Coral',
  'Amber',
  'Emerald',
  'Sky',
  'Orange',
  'Pink',
  'Lime',
  'Violet',
  'Crimson',
];

interface HoleCompetitor {
  id: number;
  name: string;
  color: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
  eliminated: boolean;
  removedOffscreen: boolean;
}

/**
 * GAME 20 — Hole Survival
 *
 * Multiple competing balls bounce naturally under real gravity inside a rotating circular
 * arena ring containing genuine physical openings.
 * A ball is eliminated ONLY after its complete collider passes outside the ring's outer radius
 * through an authorized opening. Never pulls or steers balls toward openings.
 */
export class HoleSurvivalGame extends BaseGameSimulation {
  private readonly ring: PhysicalRingHandle;
  private readonly escapeTracker = new RingEscapeTracker();
  private readonly competitors: HoleCompetitor[] = [];
  private readonly colliderToCompetitor = new Map<number, HoleCompetitor>();
  private readonly totalCompetitors: number;

  constructor(config: SimulationConfig) {
    super(GAME_20_METADATA, config, { gravityY: 9.81 });

    this.totalCompetitors = Math.max(4, Math.min(10, Math.round(config.targetQuantity || 10)));
    const ballRadius = 0.23;
    const innerRadius = 4.1;

    // 1 or 2 genuine moving physical openings wide enough for complete ball passage
    const numOpenings = this.rng.pick([1, 2]);
    const gapSpan = this.rng.range(0.46, 0.56);
    const openings: AngularOpening[] =
      numOpenings === 1
        ? [{ start: 0, end: gapSpan }]
        : [
            { start: 0, end: gapSpan * 0.88 },
            { start: Math.PI, end: Math.PI + gapSpan * 0.88 },
          ];

    const omega = this.rng.sign() * this.rng.range(1.15, 1.75);
    this.ring = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius,
      thickness: 0.22,
      initialRotation: this.rng.range(0, Math.PI * 2),
      angularVelocity: omega,
      openings,
      restitution: 0.98,
      friction: 0.02,
    });

    // Spawn competitors in a fair symmetric inner ring with shuffled color assignment
    const order = this.rng.shuffle(
      Array.from({ length: this.totalCompetitors }, (_, i) => i)
    );
    const spawnRingR = 1.65;
    const startSpeed = this.rng.range(7.8, 10.0);

    for (let slot = 0; slot < order.length; slot++) {
      const idx = order[slot];
      const theta = (slot * Math.PI * 2) / order.length;
      const sx = ARENA_CENTER_X + Math.cos(theta) * spawnRingR;
      const sy = ARENA_CENTER_Y + Math.sin(theta) * spawnRingR;
      const velAngle = theta + Math.PI * 0.62;

      const { body, collider } = this.physics.createDynamicBall({
        x: sx,
        y: sy,
        radius: ballRadius,
        vx: Math.cos(velAngle) * startSpeed,
        vy: Math.sin(velAngle) * startSpeed,
        density: 1.2,
        restitution: 0.98,
        friction: 0.02,
      });

      const comp: HoleCompetitor = {
        id: idx + 1,
        name: BALL_NAMES[idx],
        color: COMPETITOR_PALETTE[idx % COMPETITOR_PALETTE.length],
        body,
        collider,
        radius: ballRadius,
        eliminated: false,
        removedOffscreen: false,
      };
      this.competitors.push(comp);
      this.colliderToCompetitor.set(collider.handle, comp);
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const c = this.colliderToCompetitor.get(h1) ?? this.colliderToCompetitor.get(h2);
    if (!c || c.eliminated) return;
    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.055)) return;

    const sp = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (sp > 1.4) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.65, sp / 18),
        pitchSemitoneOffset: (c.id - 5) * 1.1,
        meaningful: sp > 2.5,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(): void {
    const ringRot = this.ring.body.rotation();

    for (const c of this.competitors) {
      if (c.removedOffscreen) continue;
      const pos = c.body.translation();

      if (!c.eliminated) {
        const dist = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y);
        if (dist <= this.ring.outerRadius) {
          enforceCircularContainment({
            body: c.body,
            ballRadius: c.radius,
            centerX: ARENA_CENTER_X,
            centerY: ARENA_CENTER_Y,
            innerRadius: this.ring.innerRadius,
            restitution: 0.98,
            ringRotation: ringRot,
            openings: this.ring.openings,
          });
        }

        const pAfter = c.body.translation();
        if (
          this.escapeTracker.checkBallEscape({
            ballId: c.id,
            ballX: pAfter.x,
            ballY: pAfter.y,
            ballRadius: c.radius,
            ring: this.ring,
          })
        ) {
          c.eliminated = true;
          this.emitEvent({
            type: 'elimination',
            intensity: 0.78,
            meaningful: true,
          });
        }

        PhysicsEngine.clampBodySpeed(c.body, 25);
      } else {
        // Already eliminated via authorized opening: let it fall naturally off-screen, then clean up
        if (pos.y > 20.5 || pos.x < -1.5 || pos.x > 12.3 || pos.y < -1.5) {
          c.removedOffscreen = true;
          this.colliderToCompetitor.delete(c.collider.handle);
          this.physics.queueRemoveRigidBody(c.body.handle);
        }
      }
    }

    const alive = this.competitors.filter((c) => !c.eliminated);
    this.timeline.setCompletedStages(this.totalCompetitors - alive.length);

    if (alive.length === 1) {
      this.finishSuccess(`Last Survivor: ${alive[0].name}!`, alive[0].color);
    } else if (alive.length === 0) {
      this.finishFailure('All Balls Fell Out!');
    }
  }

  protected onTimeExpired(): void {
    const alive = this.competitors.filter((c) => !c.eliminated);
    if (alive.length === 1) {
      this.finishSuccess(`Last Survivor: ${alive[0].name}!`, alive[0].color);
    } else if (alive.length > 1) {
      this.finishComplete(`${alive.length} Balls Survived!`, alive[0].color);
    } else {
      this.finishFailure('No Survivors!');
    }
  }

  getRenderState(): RenderFrameState {
    const circles: RenderCircle[] = [];
    for (const c of this.competitors) {
      if (c.removedOffscreen) continue;
      const p = c.body.translation();
      circles.push({
        x: p.x,
        y: p.y,
        radius: c.radius,
        fill: c.color,
        opacity: c.eliminated ? 0.55 : 1.0,
        rotation: c.body.rotation(),
      });
    }

    const aliveCount = this.competitors.filter((c) => !c.eliminated).length;

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Alive: ${aliveCount} / ${this.totalCompetitors}`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.ring, 'THEME_WALL'),
      boxes: [],
      segments: [],
      circles,
      labels: [],
    };
  }
}
