import RAPIER from '@dimforge/rapier2d-compat';
import { PhysicsEngine } from '../engine/physics';
import {
  GameMetadata,
  RenderBox,
  RenderFrameState,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { WORLD_WIDTH } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_08_METADATA: GameMetadata = {
  id: 'game-08-thousand-blocks',
  number: 8,
  name: 'Ball vs 1,000 Blocks',
  defaultHook: 'Can One Ball Destroy 1,000 Blocks?',
  supportsBallSize: true,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Block Count',
  defaultTargetQuantity: 1000,
  minTargetQuantity: 250,
  maxTargetQuantity: 1000,
  targetQuantityStep: 250,
  defaultDurationSeconds: 42,
};

interface DestructibleBlock {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  durability: number;
  colliderHandle: number;
  color: string;
}

const ROW_BAND_COLORS = ['#38BDF8', '#22D3EE', '#34D399', '#FBBF24', '#FB923C', '#FB7185'];

/**
 * GAME 08 — Ball vs 1,000 Blocks
 *
 * Attaches up to 1,000 individual Rapier cuboid colliders onto a spatially partitioned
 * static grid inside a closed arena. Every genuine Rapier collision reduces hit block
 * durability to 0 and removes its physical collider. Never removes blocks on timers.
 */
export class ThousandBlocksGame extends BaseGameSimulation {
  private readonly leftX = 0.95;
  private readonly rightX = WORLD_WIDTH - 0.95; // 9.85
  private readonly topY = 3.1;
  private readonly bottomY = 16.85;
  private readonly blocksByCollider = new Map<number, DestructibleBlock>();
  private readonly allBlocks: DestructibleBlock[] = [];
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly deflectorBody: RAPIER.RigidBody;
  private readonly ballRadius: number;
  private readonly totalBlocks: number;
  private remainingBlocks: number;

  constructor(config: SimulationConfig) {
    super(GAME_08_METADATA, config, { gravityY: 2.5, maxCcdSubsteps: 8 });

    this.ballRadius = 0.19 * config.ballSizeMultiplier;
    const requested = Math.max(250, Math.min(1000, Math.round(config.targetQuantity || 1000)));

    // Closed outer chamber walls
    this.createChamberWall((this.leftX + this.rightX) * 0.5, this.topY - 0.1, (this.rightX - this.leftX) * 0.5 + 0.2, 0.1);
    this.createChamberWall((this.leftX + this.rightX) * 0.5, this.bottomY + 0.1, (this.rightX - this.leftX) * 0.5 + 0.2, 0.1);
    this.createChamberWall(this.leftX - 0.1, (this.topY + this.bottomY) * 0.5, 0.1, (this.bottomY - this.topY) * 0.5 + 0.2);
    this.createChamberWall(this.rightX + 0.1, (this.topY + this.bottomY) * 0.5, 0.1, (this.bottomY - this.topY) * 0.5 + 0.2);

    // Determine exact grid dimensions matching requested count (e.g. 25 cols x 40 rows = 1,000)
    const cols = 25;
    const rows = Math.max(10, Math.round(requested / cols));

    const gridMarginX = 0.16;
    const gridTopY = 3.32;
    const gridHeight = 12.1;
    const gridWidth = this.rightX - this.leftX - gridMarginX * 2;
    const cellW = gridWidth / cols;
    const cellH = gridHeight / rows;

    // Single fixed parent body leverages Rapier's internal dynamic BVH spatial tree across all 1,000 colliders
    const gridBody = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    for (let r = 0; r < rows; r++) {
      const bandColor = ROW_BAND_COLORS[Math.floor((r / rows) * ROW_BAND_COLORS.length) % ROW_BAND_COLORS.length];
      for (let c = 0; c < cols; c++) {
        const bx = this.leftX + gridMarginX + (c + 0.5) * cellW;
        const by = gridTopY + (r + 0.5) * cellH;
        const hw = cellW * 0.44;
        const hh = cellH * 0.41;

        const col = this.physics.world.createCollider(
          RAPIER.ColliderDesc.cuboid(hw, hh)
            .setTranslation(bx, by)
            .setRestitution(1.0)
            .setFriction(0.0)
            .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
          gridBody
        );

        const blk: DestructibleBlock = {
          x: bx,
          y: by,
          halfW: hw,
          halfH: hh,
          durability: 1,
          colliderHandle: col.handle,
          color: bandColor,
        };
        this.allBlocks.push(blk);
        this.blocksByCollider.set(col.handle, blk);
      }
    }

    this.totalBlocks = this.allBlocks.length;
    this.remainingBlocks = this.totalBlocks;

    // Reciprocating mechanical floor deflector bar (angled slightly to prevent vertical loops)
    this.deflectorBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(5.4, 16.45).setRotation(0.08)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(1.65, 0.11).setRestitution(1.02).setFriction(0.02),
      this.deflectorBody
    );

    // Spawn high-energy ball below the block field shooting upward at a seed-varied angle
    const launchAngle = this.rng.range(-Math.PI * 0.78, -Math.PI * 0.22);
    const launchSpeed = this.rng.range(31.0, 35.0);

    const created = this.physics.createDynamicBall({
      x: 5.4 + this.rng.range(-2.2, 2.2),
      y: 16.0,
      radius: this.ballRadius,
      vx: Math.cos(launchAngle) * launchSpeed,
      vy: Math.sin(launchAngle) * launchSpeed,
      restitution: 1.0,
      friction: 0.0,
      linearDamping: 0.0,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  protected onBeforeSubstep(simTime: number): void {
    const x = 5.4 + Math.sin(simTime * 2.4) * 2.6;
    const tilt = Math.cos(simTime * 2.4) * 0.14;
    this.deflectorBody.setNextKinematicTranslation({ x, y: 16.45 });
    this.deflectorBody.setNextKinematicRotation(tilt);
  }

  private createChamberWall(cx: number, cy: number, hw: number, hh: number): void {
    const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy));
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hw, hh)
        .setRestitution(1.0)
        .setFriction(0.0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    const blk = this.blocksByCollider.get(other);

    if (blk && blk.durability > 0) {
      blk.durability -= 1;
      if (blk.durability <= 0) {
        this.blocksByCollider.delete(other);
        this.physics.queueRemoveCollider(other);
        this.remainingBlocks -= 1;

        if (this.deduplicator.canRegisterImpact(this.ballCollider.handle, -8001, simTime, 0.024)) {
          const progress = 1 - this.remainingBlocks / Math.max(1, this.totalBlocks);
          this.emitEvent({
            type: 'block_destroy',
            intensity: 0.55,
            pitchSemitoneOffset: progress * 12,
            meaningful: true,
            countAsCollision: true,
          });
        } else {
          this.timeline.recordCollisionCountOnly(simTime, true);
        }
      }
    } else if (this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.04)) {
      this.emitEvent({
        type: 'bounce',
        intensity: 0.35,
        meaningful: false,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(): void {
    // Preserve safe energetic speed range without ever changing direction
    const lv = this.ballBody.linvel();
    const speed = Math.hypot(lv.x, lv.y);
    if (speed > 26) {
      PhysicsEngine.clampBodySpeed(this.ballBody, 26);
    } else if (speed > 0.2 && speed < 15.5) {
      const s = 15.5 / speed;
      this.ballBody.setLinvel({ x: lv.x * s, y: lv.y * s }, true);
    }

    // Strict rectangular boundary containment safeguard
    const p = this.ballBody.translation();
    const minX = this.leftX + this.ballRadius;
    const maxX = this.rightX - this.ballRadius;
    const minY = this.topY + this.ballRadius;
    const maxY = this.bottomY - this.ballRadius;
    if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
      const nx = Math.max(minX, Math.min(maxX, p.x));
      const ny = Math.max(minY, Math.min(maxY, p.y));
      this.ballBody.setTranslation({ x: nx, y: ny }, true);
    }

    const destroyed = this.totalBlocks - this.remainingBlocks;
    this.timeline.setCompletedStages(Math.floor((destroyed / Math.max(1, this.totalBlocks)) * 10));

    if (this.remainingBlocks <= 0) {
      this.finishSuccess(`All ${this.totalBlocks.toLocaleString()} Blocks Destroyed!`, this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    if (this.remainingBlocks <= 0) {
      this.finishSuccess(`All ${this.totalBlocks.toLocaleString()} Blocks Destroyed!`);
    } else {
      this.finishFailure(`${this.remainingBlocks.toLocaleString()} Blocks Remaining`);
    }
  }

  getRenderState(): RenderFrameState {
    const boxes: RenderBox[] = [];
    for (const blk of this.allBlocks) {
      if (blk.durability <= 0) continue;
      boxes.push({
        x: blk.x,
        y: blk.y,
        halfW: blk.halfW,
        halfH: blk.halfH,
        rotation: 0,
        fill: blk.color,
      });
    }

    const dp = this.deflectorBody.translation();
    boxes.push({
      x: dp.x,
      y: dp.y,
      halfW: 1.65,
      halfH: 0.11,
      rotation: this.deflectorBody.rotation(),
      fill: 'THEME_WALL',
    });

    const segments: RenderSegment[] = [
      { x1: this.leftX, y1: this.topY, x2: this.rightX, y2: this.topY, stroke: 'THEME_WALL', lineWidthPx: 14 },
      { x1: this.leftX, y1: this.bottomY, x2: this.rightX, y2: this.bottomY, stroke: 'THEME_WALL', lineWidthPx: 14 },
      { x1: this.leftX, y1: this.topY, x2: this.leftX, y2: this.bottomY, stroke: 'THEME_WALL', lineWidthPx: 14 },
      { x1: this.rightX, y1: this.topY, x2: this.rightX, y2: this.bottomY, stroke: 'THEME_WALL', lineWidthPx: 14 },
    ];

    const pos = this.ballBody.translation();

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Blocks Left: ${this.remainingBlocks.toLocaleString()}`,
      result: this.result,
      polygons: [],
      arcs: [],
      boxes,
      segments,
      circles: [
        {
          x: pos.x,
          y: pos.y,
          radius: this.ballRadius,
          fill: '#FFFFFF',
        },
      ],
      labels: [],
    };
  }
}
