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

export const GAME_10_METADATA: GameMetadata = {
  id: 'game-10-marble-survival',
  number: 10,
  name: 'Marble Survival Race',
  defaultHook: 'Only One Marble Can Survive!',
  supportsBallSize: false,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 34,
};

const COMPETITOR_NAMES = ['Cyan', 'Coral', 'Amber', 'Emerald', 'Sky', 'Orange', 'Pink', 'Lime'];

interface SurvivalMarble {
  id: number;
  name: string;
  color: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
  eliminated: boolean;
  reachedSanctuary: boolean;
}

interface EliminationZone {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

interface SlidingGate {
  body: RAPIER.RigidBody;
  baseX: number;
  y: number;
  halfW: number;
  halfH: number;
  amplitude: number;
  freq: number;
  phase: number;
}

/**
 * GAME 10 — Marble Survival Race
 *
 * Eight competing marbles navigate a physical multi-stage obstacle gauntlet containing
 * reciprocating gates, rotating bars, ramps, and clearly marked red physical elimination zones.
 * Competitors are eliminated ONLY when entering an explicit physical elimination zone.
 */
export class MarbleSurvivalRaceGame extends BaseGameSimulation {
  private readonly marbles: SurvivalMarble[] = [];
  private readonly marbleByCollider = new Map<number, SurvivalMarble>();
  private readonly staticSegments: RenderSegment[] = [];
  private readonly eliminationZones: EliminationZone[] = [];
  private readonly slidingGates: SlidingGate[] = [];
  private readonly spinners: Array<{ body: RAPIER.RigidBody; halfW: number; halfH: number }> = [];
  private startGate: RAPIER.RigidBody | null = null;
  private gateOpened = false;
  private readonly sanctuaryY = 15.95;

  constructor(config: SimulationConfig) {
    super(GAME_10_METADATA, config, { gravityY: 9.81 });

    const leftX = 1.0;
    const rightX = WORLD_WIDTH - 1.0; // 9.8

    // Closed outer walls & sanctuary floor
    this.addRamp(leftX, 2.75, rightX, 2.75);
    this.addRamp(leftX, 2.75, leftX, 16.8);
    this.addRamp(rightX, 2.75, rightX, 16.8);
    this.addRamp(leftX, 16.8, rightX, 16.8);

    // Stage 1 (y ~ 5.5): Angled funnel shoulders feeding past a sliding sweeper gate with side hazard zones
    this.addRamp(leftX, 4.3, 3.3, 5.2);
    this.addRamp(rightX, 4.3, 7.5, 5.2);
    this.eliminationZones.push({ x: 1.65, y: 6.25, halfW: 0.58, halfH: 0.25 });
    this.eliminationZones.push({ x: 9.15, y: 6.25, halfW: 0.58, halfH: 0.25 });

    this.addSlidingGate(5.4, 5.85, 1.15, 0.1, 1.55, this.rng.range(1.7, 2.4), this.rng.range(0, Math.PI * 2));

    // Stage 2 (y ~ 8.8): Central hazard island + dual rotating bars
    this.eliminationZones.push({ x: 5.4, y: 8.85, halfW: 0.82, halfH: 0.22 });
    this.addRamp(leftX, 7.4, 3.0, 8.3);
    this.addRamp(rightX, 7.4, 7.8, 8.3);
    this.addSpinner(3.45, 9.25, 0.82, 0.08, this.rng.sign() * this.rng.range(2.2, 3.2));
    this.addSpinner(7.35, 9.25, 0.82, 0.08, -this.rng.sign() * this.rng.range(2.2, 3.2));

    // Stage 3 (y ~ 12.2): Converging chutes with lateral elimination pockets + reciprocating blocker
    this.addRamp(3.4, 10.7, 1.9, 11.7);
    this.addRamp(7.4, 10.7, 8.9, 11.7);
    this.eliminationZones.push({ x: 1.65, y: 12.35, halfW: 0.6, halfH: 0.26 });
    this.eliminationZones.push({ x: 9.15, y: 12.35, halfW: 0.6, halfH: 0.26 });
    this.addRamp(1.0, 12.9, 4.1, 14.3);
    this.addRamp(9.8, 12.9, 6.7, 14.3);

    // Stage 4 (y ~ 14.9): Final narrow survival bridge with central sweeper & flanking elimination traps
    this.eliminationZones.push({ x: 2.35, y: 15.35, halfW: 1.15, halfH: 0.24 });
    this.eliminationZones.push({ x: 8.45, y: 15.35, halfW: 1.15, halfH: 0.24 });
    this.addSlidingGate(5.4, 14.85, 0.72, 0.09, 1.05, this.rng.range(1.9, 2.7), this.rng.range(0, Math.PI * 2));

    // Starting bar
    this.startGate = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(5.4, 3.65));
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(4.2, 0.08), this.startGate);

    const order = this.rng.shuffle([0, 1, 2, 3, 4, 5, 6, 7]);
    const spacing = 0.64;
    const x0 = 5.4 - ((order.length - 1) * spacing) * 0.5;
    const radius = 0.20;

    for (let s = 0; s < order.length; s++) {
      const idx = order[s];
      const { body, collider } = this.physics.createDynamicBall({
        x: x0 + s * spacing,
        y: 3.3,
        radius,
        vx: 0,
        vy: 0,
        density: 1.2,
        restitution: 0.72,
        friction: 0.04,
      });
      const m: SurvivalMarble = {
        id: idx + 1,
        name: COMPETITOR_NAMES[idx],
        color: COMPETITOR_PALETTE[idx],
        body,
        collider,
        radius,
        eliminated: false,
        reachedSanctuary: false,
      };
      this.marbles.push(m);
      this.marbleByCollider.set(collider.handle, m);
    }
  }

  private addRamp(x1: number, y1: number, x2: number, y2: number): void {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const rot = Math.atan2(y2 - y1, x2 - x1);
    const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(rot));
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len * 0.5, 0.08)
        .setRestitution(0.68)
        .setFriction(0.04)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    this.staticSegments.push({ x1, y1, x2, y2, stroke: 'THEME_WALL', lineWidthPx: 15 });
  }

  private addSlidingGate(
    baseX: number,
    y: number,
    halfW: number,
    halfH: number,
    amplitude: number,
    freq: number,
    phase: number
  ): void {
    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(baseX + Math.sin(phase) * amplitude, y)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfW, halfH).setRestitution(0.8).setFriction(0.05),
      rb
    );
    this.slidingGates.push({ body: rb, baseX, y, halfW, halfH, amplitude, freq, phase });
  }

  private addSpinner(x: number, y: number, halfW: number, halfH: number, omega: number): void {
    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicVelocityBased()
        .setTranslation(x, y)
        .setRotation(this.rng.range(0, Math.PI))
        .setAngvel(omega)
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(halfW, halfH).setRestitution(0.78), rb);
    this.spinners.push({ body: rb, halfW, halfH });
  }

  protected onBeforeSubstep(simTime: number): void {
    if (!this.gateOpened && simTime >= 0.16 && this.startGate) {
      this.gateOpened = true;
      this.physics.queueRemoveRigidBody(this.startGate.handle);
      this.startGate = null;
      this.emitEvent({ type: 'mechanical_click', intensity: 0.55, meaningful: true });
    }

    for (const g of this.slidingGates) {
      const nx = g.baseX + Math.sin(simTime * g.freq + g.phase) * g.amplitude;
      g.body.setNextKinematicTranslation({ x: nx, y: g.y });
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const m = this.marbleByCollider.get(h1) ?? this.marbleByCollider.get(h2);
    if (!m || m.eliminated) return;
    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.06)) return;

    const sp = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (sp > 1.4) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.75, sp / 16),
        pitchSemitoneOffset: (m.id - 4) * 1.2,
        meaningful: sp > 2.4,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(): void {
    for (const m of this.marbles) {
      if (m.eliminated) continue;
      const p = m.body.translation();

      // Check physical overlap with designated red elimination zones
      for (const ez of this.eliminationZones) {
        if (
          Math.abs(p.x - ez.x) <= ez.halfW + m.radius * 0.45 &&
          Math.abs(p.y - ez.y) <= ez.halfH + m.radius * 0.45
        ) {
          m.eliminated = true;
          this.marbleByCollider.delete(m.collider.handle);
          this.physics.queueRemoveRigidBody(m.body.handle);
          this.emitEvent({
            type: 'elimination',
            intensity: 0.75,
            meaningful: true,
          });
          break;
        }
      }

      if (!m.eliminated && p.y >= this.sanctuaryY) {
        m.reachedSanctuary = true;
      }
    }

    const alive = this.marbles.filter((m) => !m.eliminated);
    this.timeline.setCompletedStages(this.marbles.length - alive.length);

    if (alive.length === 1) {
      this.finishSuccess(`${alive[0].name} Is the Sole Survivor!`, alive[0].color);
    } else if (alive.length === 0) {
      this.finishFailure('Zero Marbles Survived!');
    } else if (alive.every((m) => m.reachedSanctuary)) {
      // First into sanctuary or multiple survivors
      this.finishComplete(`${alive.length} Marbles Survived (${alive[0].name} First)!`, alive[0].color);
    }
  }

  protected onTimeExpired(): void {
    const alive = this.marbles.filter((m) => !m.eliminated);
    if (alive.length === 1) {
      this.finishSuccess(`${alive[0].name} Is the Sole Survivor!`, alive[0].color);
    } else if (alive.length > 1) {
      this.finishComplete(`${alive.length} Survivors Remained!`, alive[0].color);
    } else {
      this.finishFailure('No Survivors!');
    }
  }

  getRenderState(): RenderFrameState {
    const boxes: RenderBox[] = [
      ...this.eliminationZones.map((ez) => ({
        x: ez.x,
        y: ez.y,
        halfW: ez.halfW,
        halfH: ez.halfH,
        rotation: 0,
        fill: 'rgba(248, 113, 113, 0.85)',
        stroke: '#FCA5A5',
        lineWidthPx: 2,
      })),
      ...this.slidingGates.map((g) => {
        const p = g.body.translation();
        return {
          x: p.x,
          y: p.y,
          halfW: g.halfW,
          halfH: g.halfH,
          rotation: 0,
          fill: 'THEME_WALL',
        };
      }),
      ...this.spinners.map((s) => {
        const p = s.body.translation();
        return {
          x: p.x,
          y: p.y,
          halfW: s.halfW,
          halfH: s.halfH,
          rotation: s.body.rotation(),
          fill: 'THEME_WALL',
        };
      }),
    ];

    const segments: RenderSegment[] = [
      ...this.staticSegments,
      {
        x1: 1.1,
        y1: this.sanctuaryY,
        x2: WORLD_WIDTH - 1.1,
        y2: this.sanctuaryY,
        stroke: '#34D399',
        lineWidthPx: 5,
        opacity: 0.75,
      },
    ];

    const alive = this.marbles.filter((m) => !m.eliminated);
    const circles: RenderCircle[] = alive.map((m) => {
      const p = m.body.translation();
      return {
        x: p.x,
        y: p.y,
        radius: m.radius,
        fill: m.color,
        rotation: m.body.rotation(),
      };
    });

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Survivors: ${alive.length} / ${this.marbles.length}`,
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
