import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { MultiplicationController } from '../engine/multiplication';
import { PhysicsEngine } from '../engine/physics';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderBox,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_13_METADATA: GameMetadata = {
  id: 'game-13-rotating-splitter',
  number: 13,
  name: 'Rotating Splitter',
  defaultHook: 'Can One Ball Become 500?',
  supportsBallSize: false,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Target Balls',
  defaultTargetQuantity: 500,
  minTargetQuantity: 50,
  maxTargetQuantity: 500,
  targetQuantityStep: 50,
  defaultDurationSeconds: 40,
};

/**
 * GAME 13 — Rotating Splitter
 *
 * Inside a closed circular arena, a rotating geometric cross-blade splitter has neutral arms
 * and active colored tip splitters.
 * Only a valid collision with a designated active splitting blade consumes 1 ball and creates
 * EXACTLY 2 validated replacement balls (net +1), protected against same-cycle recursion.
 */
export class RotatingSplitterGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.35;
  private readonly outerRing: PhysicalRingHandle;
  private readonly splitterBody: RAPIER.RigidBody;
  private readonly activeBladeHandles = new Set<number>();
  private readonly armLength: number;
  private readonly tipOffset: number;
  private readonly tipHalfW = 0.62;
  private readonly tipHalfH = 0.12;
  private readonly multiplier: MultiplicationController;
  private readonly ballRadius: number;
  private readonly targetBalls: number;
  private readonly splitterOmega: number;
  private cycleCounter = 0;

  constructor(config: SimulationConfig) {
    super(GAME_13_METADATA, config, { gravityY: 9.81, maxCcdSubsteps: 2 });

    this.targetBalls = Math.max(20, Math.min(500, Math.round(config.targetQuantity || 500)));
    // Scale ball radius cleanly so 500 balls have genuine safe physical capacity inside the 4.35m arena
    this.ballRadius = this.targetBalls > 300 ? 0.115 : this.targetBalls > 150 ? 0.14 : 0.17;
    this.multiplier = new MultiplicationController(Math.max(520, this.targetBalls + 10));

    this.outerRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.22,
      restitution: 0.92,
      friction: 0.04,
    });

    this.armLength = this.rng.range(1.75, 2.25);
    this.tipOffset = this.armLength + this.tipHalfW;
    this.splitterOmega = this.rng.sign() * this.rng.range(1.85, 2.75);

    this.splitterBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicVelocityBased()
        .setTranslation(ARENA_CENTER_X, ARENA_CENTER_Y)
        .setRotation(this.rng.range(0, Math.PI))
        .setAngvel(this.splitterOmega)
    );

    // Two perpendicular neutral central arms (bounce balls without splitting)
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(this.armLength, 0.11)
        .setRestitution(0.94)
        .setFriction(0.04)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.splitterBody
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.11, this.armLength)
        .setRestitution(0.94)
        .setFriction(0.04)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.splitterBody
    );

    // Four designated active splitting tip blades at the outer ends of the cross
    const tipPositions = [
      { x: this.tipOffset, y: 0, rot: 0 },
      { x: -this.tipOffset, y: 0, rot: 0 },
      { x: 0, y: this.tipOffset, rot: Math.PI * 0.5 },
      { x: 0, y: -this.tipOffset, rot: Math.PI * 0.5 },
    ];
    for (const tp of tipPositions) {
      const col = this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(this.tipHalfW, this.tipHalfH)
          .setTranslation(tp.x, tp.y)
          .setRotation(tp.rot)
          .setRestitution(0.95)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        this.splitterBody
      );
      this.activeBladeHandles.add(col.handle);
    }

    // Spawn 1 initial dynamic ball above the rotating splitter
    this.multiplier.spawnInitialBall({
      physics: this.physics,
      x: ARENA_CENTER_X + this.rng.range(-1.2, 1.2),
      y: ARENA_CENTER_Y - 2.7,
      vx: this.rng.range(-4.5, 4.5),
      vy: this.rng.range(1.5, 4.0),
      radius: this.ballRadius,
      color: config.ballColor,
      restitution: 0.9,
    });
  }

  private isValidArenaSpawn = (x: number, y: number, r: number): boolean => {
    const dx = x - ARENA_CENTER_X;
    const dy = y - ARENA_CENTER_Y;
    const dist = Math.hypot(dx, dy);
    // Inside closed outer ring
    if (dist + r > this.arenaRadius - 0.04) return false;

    // Outside splitter arms & blades in splitter local coordinates
    const rot = this.splitterBody.rotation();
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;

    const fullReach = this.tipOffset + this.tipHalfW + r + 0.08;
    const halfThick = 0.14 + r + 0.06;
    if (Math.abs(lx) < fullReach && Math.abs(ly) < halfThick) return false;
    if (Math.abs(ly) < fullReach && Math.abs(lx) < halfThick) return false;

    return true;
  };

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const bladeIs1 = this.activeBladeHandles.has(h1);
    const bladeIs2 = this.activeBladeHandles.has(h2);

    if (!bladeIs1 && !bladeIs2) {
      const b = this.multiplier.getBallByCollider(h1) ?? this.multiplier.getBallByCollider(h2);
      if (b && this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.06)) {
        const sp = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
        if (sp > 1.2) {
          this.emitEvent({
            type: 'bounce',
            intensity: Math.min(0.45, sp / 22),
            meaningful: this.multiplier.activeCount <= 4,
            countAsCollision: true,
          });
        }
      }
      return;
    }

    const bladeHandle = bladeIs1 ? h1 : h2;
    const ballHandle = bladeIs1 ? h2 : h1;
    const ball = this.multiplier.getBallByCollider(ballHandle);
    if (!ball) return;

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.8) return;

    const pos = ball.body.translation();
    const vel = ball.body.linvel();
    // Discrete quarter-rotation cycle ID + unique collision event key
    const machineCycleId = Math.floor(Math.abs(this.splitterBody.rotation()) / (Math.PI * 0.25)) + (++this.cycleCounter);
    const eventKey = `${bladeHandle}:${ball.id}:${Math.floor(simTime * 120)}`;

    // Push spawn slightly radially outward from blade contact so new pair clears the blade cleanly
    const rx = pos.x - ARENA_CENTER_X;
    const ry = pos.y - ARENA_CENTER_Y;
    const rNorm = Math.max(0.1, Math.hypot(rx, ry));
    const spawnX = pos.x + (rx / rNorm) * (ball.radius * 1.4);
    const spawnY = pos.y + (ry / rNorm) * (ball.radius * 1.4);

    const didSplit = this.multiplier.crushAndSplitOneToTwo({
      ball,
      collisionEventKey: eventKey,
      machineCycleId,
      simTime,
      physics: this.physics,
      spawnCenterX: spawnX,
      spawnCenterY: spawnY,
      baseVx: vel.x + (rx / rNorm) * 2.5,
      baseVy: vel.y + (ry / rNorm) * 2.5,
      protectionDuration: 0.28,
      isValidSpawnPosition: this.isValidArenaSpawn,
      paletteNextColor: (idx) => COMPETITOR_PALETTE[idx % COMPETITOR_PALETTE.length],
    });

    if (didSplit) {
      this.emitEvent({
        type: 'multiply_pop',
        intensity: Math.min(0.9, 0.35 + relSpeed / 20),
        pitchSemitoneOffset: Math.min(14, (this.multiplier.activeCount / this.targetBalls) * 12),
        meaningful: true,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(simTime: number): void {
    this.multiplier.flushDeferredSpawns(simTime, this.physics, this.isValidArenaSpawn);

    for (const b of this.multiplier.activePhysicalBalls) {
      enforceCircularContainment({
        body: b.body,
        ballRadius: b.radius,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: this.arenaRadius,
        restitution: 0.9,
      });
      PhysicsEngine.clampBodySpeed(b.body, 24);
    }

    const count = this.multiplier.activeCount;
    this.timeline.setCompletedStages(Math.floor((count / this.targetBalls) * 10));

    if (count >= this.targetBalls) {
      this.finishSuccess(`Target Reached: ${count} Balls!`, '#34D399');
    }
  }

  protected onTimeExpired(): void {
    const count = this.multiplier.activeCount;
    if (count >= this.targetBalls) {
      this.finishSuccess(`Target Reached: ${count} Balls!`);
    } else {
      this.finishFailure(`Time Up — Reached ${count} / ${this.targetBalls} Balls`);
    }
  }

  getRenderState(): RenderFrameState {
    const rot = this.splitterBody.rotation();
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);

    const tipLocal = [
      { lx: this.tipOffset, ly: 0, addRot: 0 },
      { lx: -this.tipOffset, ly: 0, addRot: 0 },
      { lx: 0, ly: this.tipOffset, addRot: Math.PI * 0.5 },
      { lx: 0, ly: -this.tipOffset, addRot: Math.PI * 0.5 },
    ];

    const boxes: RenderBox[] = [
      {
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        halfW: this.armLength,
        halfH: 0.11,
        rotation: rot,
        fill: 'THEME_MUTED',
      },
      {
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        halfW: 0.11,
        halfH: this.armLength,
        rotation: rot,
        fill: 'THEME_MUTED',
      },
      ...tipLocal.map((t) => ({
        x: ARENA_CENTER_X + t.lx * cos - t.ly * sin,
        y: ARENA_CENTER_Y + t.lx * sin + t.ly * cos,
        halfW: this.tipHalfW,
        halfH: this.tipHalfH,
        rotation: rot + t.addRot,
        fill: '#34D399',
      })),
    ];

    const circles = this.multiplier.activePhysicalBalls.map((b) => {
      const p = b.body.translation();
      return {
        x: p.x,
        y: p.y,
        radius: b.radius,
        fill: b.color,
      };
    });

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Balls: ${this.multiplier.activeCount} / ${this.targetBalls}`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.outerRing, 'THEME_WALL'),
      boxes,
      segments: [],
      circles,
      labels: [],
    };
  }
}
