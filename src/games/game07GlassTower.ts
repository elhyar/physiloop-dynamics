import RAPIER from '@dimforge/rapier2d-compat';
import {
  GameMetadata,
  RenderBox,
  RenderFrameState,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_07_METADATA: GameMetadata = {
  id: 'game-07-glass-tower',
  number: 7,
  name: 'Glass Tower',
  defaultHook: 'How Many Glass Layers Can One Ball Break?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 26,
};

interface GlassPlatform {
  index: number;
  y: number;
  halfW: number;
  halfH: number;
  breakSpeedThreshold: number;
  momentumLossRatio: number;
  bodyHandle: number;
  colliderHandle: number;
  broken: boolean;
  cracked: boolean;
}

interface PhysicalGlassFragment {
  body: RAPIER.RigidBody;
  halfW: number;
  halfH: number;
  bornAt: number;
}

/**
 * GAME 07 — Glass Tower
 *
 * A heavy sphere drops from the top of the frame onto 14 horizontal glass layers of
 * progressively increasing thickness and physical fracture threshold.
 * Each layer shatters ONLY if the ball's downward impact speed exceeds that glass layer's
 * threshold, absorbing genuine fracture momentum on breakthrough and spawning real falling
 * physical glass fragments with synchronized glass-shattering sounds.
 * The ball may genuinely come to rest on a thick lower glass layer before reaching the bottom!
 */
export class GlassTowerGame extends BaseGameSimulation {
  private readonly shaftHalfW = 3.45;
  private readonly platforms: GlassPlatform[] = [];
  private readonly colliderToPlatform = new Map<number, GlassPlatform>();
  private readonly fragments: PhysicalGlassFragment[] = [];
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private preStepVel = { x: 0, y: 0 };
  private brokenCount = 0;
  private lowEnergySettledTimer = 0;

  // Collision group bitmasks: Group 0 = shaft & intact glass, Group 1 = heavy ball, Group 2 = glass shards
  // Heavy ball collides with shaft & intact glass (not tiny visual/physical shards so shards don't jam ball mid-air)
  // Shards collide with shaft, intact glass, and floor!
  private static readonly GROUP_WORLD = (0b0001 << 16) | 0b0111;
  private static readonly GROUP_BALL = (0b0010 << 16) | 0b0001;
  private static readonly GROUP_SHARD = (0b0100 << 16) | 0b0101;

  constructor(config: SimulationConfig) {
    super(GAME_07_METADATA, config, { gravityY: 11.2, maxCcdSubsteps: 6 });

    this.ballRadius = 0.36 * config.ballSizeMultiplier;

    const leftX = ARENA_CENTER_X - this.shaftHalfW;
    const rightX = ARENA_CENTER_X + this.shaftHalfW;
    const floorY = 17.05;

    // Build vertical shaft walls + bottom floor
    this.createStaticWall(leftX - 0.1, 10.0, 0.1, 7.2);
    this.createStaticWall(rightX + 0.1, 10.0, 0.1, 7.2);
    this.createStaticWall(ARENA_CENTER_X, floorY + 0.1, this.shaftHalfW + 0.2, 0.1);

    const layerCount = 14;
    const startLayerY = 5.1;
    const layerSpacing = 0.82;
    // Variation alters glass tempering strength & initial drop impulse so some seeds break 9-13 layers and some smash all 14!
    const toughnessScale = this.rng.range(0.84, 1.18);

    for (let i = 0; i < layerCount; i++) {
      const y = startLayerY + i * layerSpacing;
      const halfH = 0.045 + i * 0.0035;
      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(ARENA_CENTER_X, y)
      );
      const col = this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(this.shaftHalfW - 0.04, halfH)
          .setRestitution(0.42)
          .setFriction(0.08)
          .setCollisionGroups(GlassTowerGame.GROUP_WORLD)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        rb
      );

      const platform: GlassPlatform = {
        index: i,
        y,
        halfW: this.shaftHalfW - 0.04,
        halfH,
        breakSpeedThreshold: (3.6 + i * 0.62) * toughnessScale,
        momentumLossRatio: 0.11 + i * 0.011,
        bodyHandle: rb.handle,
        colliderHandle: col.handle,
        broken: false,
        cracked: false,
      };
      this.platforms.push(platform);
      this.colliderToPlatform.set(col.handle, platform);
    }

    const initialDropVy = this.rng.range(2.2, 7.8);
    const initialVx = this.rng.range(-1.3, 1.3);

    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + this.rng.range(-0.6, 0.6),
      y: 3.15,
      radius: this.ballRadius,
      vx: initialVx,
      vy: initialDropVy,
      density: 5.5,
      restitution: 0.45,
      friction: 0.06,
      collisionGroups: GlassTowerGame.GROUP_BALL,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  private createStaticWall(cx: number, cy: number, hw: number, hh: number): void {
    const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy));
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hw, hh)
        .setRestitution(0.45)
        .setFriction(0.1)
        .setCollisionGroups(GlassTowerGame.GROUP_WORLD),
      rb
    );
  }

  protected onBeforeSubstep(): void {
    const lv = this.ballBody.linvel();
    this.preStepVel = { x: lv.x, y: lv.y };
  }

  protected onCollisionStarted(h1: number, h2: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    const other = isBall1 ? h2 : h1;
    const platform = this.colliderToPlatform.get(other);
    if (!platform || platform.broken) return;

    const downwardImpactSpeed = Math.abs(this.preStepVel.y);
    const effectiveThreshold = platform.cracked
      ? platform.breakSpeedThreshold * 0.65
      : platform.breakSpeedThreshold;

    if (downwardImpactSpeed >= effectiveThreshold) {
      // Shatter platform!
      platform.broken = true;
      this.brokenCount += 1;
      this.colliderToPlatform.delete(other);
      this.physics.queueRemoveRigidBody(platform.bodyHandle);

      // Carry through downward momentum minus genuine glass-fracture impulse loss
      const retainedVy = Math.max(0.8, downwardImpactSpeed * (1 - platform.momentumLossRatio));
      this.ballBody.setLinvel(
        {
          x: this.preStepVel.x * 0.96,
          y: retainedVy,
        },
        true
      );

      this.spawnPhysicalGlassFragments(platform, this.ballBody.translation().x, retainedVy);

      this.emitEvent({
        type: 'glass_break',
        intensity: Math.min(1, 0.45 + downwardImpactSpeed / 22),
        pitchSemitoneOffset: 6 - platform.index * 0.6,
        meaningful: true,
        countAsCollision: true,
      });
    } else {
      platform.cracked = true;
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.8, downwardImpactSpeed / 14),
        pitchSemitoneOffset: 4,
        meaningful: downwardImpactSpeed > 1.2,
        countAsCollision: true,
      });
    }
  }

  private spawnPhysicalGlassFragments(platform: GlassPlatform, impactX: number, ballVy: number): void {
    // Keep total active physical shards bounded for clean performance
    while (this.fragments.length > 42) {
      const oldest = this.fragments.shift();
      if (oldest) this.physics.queueRemoveRigidBody(oldest.body.handle);
    }

    const pieces = 6;
    const totalW = platform.halfW * 2;
    const segW = totalW / pieces;
    const startX = ARENA_CENTER_X - platform.halfW;

    for (let i = 0; i < pieces; i++) {
      const fx = startX + (i + 0.5) * segW;
      const distFromHit = fx - impactX;
      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(fx, platform.y)
          .setLinvel(
            Math.sign(distFromHit || 1) * (1.2 + Math.abs(distFromHit) * 0.5),
            ballVy * 0.35 + 1.0
          )
          .setAngvel((i % 2 === 0 ? 1 : -1) * 5.2)
      );
      const hw = segW * 0.42;
      const hh = platform.halfH;
      this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hw, hh)
          .setDensity(0.8)
          .setRestitution(0.3)
          .setFriction(0.2)
          .setCollisionGroups(GlassTowerGame.GROUP_SHARD),
        rb
      );
      this.fragments.push({
        body: rb,
        halfW: hw,
        halfH: hh,
        bornAt: this.physics.time,
      });
    }
  }

  protected onAfterSubstep(_simTime: number, dt: number): void {
    this.timeline.setCompletedStages(this.brokenCount);

    if (this.brokenCount >= this.platforms.length) {
      const p = this.ballBody.translation();
      if (p.y >= 16.4) {
        this.finishSuccess(`Shattered All ${this.platforms.length} Glass Layers!`, this.config.ballColor);
        return;
      }
    }

    // Detect if ball has genuinely come to rest on an unbroken glass layer or floor
    const lv = this.ballBody.linvel();
    const speed = Math.hypot(lv.x, lv.y);
    if (this.physics.time > 1.5 && speed < 0.22) {
      this.lowEnergySettledTimer += dt;
      if (this.lowEnergySettledTimer >= 1.1) {
        if (this.brokenCount >= this.platforms.length) {
          this.finishSuccess(`Shattered All ${this.platforms.length} Glass Layers!`, this.config.ballColor);
        } else {
          this.finishComplete(
            `Stopped at Layer ${this.brokenCount + 1} (${this.brokenCount}/${this.platforms.length} Broken)`,
            this.config.ballColor
          );
        }
      }
    } else {
      this.lowEnergySettledTimer = 0;
    }
  }

  protected onTimeExpired(): void {
    this.finishComplete(`Broke ${this.brokenCount} / ${this.platforms.length} Glass Layers`, this.config.ballColor);
  }

  getRenderState(): RenderFrameState {
    const leftX = ARENA_CENTER_X - this.shaftHalfW;
    const rightX = ARENA_CENTER_X + this.shaftHalfW;

    const segments: RenderSegment[] = [
      { x1: leftX, y1: 2.8, x2: leftX, y2: 17.05, stroke: 'THEME_WALL', lineWidthPx: 14 },
      { x1: rightX, y1: 2.8, x2: rightX, y2: 17.05, stroke: 'THEME_WALL', lineWidthPx: 14 },
      { x1: leftX, y1: 17.05, x2: rightX, y2: 17.05, stroke: 'THEME_WALL', lineWidthPx: 14 },
    ];

    const boxes: RenderBox[] = [];
    for (const p of this.platforms) {
      if (p.broken) continue;
      boxes.push({
        x: ARENA_CENTER_X,
        y: p.y,
        halfW: p.halfW,
        halfH: p.halfH,
        rotation: 0,
        fill: p.cracked ? 'rgba(186, 230, 253, 0.55)' : 'rgba(125, 211, 252, 0.82)',
        stroke: '#E0F2FE',
        lineWidthPx: 2,
      });
    }

    for (const frag of this.fragments) {
      const fp = frag.body.translation();
      boxes.push({
        x: fp.x,
        y: fp.y,
        halfW: frag.halfW,
        halfH: frag.halfH,
        rotation: frag.body.rotation(),
        fill: 'rgba(186, 230, 253, 0.68)',
      });
    }

    const pos = this.ballBody.translation();

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Layers Broken: ${this.brokenCount} / ${this.platforms.length}`,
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
          fill: this.config.ballColor,
          rotation: this.ballBody.rotation(),
        },
      ],
      labels: [],
    };
  }
}
