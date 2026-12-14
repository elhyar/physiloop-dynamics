import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { MultiplicationController } from '../engine/multiplication';
import { PhysicsEngine } from '../engine/physics';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderCircle,
  RenderFrameState,
  RenderLabel,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_15_METADATA: GameMetadata = {
  id: 'game-15-multiplication-gate',
  number: 15,
  name: 'Multiplication Gate',
  defaultHook: 'Which Gate Will Create More Balls?',
  supportsBallSize: false,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Arena Cap',
  defaultTargetQuantity: 240,
  minTargetQuantity: 80,
  maxTargetQuantity: 360,
  targetQuantityStep: 40,
  defaultDurationSeconds: 36,
};

interface PhysicalGate {
  id: number;
  factor: 2 | 3;
  label: string;
  color: string;
  baseX: number;
  baseY: number;
  currentX: number;
  currentY: number;
  halfWidth: number;
  oscAmp: number;
  oscFreq: number;
  oscPhase: number;
  leftPostBody: RAPIER.RigidBody;
  rightPostBody: RAPIER.RigidBody;
  ballsGeneratedNet: number;
}

/**
 * GAME 15 — Multiplication Gate
 *
 * Inside a closed circular arena, two oscillating physical gates labeled "x2" and "x3"
 * have solid physical end-posts. A ball crossing completely across a gate aperture
 * generates the exact displayed number of replacements (x2 => 2 balls, x3 => 3 balls),
 * requiring spatial separation before re-arming so hovering inside a gate never double-triggers.
 */
export class MultiplicationGateGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.35;
  private readonly outerRing: PhysicalRingHandle;
  private readonly gates: PhysicalGate[] = [];
  private readonly multiplier: MultiplicationController;
  private readonly ballRadius = 0.145;
  private readonly targetCap: number;
  private readonly prevBallSides = new Map<string, number>();
  private gateCrossSeq = 1;

  constructor(config: SimulationConfig) {
    super(GAME_15_METADATA, config, { gravityY: 9.81 });

    this.targetCap = Math.max(60, Math.min(380, Math.round(config.targetQuantity || 240)));
    this.multiplier = new MultiplicationController(this.targetCap + 6);

    this.outerRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.22,
      restitution: 0.96,
      friction: 0.02,
    });

    // Build x2 gate (upper-left/oscillating) and x3 gate (lower-right/oscillating)
    const swapVertical = this.rng.next() < 0.5;
    this.gates.push(
      this.createGate({
        id: 1,
        factor: 2,
        label: '×2',
        color: '#22D3EE',
        baseX: ARENA_CENTER_X - 0.55,
        baseY: ARENA_CENTER_Y + (swapVertical ? 1.25 : -1.25),
        halfWidth: 1.05,
        oscAmp: 1.15,
        oscFreq: this.rng.range(1.4, 2.0),
        oscPhase: this.rng.range(0, Math.PI * 2),
      }),
      this.createGate({
        id: 2,
        factor: 3,
        label: '×3',
        color: '#FBBF24',
        baseX: ARENA_CENTER_X + 0.55,
        baseY: ARENA_CENTER_Y + (swapVertical ? -1.25 : 1.25),
        halfWidth: 0.88,
        oscAmp: 1.15,
        oscFreq: this.rng.range(1.5, 2.1),
        oscPhase: this.rng.range(0, Math.PI * 2),
      })
    );

    // Spawn 2 initial energetic balls
    for (let i = 0; i < 2; i++) {
      const ang = this.rng.range(-Math.PI * 0.8, -Math.PI * 0.2);
      const sp = this.rng.range(9.0, 11.5);
      this.multiplier.spawnInitialBall({
        physics: this.physics,
        x: ARENA_CENTER_X + (i === 0 ? -0.9 : 0.9),
        y: ARENA_CENTER_Y - 2.6,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        radius: this.ballRadius,
        color: config.ballColor,
        restitution: 0.95,
      });
    }
  }

  private createGate(params: {
    id: number;
    factor: 2 | 3;
    label: string;
    color: string;
    baseX: number;
    baseY: number;
    halfWidth: number;
    oscAmp: number;
    oscFreq: number;
    oscPhase: number;
  }): PhysicalGate {
    const x0 = params.baseX + Math.sin(params.oscPhase) * params.oscAmp;
    const postRadius = 0.14;

    const leftPostBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x0 - params.halfWidth, params.baseY)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.ball(postRadius).setRestitution(0.95),
      leftPostBody
    );

    const rightPostBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x0 + params.halfWidth, params.baseY)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.ball(postRadius).setRestitution(0.95),
      rightPostBody
    );

    return {
      ...params,
      currentX: x0,
      currentY: params.baseY,
      leftPostBody,
      rightPostBody,
      ballsGeneratedNet: 0,
    };
  }

  private isValidArenaSpawn = (x: number, y: number, r: number): boolean => {
    const dist = Math.hypot(x - ARENA_CENTER_X, y - ARENA_CENTER_Y);
    if (dist + r > this.arenaRadius - 0.05) return false;
    for (const g of this.gates) {
      const dl = Math.hypot(x - (g.currentX - g.halfWidth), y - g.currentY);
      const dr = Math.hypot(x - (g.currentX + g.halfWidth), y - g.currentY);
      if (dl < r + 0.18 || dr < r + 0.18) return false;
    }
    return true;
  };

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const b = this.multiplier.getBallByCollider(h1) ?? this.multiplier.getBallByCollider(h2);
    if (!b) return;
    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.06)) return;
    this.emitEvent({
      type: 'bounce',
      intensity: 0.35,
      meaningful: this.multiplier.activeCount <= 6,
      countAsCollision: true,
    });
  }

  protected onBeforeSubstep(simTime: number): void {
    for (const g of this.gates) {
      g.currentX = g.baseX + Math.sin(simTime * g.oscFreq + g.oscPhase) * g.oscAmp;
      g.leftPostBody.setNextKinematicTranslation({
        x: g.currentX - g.halfWidth,
        y: g.currentY,
      });
      g.rightPostBody.setNextKinematicTranslation({
        x: g.currentX + g.halfWidth,
        y: g.currentY,
      });
    }
  }

  protected onAfterSubstep(simTime: number): void {
    this.multiplier.flushDeferredSpawns(simTime, this.physics, this.isValidArenaSpawn);

    const activeBalls = this.multiplier.activePhysicalBalls;
    for (const b of activeBalls) {
      if (b.consumed) continue;
      const p = b.body.translation();
      const lv = b.body.linvel();

      // Check directional crossing across each gate
      for (const g of this.gates) {
        const key = `${b.id}:${g.id}`;
        const signedDy = p.y - g.currentY;
        const withinSpan = Math.abs(p.x - g.currentX) <= g.halfWidth - b.radius * 0.6;
        const prevDy = this.prevBallSides.get(key);

        // Require cooldown clearance since last gate activation
        const lastGateTime = b.gateHistory.get(g.id) ?? -10;
        const canActivate = simTime - lastGateTime >= 0.45 && simTime >= b.spawnProtectionUntil;

        if (
          withinSpan &&
          canActivate &&
          prevDy !== undefined &&
          Math.abs(prevDy) > 0.001 &&
          prevDy * signedDy < 0 &&
          Math.abs(lv.y) > 0.8
        ) {
          const crossId = this.gateCrossSeq++;
          const exitDirY = signedDy >= 0 ? 1 : -1;
          const ok = this.multiplier.multiplyBallExactFactor({
            ball: b,
            factor: g.factor,
            collisionEventKey: `gate-${g.id}-seq-${crossId}`,
            machineCycleId: crossId,
            simTime,
            physics: this.physics,
            spawnCenterX: p.x,
            spawnCenterY: g.currentY + exitDirY * (b.radius * 1.9),
            baseVx: lv.x,
            baseVy: Math.abs(lv.y) * exitDirY,
            protectionDuration: 0.38,
            isValidSpawnPosition: this.isValidArenaSpawn,
            paletteNextColor: () => g.color,
          });

          if (ok) {
            g.ballsGeneratedNet += g.factor - 1;
            this.prevBallSides.delete(key);
            this.emitEvent({
              type: 'multiply_pop',
              intensity: g.factor === 3 ? 0.8 : 0.6,
              pitchSemitoneOffset: g.factor === 3 ? 5 : 0,
              meaningful: true,
              countAsCollision: true,
            });
            break;
          }
        } else {
          this.prevBallSides.set(key, signedDy);
        }
      }

      if (!b.consumed) {
        enforceCircularContainment({
          body: b.body,
          ballRadius: b.radius,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius: this.arenaRadius,
          restitution: 0.95,
        });

        const sp = Math.hypot(lv.x, lv.y);
        if (sp > 24) {
          PhysicsEngine.clampBodySpeed(b.body, 24);
        } else if (sp > 0.2 && sp < 6.5) {
          // Maintain lively bounce without altering direction
          const scale = 6.5 / sp;
          b.body.setLinvel({ x: lv.x * scale, y: lv.y * scale }, true);
        }
      }
    }

    const total = this.multiplier.activeCount;
    this.timeline.setCompletedStages(Math.floor((total / this.targetCap) * 10));

    if (total >= this.targetCap) {
      this.concludeByGateWinner();
    }
  }

  private concludeByGateWinner(): void {
    const g2 = this.gates[0];
    const g3 = this.gates[1];
    if (g2.ballsGeneratedNet > g3.ballsGeneratedNet) {
      this.finishSuccess(`Gate ×2 Wins (+${g2.ballsGeneratedNet} vs +${g3.ballsGeneratedNet})!`, g2.color);
    } else if (g3.ballsGeneratedNet > g2.ballsGeneratedNet) {
      this.finishSuccess(`Gate ×3 Wins (+${g3.ballsGeneratedNet} vs +${g2.ballsGeneratedNet})!`, g3.color);
    } else {
      this.finishComplete(`Tie! Both Gates Added +${g2.ballsGeneratedNet}`, COMPETITOR_PALETTE[3]);
    }
  }

  protected onTimeExpired(): void {
    this.concludeByGateWinner();
  }

  getRenderState(): RenderFrameState {
    const segments: RenderSegment[] = [];
    const circles: RenderCircle[] = [];
    const labels: RenderLabel[] = [];

    for (const g of this.gates) {
      segments.push({
        x1: g.currentX - g.halfWidth,
        y1: g.currentY,
        x2: g.currentX + g.halfWidth,
        y2: g.currentY,
        stroke: g.color,
        lineWidthPx: 10,
        opacity: 0.9,
      });
      circles.push(
        { x: g.currentX - g.halfWidth, y: g.currentY, radius: 0.14, fill: 'THEME_WALL' },
        { x: g.currentX + g.halfWidth, y: g.currentY, radius: 0.14, fill: 'THEME_WALL' }
      );
      labels.push({
        x: g.currentX,
        y: g.currentY - 0.34,
        text: `${g.label} (+${g.ballsGeneratedNet})`,
        color: g.color,
        fontSizePx: 34,
        weight: 700,
      });
    }

    for (const b of this.multiplier.activePhysicalBalls) {
      const p = b.body.translation();
      circles.push({
        x: p.x,
        y: p.y,
        radius: b.radius,
        fill: b.color,
      });
    }

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Balls: ${this.multiplier.activeCount} / ${this.targetCap}`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.outerRing, 'THEME_WALL'),
      boxes: [],
      segments,
      circles,
      labels,
    };
  }
}
