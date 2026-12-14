import RAPIER from '@dimforge/rapier2d-compat';
import { CollisionDeduplicator } from '../engine/collisions';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderBox,
  RenderCircle,
  RenderFrameState,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { WORLD_WIDTH } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_09_METADATA: GameMetadata = {
  id: 'game-09-funnel-race',
  number: 9,
  name: 'Funnel Race',
  defaultHook: 'Which Marble Will Escape First?',
  supportsBallSize: false,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 36,
};

const MARBLE_NAMES = ['Cyan', 'Coral', 'Amber', 'Emerald', 'Sky', 'Orange'];

interface RacerMarble {
  id: number;
  name: string;
  color: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
  finishTime: number | null;
}

interface StaticSegmentVisual {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

/**
 * GAME 09 — Funnel Race
 *
 * Six identical competing marbles drop from a fair shuffled starting row through
 * 4 physical funnel chambers with solid angled walls, rotating paddles, deflector pins,
 * and genuine exit necks. First marble across the bottom finish line wins.
 * Zero steering or exit attraction.
 */
export class FunnelRaceGame extends BaseGameSimulation {
  private readonly marbles: RacerMarble[] = [];
  private readonly marbleByCollider = new Map<number, RacerMarble>();
  private readonly wallSegments: StaticSegmentVisual[] = [];
  private readonly spinners: Array<{ body: RAPIER.RigidBody; halfW: number; halfH: number }> = [];
  private readonly pins: Array<{ x: number; y: number; r: number }> = [];
  private readonly finishY = 16.15;
  private startGateBody: RAPIER.RigidBody | null = null;
  private gateReleased = false;
  private highestStageReached = 0;

  constructor(config: SimulationConfig) {
    super(GAME_09_METADATA, config, { gravityY: 9.81 });

    const leftWallX = 1.05;
    const rightWallX = WORLD_WIDTH - 1.05; // 9.75

    // Closed outer chamber: ceiling + vertical side walls + catch basin floor
    this.addWallSegment(leftWallX, 2.75, rightWallX, 2.75, 0.16);
    this.addWallSegment(leftWallX, 2.75, leftWallX, 16.9, 0.16);
    this.addWallSegment(rightWallX, 2.75, rightWallX, 16.9, 0.16);
    this.addWallSegment(leftWallX, 16.9, rightWallX, 16.9, 0.16);

    const marbleRadius = 0.21;
    const neckHalfWidth = marbleRadius * 3.35;

    // Build 4 funnel stages with seed-varied neck offsets, anti-bridging staggered lips, and rotating paddles
    const stageYs = [5.6, 8.8, 12.0, 15.1];
    for (let i = 0; i < stageYs.length; i++) {
      const yNeck = stageYs[i];
      const yTop = yNeck - 1.95;
      const neckCenterX = 5.4 + (i % 2 === 0 ? 1 : -1) * this.rng.range(0.15, 0.95);
      const lipStagger = (i % 2 === 0 ? 1 : -1) * 0.14;

      this.addWallSegment(leftWallX, yTop, neckCenterX - neckHalfWidth, yNeck + lipStagger, 0.15);
      this.addWallSegment(rightWallX, yTop, neckCenterX + neckHalfWidth, yNeck - lipStagger, 0.15);

      // Rotating deflector paddle cleanly below the funnel neck so marbles exit and scatter dynamically
      const spinnerY = yNeck + 0.62;
      const omega = (i % 2 === 0 ? 1 : -1) * this.rng.range(2.0, 3.4);
      const halfW = this.rng.range(0.46, 0.64);
      const halfH = 0.08;
      const sBody = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicVelocityBased()
          .setTranslation(neckCenterX, spinnerY)
          .setRotation(this.rng.range(0, Math.PI))
          .setAngvel(omega)
      );
      this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(halfW, halfH).setRestitution(0.7).setFriction(0.05),
        sBody
      );
      this.spinners.push({ body: sBody, halfW, halfH });

      // Symmetric physical bumper pins between funnels
      if (i < stageYs.length - 1) {
        const pinRowY = yNeck + 0.85;
        for (let p = -2; p <= 2; p++) {
          const px = 5.4 + p * 1.25 + this.rng.range(-0.1, 0.1);
          if (px > leftWallX + 0.5 && px < rightWallX - 0.5) {
            const pinRb = this.physics.world.createRigidBody(
              RAPIER.RigidBodyDesc.fixed().setTranslation(px, pinRowY)
            );
            this.physics.world.createCollider(
              RAPIER.ColliderDesc.ball(0.13).setRestitution(0.82).setFriction(0.03),
              pinRb
            );
            this.pins.push({ x: px, y: pinRowY, r: 0.13 });
          }
        }
      }
    }

    // Fair horizontal starting gate released at t = 0.18s
    this.startGateBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(5.4, 3.65)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(4.2, 0.08).setFriction(0.02),
      this.startGateBody
    );

    // Shuffle slot order by seed so every color gets fair starting lanes across variations
    const order = this.rng.shuffle([0, 1, 2, 3, 4, 5]);
    const startSpacing = 0.72;
    const startOriginX = 5.4 - ((order.length - 1) * startSpacing) * 0.5;

    for (let slot = 0; slot < order.length; slot++) {
      const idx = order[slot];
      const mx = startOriginX + slot * startSpacing;
      const my = 3.30;

      const { body, collider } = this.physics.createDynamicBall({
        x: mx,
        y: my,
        radius: marbleRadius,
        vx: 0,
        vy: 0,
        density: 1.2,
        restitution: 0.68,
        friction: 0.035,
      });

      const racer: RacerMarble = {
        id: idx + 1,
        name: MARBLE_NAMES[idx],
        color: COMPETITOR_PALETTE[idx],
        body,
        collider,
        radius: marbleRadius,
        finishTime: null,
      };
      this.marbles.push(racer);
      this.marbleByCollider.set(collider.handle, racer);
    }
  }

  private addWallSegment(x1: number, y1: number, x2: number, y2: number, thickness: number): void {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const angle = Math.atan2(y2 - y1, x2 - x1);

    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len * 0.5, thickness * 0.5)
        .setRestitution(0.65)
        .setFriction(0.03)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    this.wallSegments.push({ x1, y1, x2, y2, thickness });
  }

  protected onBeforeSubstep(simTime: number): void {
    if (!this.gateReleased && simTime >= 0.16 && this.startGateBody) {
      this.gateReleased = true;
      this.physics.queueRemoveRigidBody(this.startGateBody.handle);
      this.startGateBody = null;
      this.emitEvent({ type: 'mechanical_click', intensity: 0.6, meaningful: true });
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const m1 = this.marbleByCollider.get(h1);
    const m2 = this.marbleByCollider.get(h2);
    if (!m1 && !m2) return;

    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.055)) return;
    const speed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (speed < 1.1) return;

    this.emitEvent({
      type: 'bounce',
      intensity: Math.min(0.85, speed / 15),
      pitchSemitoneOffset: ((m1 ?? m2)!.id - 3) * 1.5,
      meaningful: speed > 2.2,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(simTime: number): void {
    let leaderY = 0;
    for (const m of this.marbles) {
      const p = m.body.translation();
      if (p.y > leaderY) leaderY = p.y;

      if (m.finishTime === null && p.y - m.radius >= this.finishY) {
        m.finishTime = simTime;
        this.finishSuccess(`${m.name} Marble Wins!`, m.color);
        break;
      }
    }

    const stage = leaderY > 15.0 ? 4 : leaderY > 11.8 ? 3 : leaderY > 8.6 ? 2 : leaderY > 5.4 ? 1 : 0;
    if (stage > this.highestStageReached) {
      this.highestStageReached = stage;
      this.timeline.setCompletedStages(stage);
    }
  }

  protected onTimeExpired(): void {
    this.finishFailure('Time Expired — No Marble Finished');
  }

  getRenderState(): RenderFrameState {
    const segments: RenderSegment[] = this.wallSegments.map((w) => ({
      x1: w.x1,
      y1: w.y1,
      x2: w.x2,
      y2: w.y2,
      stroke: 'THEME_WALL',
      lineWidthPx: w.thickness * 100,
    }));

    // Finish line visual
    segments.push({
      x1: 1.15,
      y1: this.finishY,
      x2: WORLD_WIDTH - 1.15,
      y2: this.finishY,
      stroke: '#34D399',
      lineWidthPx: 6,
      opacity: 0.85,
    });

    const boxes: RenderBox[] = this.spinners.map((s) => {
      const p = s.body.translation();
      return {
        x: p.x,
        y: p.y,
        halfW: s.halfW,
        halfH: s.halfH,
        rotation: s.body.rotation(),
        fill: 'THEME_WALL',
      };
    });

    if (this.startGateBody && !this.gateReleased) {
      boxes.push({
        x: 5.4,
        y: 3.65,
        halfW: 4.2,
        halfH: 0.08,
        rotation: 0,
        fill: 'THEME_MUTED',
      });
    }

    const circles: RenderCircle[] = [
      ...this.pins.map((pin) => ({
        x: pin.x,
        y: pin.y,
        radius: pin.r,
        fill: 'THEME_MUTED',
      })),
      ...this.marbles.map((m) => {
        const p = m.body.translation();
        return {
          x: p.x,
          y: p.y,
          radius: m.radius,
          fill: m.color,
          rotation: m.body.rotation(),
        };
      }),
    ];

    // Identify current leader by vertical progress
    let leader = this.marbles[0];
    for (const m of this.marbles) {
      if (m.body.translation().y > leader.body.translation().y) {
        leader = m;
      }
    }

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Leader: ${leader.name} • Funnel ${Math.min(4, this.highestStageReached + 1)}/4`,
      result: this.result,
      polygons: [],
      arcs: [],
      boxes,
      segments,
      circles,
      labels: [],
    };
  }
}
