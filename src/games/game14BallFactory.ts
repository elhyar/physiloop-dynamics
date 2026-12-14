import RAPIER from '@dimforge/rapier2d-compat';
import { MultiplicationController } from '../engine/multiplication';
import { PhysicsEngine } from '../engine/physics';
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

export const GAME_14_METADATA: GameMetadata = {
  id: 'game-14-ball-factory',
  number: 14,
  name: 'Ball Factory',
  defaultHook: 'How Many Balls Can This Machine Create?',
  supportsBallSize: false,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Target Balls',
  defaultTargetQuantity: 120,
  minTargetQuantity: 30,
  maxTargetQuantity: 240,
  targetQuantityStep: 30,
  defaultDurationSeconds: 38,
};

interface MechanicalPressStage {
  stageIndex: number;
  centerX: number;
  centerY: number;
  leftJaw: RAPIER.RigidBody;
  rightJaw: RAPIER.RigidBody;
  bottomGate: RAPIER.RigidBody;
  jawHalfW: number;
  jawHalfH: number;
  cyclePeriod: number;
  phaseOffset: number;
  lastCompressedCycleId: number;
}

/**
 * GAME 14 — Ball Factory
 *
 * A physical multi-stage mechanical factory containing feed rollers, angled chutes,
 * reciprocating compression presses, and high-restitution bottom bounce bumpers that launch
 * balls back through upper stages.
 *
 * Strictly obeys Section 7:
 * - Each compression stage runs an understandable mechanical cycle (Intake -> Compress -> Release).
 * - When jaws close WITHOUT a trapped ball inside, ZERO balls are generated.
 * - Each valid ball physically trapped inside the jaws at peak compression is consumed and
 *   replaced by EXACTLY TWO validated balls (net +1), protected for that machineCycleId.
 */
export class BallFactoryGame extends BaseGameSimulation {
  private readonly leftX = 1.05;
  private readonly rightX = WORLD_WIDTH - 1.05; // 9.75
  private readonly topY = 2.9;
  private readonly bottomY = 16.8;
  private readonly wallSegments: RenderSegment[] = [];
  private readonly rollers: Array<{ body: RAPIER.RigidBody; radius: number }> = [];
  private readonly presses: MechanicalPressStage[] = [];
  private readonly launchPaddles: Array<{ body: RAPIER.RigidBody; halfW: number; halfH: number }> = [];
  private readonly multiplier: MultiplicationController;
  private readonly ballRadius = 0.165;
  private readonly targetBalls: number;

  constructor(config: SimulationConfig) {
    super(GAME_14_METADATA, config, { gravityY: 9.81 });

    this.targetBalls = Math.max(20, Math.min(250, Math.round(config.targetQuantity || 120)));
    this.multiplier = new MultiplicationController(Math.max(260, this.targetBalls + 20));

    // Closed factory housing
    this.addChute(this.leftX, this.topY, this.rightX, this.topY);
    this.addChute(this.leftX, this.topY, this.leftX, this.bottomY);
    this.addChute(this.rightX, this.topY, this.rightX, this.bottomY);
    this.addChute(this.leftX, this.bottomY, this.rightX, this.bottomY);

    // Stage 1 Upper Hopper & Feed Rollers -> Upper Press at (5.4, 6.3)
    this.addChute(2.2, 4.1, 4.35, 5.25);
    this.addChute(8.6, 4.1, 6.45, 5.25);
    this.addRoller(4.55, 4.65, 0.28, 3.8);
    this.addRoller(6.25, 4.65, 0.28, -3.8);
    this.presses.push(this.createPressStage(0, 5.4, 6.25, this.rng.range(1.75, 2.05), 0.0));

    // Splitter divider guiding output of Press 1 into dual lower Presses 2A & 2B
    this.addChute(5.4, 7.45, 3.55, 8.75);
    this.addChute(5.4, 7.45, 7.25, 8.75);
    this.addChute(1.05, 8.2, 2.35, 9.15);
    this.addChute(9.75, 8.2, 8.45, 9.15);

    const lowerPeriod = this.rng.range(1.85, 2.15);
    this.presses.push(this.createPressStage(1, 3.35, 10.15, lowerPeriod, 0.35));
    this.presses.push(this.createPressStage(2, 7.45, 10.15, lowerPeriod, 0.85));

    // Lower return chutes feeding rotating paddle launchers that physically bat balls up side chimneys!
    this.addChute(3.35, 11.4, 2.15, 13.6);
    this.addChute(7.45, 11.4, 8.65, 13.6);
    this.addChute(5.4, 12.2, 3.6, 14.3);
    this.addChute(5.4, 12.2, 7.2, 14.3);

    // Sloped V-floor wedges so no ball stalls in dead corners — every ball rolls into a launcher wheel
    this.addChute(1.05, 15.6, 2.15, 16.55);
    this.addChute(3.85, 16.1, 2.65, 16.65);
    this.addChute(3.85, 16.1, 5.1, 16.65);
    this.addChute(6.95, 16.1, 5.7, 16.65);
    this.addChute(6.95, 16.1, 8.15, 16.65);
    this.addChute(9.75, 15.6, 8.65, 16.55);

    // High-speed physical paddle wheels launching balls naturally upward back into upper hoppers!
    this.addPaddleWheel(2.35, 15.35, 1.08, 9.2);
    this.addPaddleWheel(8.45, 15.35, 1.08, -9.2);
    this.addPaddleWheel(5.4, 15.45, 1.12, this.rng.sign() * 8.8);

    // Seed factory with 3 initial raw balls dropping into the upper feed hopper & rollers
    for (let i = 0; i < 3; i++) {
      this.multiplier.spawnInitialBall({
        physics: this.physics,
        x: 5.4 + (i - 1) * 0.42,
        y: 3.75,
        vx: this.rng.range(-0.8, 0.8),
        vy: 2.4,
        radius: this.ballRadius,
        color: config.ballColor,
        restitution: 0.88,
      });
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const b = this.multiplier.getBallByCollider(h1) ?? this.multiplier.getBallByCollider(h2);
    if (!b) return;
    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.065)) return;
    this.emitEvent({
      type: 'bounce',
      intensity: 0.35,
      meaningful: this.multiplier.activeCount <= 6,
      countAsCollision: true,
    });
  }

  private addChute(x1: number, y1: number, x2: number, y2: number): void {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle));
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len * 0.5, 0.08)
        .setRestitution(0.86)
        .setFriction(0.04)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    this.wallSegments.push({ x1, y1, x2, y2, stroke: 'THEME_WALL', lineWidthPx: 15 });
  }

  private addRoller(x: number, y: number, radius: number, omega: number): void {
    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(x, y).setAngvel(omega)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.ball(radius)
        .setRestitution(0.75)
        .setFriction(0.35)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    this.rollers.push({ body: rb, radius });
  }

  private addPaddleWheel(x: number, y: number, armHalfW: number, omega: number): void {
    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(x, y).setAngvel(omega)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(armHalfW, 0.09).setRestitution(1.05).setFriction(0.1),
      rb
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.09, armHalfW).setRestitution(1.05).setFriction(0.1),
      rb
    );
    this.launchPaddles.push({ body: rb, halfW: armHalfW, halfH: 0.09 });
  }

  private createPressStage(
    stageIndex: number,
    centerX: number,
    centerY: number,
    cyclePeriod: number,
    phaseOffset: number
  ): MechanicalPressStage {
    const jawHalfW = 0.22;
    const jawHalfH = 0.48;

    const leftJaw = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(centerX - 1.15, centerY)
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(jawHalfW, jawHalfH).setRestitution(0.4), leftJaw);

    const rightJaw = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(centerX + 1.15, centerY)
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(jawHalfW, jawHalfH).setRestitution(0.4), rightJaw);

    const bottomGate = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(centerX, centerY + jawHalfH + 0.07)
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.07).setRestitution(0.5), bottomGate);

    return {
      stageIndex,
      centerX,
      centerY,
      leftJaw,
      rightJaw,
      bottomGate,
      jawHalfW,
      jawHalfH,
      cyclePeriod,
      phaseOffset,
      lastCompressedCycleId: -1,
    };
  }

  private isValidFactorySpawn = (x: number, y: number, r: number): boolean => {
    if (x - r < this.leftX + 0.1 || x + r > this.rightX - 0.1) return false;
    if (y - r < this.topY + 0.1 || y + r > this.bottomY - 0.1) return false;
    return true;
  };

  protected onBeforeSubstep(simTime: number): void {
    for (const pr of this.presses) {
      const totalCycles = (simTime + pr.phaseOffset) / pr.cyclePeriod;
      const cycleNumber = Math.floor(totalCycles);
      const phase = totalCycles - cycleNumber; // [0, 1)

      // Cycle profile:
      // [0.00..0.48]: Intake (jaws wide open, bottom gate closed)
      // [0.48..0.68]: Compress (jaws close inward, bottom gate closed)
      // [0.68..1.00]: Release (jaws retract, bottom gate slides open so balls drop cleanly)
      let halfGap = 0.92;
      let gateOffsetX = 0;

      if (phase < 0.48) {
        halfGap = 0.92;
        gateOffsetX = 0;
      } else if (phase < 0.68) {
        const t = (phase - 0.48) / 0.20;
        halfGap = 0.92 - t * 0.64; // Narrows down to 0.28m
        gateOffsetX = 0;
      } else {
        const t = (phase - 0.68) / 0.32;
        halfGap = 0.28 + t * 0.64;
        gateOffsetX = Math.sin(Math.min(1, t * 1.6) * Math.PI) * 1.55; // Slides open to drop output
      }

      pr.leftJaw.setNextKinematicTranslation({
        x: pr.centerX - halfGap - pr.jawHalfW,
        y: pr.centerY,
      });
      pr.rightJaw.setNextKinematicTranslation({
        x: pr.centerX + halfGap + pr.jawHalfW,
        y: pr.centerY,
      });
      pr.bottomGate.setNextKinematicTranslation({
        x: pr.centerX + gateOffsetX,
        y: pr.centerY + pr.jawHalfH + 0.07,
      });

      // Trigger mechanical compression check ONCE per cycle at peak compression (phase >= 0.65)
      if (phase >= 0.65 && pr.lastCompressedCycleId !== cycleNumber) {
        pr.lastCompressedCycleId = cycleNumber;
        this.executeMechanicalCompression(pr, cycleNumber, simTime);
      }
    }
  }

  private executeMechanicalCompression(
    pr: MechanicalPressStage,
    cycleNumber: number,
    simTime: number
  ): void {
    const machineCycleId = pr.stageIndex * 100000 + cycleNumber;
    const ballsInChamber = this.multiplier.activePhysicalBalls.filter((b) => {
      const p = b.body.translation();
      return (
        Math.abs(p.x - pr.centerX) <= 0.72 &&
        Math.abs(p.y - pr.centerY) <= pr.jawHalfH + 0.05
      );
    });

    // Empty machine cycle => produces ZERO balls!
    if (ballsInChamber.length === 0) {
      return;
    }

    let crushedAny = false;
    for (const trappedBall of ballsInChamber) {
      const ok = this.multiplier.crushAndSplitOneToTwo({
        ball: trappedBall,
        collisionEventKey: `factory-press-${pr.stageIndex}-cycle-${cycleNumber}-ball-${trappedBall.id}`,
        machineCycleId,
        simTime,
        physics: this.physics,
        spawnCenterX: pr.centerX,
        spawnCenterY: pr.centerY + pr.jawHalfH + 0.36,
        baseVx: this.rng.range(-1.4, 1.4),
        baseVy: 3.4,
        protectionDuration: 0.45,
        isValidSpawnPosition: this.isValidFactorySpawn,
        paletteNextColor: (idx) => COMPETITOR_PALETTE[idx % COMPETITOR_PALETTE.length],
      });
      if (ok) crushedAny = true;
    }

    if (crushedAny) {
      this.emitEvent({
        type: 'metallic_crush',
        intensity: 0.75,
        pitchSemitoneOffset: pr.stageIndex * 2,
        meaningful: true,
        countAsCollision: true,
      });
      this.emitEvent({
        type: 'multiply_pop',
        intensity: 0.65,
        pitchSemitoneOffset: Math.min(12, (this.multiplier.activeCount / this.targetBalls) * 10),
        meaningful: true,
      });
    }
  }

  protected onAfterSubstep(simTime: number): void {
    this.multiplier.flushDeferredSpawns(simTime, this.physics, this.isValidFactorySpawn);

    for (const b of this.multiplier.activePhysicalBalls) {
      const p = b.body.translation();
      const minX = this.leftX + b.radius + 0.04;
      const maxX = this.rightX - b.radius - 0.04;
      const minY = this.topY + b.radius + 0.04;
      const maxY = this.bottomY - b.radius - 0.04;
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) {
        b.body.setTranslation(
          {
            x: Math.max(minX, Math.min(maxX, p.x)),
            y: Math.max(minY, Math.min(maxY, p.y)),
          },
          true
        );
      }
      PhysicsEngine.clampBodySpeed(b.body, 25);
    }

    const count = this.multiplier.activeCount;
    this.timeline.setCompletedStages(Math.floor((count / this.targetBalls) * 10));

    if (count >= this.targetBalls) {
      this.finishSuccess(`Factory Produced ${count} Balls!`, '#34D399');
    }
  }

  protected onTimeExpired(): void {
    const count = this.multiplier.activeCount;
    this.finishComplete(`Factory Output: ${count} Balls!`, this.config.ballColor);
  }

  getRenderState(): RenderFrameState {
    const boxes: RenderBox[] = [];

    for (const pr of this.presses) {
      const lp = pr.leftJaw.translation();
      const rp = pr.rightJaw.translation();
      const gp = pr.bottomGate.translation();
      boxes.push(
        {
          x: lp.x,
          y: lp.y,
          halfW: pr.jawHalfW,
          halfH: pr.jawHalfH,
          rotation: 0,
          fill: '#FBBF24',
        },
        {
          x: rp.x,
          y: rp.y,
          halfW: pr.jawHalfW,
          halfH: pr.jawHalfH,
          rotation: 0,
          fill: '#FBBF24',
        },
        {
          x: gp.x,
          y: gp.y,
          halfW: 0.95,
          halfH: 0.07,
          rotation: 0,
          fill: 'THEME_MUTED',
        }
      );
    }

    for (const pw of this.launchPaddles) {
      const p = pw.body.translation();
      const rot = pw.body.rotation();
      boxes.push(
        { x: p.x, y: p.y, halfW: pw.halfW, halfH: pw.halfH, rotation: rot, fill: 'THEME_WALL' },
        { x: p.x, y: p.y, halfW: pw.halfH, halfH: pw.halfW, rotation: rot, fill: 'THEME_WALL' }
      );
    }

    const circles: RenderCircle[] = [
      ...this.rollers.map((r) => {
        const p = r.body.translation();
        return {
          x: p.x,
          y: p.y,
          radius: r.radius,
          fill: 'THEME_MUTED',
          rotation: r.body.rotation(),
        };
      }),
      ...this.multiplier.activePhysicalBalls.map((b) => {
        const p = b.body.translation();
        return {
          x: p.x,
          y: p.y,
          radius: b.radius,
          fill: b.color,
        };
      }),
    ];

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Balls Created: ${this.multiplier.activeCount} / ${this.targetBalls}`,
      result: this.result,
      polygons: [],
      arcs: [],
      boxes,
      segments: this.wallSegments,
      circles,
      labels: [],
    };
  }
}
