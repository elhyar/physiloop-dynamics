import RAPIER from '@dimforge/rapier2d-compat';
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

export const GAME_04_METADATA: GameMetadata = {
  id: 'game-04-bouncing-square',
  number: 4,
  name: 'Bouncing Square',
  defaultHook: 'Can This Square Survive?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 28,
};

/**
 * GAME 04 — Bouncing Square
 *
 * A dynamic rigid-body square tumbles and bounces with genuine rotational inertia,
 * friction, and angular momentum inside a larger square chamber whose 4 physical kinematic
 * walls gradually close inward. Rotation comes strictly from the Rapier rigid body.
 */
export class BouncingSquareGame extends BaseGameSimulation {
  private readonly initialHalfArena = 4.25;
  private currentHalfArena: number;
  private readonly minSafeHalfArena: number;
  private readonly inwardSpeed: number;
  private readonly wallThickness = 0.24;
  private readonly squareHalfSide: number;
  private readonly squareBody: RAPIER.RigidBody;
  private readonly squareCollider: RAPIER.Collider;
  private readonly topWall: RAPIER.RigidBody;
  private readonly bottomWall: RAPIER.RigidBody;
  private readonly leftWall: RAPIER.RigidBody;
  private readonly rightWall: RAPIER.RigidBody;
  private readonly wallHandles = new Set<number>();

  constructor(config: SimulationConfig) {
    super(GAME_04_METADATA, config, { gravityY: 9.81 });

    this.squareHalfSide = 0.42 * config.ballSizeMultiplier;
    this.currentHalfArena = this.initialHalfArena;
    this.minSafeHalfArena = this.squareHalfSide * 1.32;
    this.inwardSpeed = this.rng.range(0.095, 0.125); // m/s per side

    const createWall = (x: number, y: number, hw: number, hh: number) => {
      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y)
      );
      const col = this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hw, hh)
          .setRestitution(0.97)
          .setFriction(0.14)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        rb
      );
      this.wallHandles.add(col.handle);
      return rb;
    };

    const span = this.initialHalfArena + this.wallThickness;
    const wt = this.wallThickness * 0.5;
    this.topWall = createWall(ARENA_CENTER_X, ARENA_CENTER_Y - this.initialHalfArena - wt, span, wt);
    this.bottomWall = createWall(ARENA_CENTER_X, ARENA_CENTER_Y + this.initialHalfArena + wt, span, wt);
    this.leftWall = createWall(ARENA_CENTER_X - this.initialHalfArena - wt, ARENA_CENTER_Y, wt, span);
    this.rightWall = createWall(ARENA_CENTER_X + this.initialHalfArena + wt, ARENA_CENTER_Y, wt, span);

    // Dynamic polygon/cuboid square body with genuine rotational inertia and angular velocity
    const angle0 = this.rng.range(0.15, 0.72);
    const launchSpeed = this.rng.range(8.5, 11.2);
    const launchDir = this.rng.range(-Math.PI * 0.8, -Math.PI * 0.2);

    const sqDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(
        ARENA_CENTER_X + this.rng.range(-1.1, 1.1),
        ARENA_CENTER_Y + this.rng.range(-1.4, 0.4)
      )
      .setRotation(angle0)
      .setLinvel(Math.cos(launchDir) * launchSpeed, Math.sin(launchDir) * launchSpeed)
      .setAngvel(this.rng.sign() * this.rng.range(2.8, 5.5))
      .setCcdEnabled(true);

    this.squareBody = this.physics.world.createRigidBody(sqDesc);
    this.squareCollider = this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(this.squareHalfSide, this.squareHalfSide)
        .setRestitution(0.97)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setFriction(0.14)
        .setDensity(1.2)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.squareBody
    );
  }

  protected onBeforeSubstep(_simTime: number, dt: number): void {
    this.currentHalfArena = Math.max(0.2, this.currentHalfArena - this.inwardSpeed * dt);
    const wt = this.wallThickness * 0.5;

    this.topWall.setNextKinematicTranslation({
      x: ARENA_CENTER_X,
      y: ARENA_CENTER_Y - this.currentHalfArena - wt,
    });
    this.bottomWall.setNextKinematicTranslation({
      x: ARENA_CENTER_X,
      y: ARENA_CENTER_Y + this.currentHalfArena + wt,
    });
    this.leftWall.setNextKinematicTranslation({
      x: ARENA_CENTER_X - this.currentHalfArena - wt,
      y: ARENA_CENTER_Y,
    });
    this.rightWall.setNextKinematicTranslation({
      x: ARENA_CENTER_X + this.currentHalfArena + wt,
      y: ARENA_CENTER_Y,
    });
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isSq1 = h1 === this.squareCollider.handle;
    const isSq2 = h2 === this.squareCollider.handle;
    if (!isSq1 && !isSq2) return;

    const other = isSq1 ? h2 : h1;
    if (!this.wallHandles.has(other)) return;

    if (!this.deduplicator.canRegisterImpact(this.squareCollider.handle, other, simTime, 0.045)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.6) return;

    this.emitEvent({
      type: 'bounce',
      intensity: Math.min(1, 0.3 + relSpeed / 18),
      pitchSemitoneOffset: (1 - this.currentHalfArena / this.initialHalfArena) * 8,
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(): void {
    PhysicsEngine.clampBodySpeed(this.squareBody, 28);

    // Compute exact rotated bounding extent of the physical square
    const rot = this.squareBody.rotation();
    const extent = this.squareHalfSide * (Math.abs(Math.cos(rot)) + Math.abs(Math.sin(rot)));

    // Keep square inside solid chamber if numerical high-speed corner grazing occurs
    const p = this.squareBody.translation();
    const maxOffset = Math.max(0, this.currentHalfArena - this.squareHalfSide * 0.95);
    const clampedX = Math.max(ARENA_CENTER_X - maxOffset, Math.min(ARENA_CENTER_X + maxOffset, p.x));
    const clampedY = Math.max(ARENA_CENTER_Y - maxOffset, Math.min(ARENA_CENTER_Y + maxOffset, p.y));
    if (clampedX !== p.x || clampedY !== p.y) {
      this.squareBody.setTranslation({ x: clampedX, y: clampedY }, true);
    }

    // Genuine physical pinch/crush check: if walls close smaller than the square's current rotated span!
    if (this.currentHalfArena <= this.squareHalfSide * 1.02 || (this.currentHalfArena < extent * 0.88 && this.currentHalfArena < this.minSafeHalfArena)) {
      this.finishFailure('Crushed by Closing Walls!');
      return;
    }

    const elapsedPct = Math.floor((this.physics.time / this.config.maxDurationSeconds) * 10);
    this.timeline.setCompletedStages(elapsedPct);
  }

  protected onTimeExpired(): void {
    this.finishSuccess('Square Survived the Chamber!', this.config.ballColor);
  }

  getRenderState(): RenderFrameState {
    const wt = this.wallThickness * 0.5;
    const h = this.currentHalfArena;
    const cornerSpan = h + this.wallThickness;

    const boxes: RenderBox[] = [
      // Outer reference frame
      {
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        halfW: this.initialHalfArena,
        halfH: this.initialHalfArena,
        rotation: 0,
        stroke: 'THEME_MUTED',
        lineWidthPx: 2,
        opacity: 0.3,
      },
      // 4 active kinematic walls
      { x: ARENA_CENTER_X, y: ARENA_CENTER_Y - h - wt, halfW: cornerSpan, halfH: wt, rotation: 0, fill: 'THEME_WALL' },
      { x: ARENA_CENTER_X, y: ARENA_CENTER_Y + h + wt, halfW: cornerSpan, halfH: wt, rotation: 0, fill: 'THEME_WALL' },
      { x: ARENA_CENTER_X - h - wt, y: ARENA_CENTER_Y, halfW: wt, halfH: cornerSpan, rotation: 0, fill: 'THEME_WALL' },
      { x: ARENA_CENTER_X + h + wt, y: ARENA_CENTER_Y, halfW: wt, halfH: cornerSpan, rotation: 0, fill: 'THEME_WALL' },
      // Dynamic tumbling square (uses exact Rapier rotation!)
      {
        x: this.squareBody.translation().x,
        y: this.squareBody.translation().y,
        halfW: this.squareHalfSide,
        halfH: this.squareHalfSide,
        rotation: this.squareBody.rotation(),
        fill: this.config.ballColor,
      },
    ];

    const timeLeft = Math.max(0, this.config.maxDurationSeconds - this.physics.time);

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Survive: ${timeLeft.toFixed(1)}s`,
      result: this.result,
      polygons: [],
      arcs: [],
      boxes,
      segments: [],
      circles: [],
      labels: [],
    };
  }
}
