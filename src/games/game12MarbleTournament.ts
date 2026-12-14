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

export const GAME_12_METADATA: GameMetadata = {
  id: 'game-12-marble-tournament',
  number: 12,
  name: 'Marble Tournament',
  defaultHook: 'Which Marble Wins the Championship?',
  supportsBallSize: false,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 40,
};

interface ContenderSpec {
  id: number;
  name: string;
  color: string;
}

interface ActiveRacer {
  spec: ContenderSpec;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
}

/**
 * GAME 12 — Marble Tournament
 *
 * Runs a 3-match championship bracket (Semifinal 1 -> Semifinal 2 -> Championship Final)
 * across 4 physically equivalent marble contenders. Each heat is a genuine Rapier race
 * down a physical pin-and-spinner course; actual finish-line crossing order advances finalists.
 */
export class MarbleTournamentGame extends BaseGameSimulation {
  private readonly contenders: ContenderSpec[];
  private readonly wallSegments: RenderSegment[] = [];
  private readonly pins: Array<{ x: number; y: number; r: number }> = [];
  private readonly spinners: Array<{ body: RAPIER.RigidBody; halfW: number; halfH: number }> = [];
  private readonly finishY = 15.85;
  private matchIndex = 0; // 0 = Semifinal 1, 1 = Semifinal 2, 2 = Final
  private readonly finalists: ContenderSpec[] = [];
  private activeRacers: ActiveRacer[] = [];
  private betweenHeatCooldown = 0;

  constructor(config: SimulationConfig) {
    super(GAME_12_METADATA, config, { gravityY: 11.2 });

    const baseContenders: ContenderSpec[] = [
      { id: 1, name: 'Cyan', color: COMPETITOR_PALETTE[0] },
      { id: 2, name: 'Coral', color: COMPETITOR_PALETTE[1] },
      { id: 3, name: 'Amber', color: COMPETITOR_PALETTE[2] },
      { id: 4, name: 'Emerald', color: COMPETITOR_PALETTE[3] },
    ];
    this.contenders = this.rng.shuffle(baseContenders);

    this.buildTournamentCourse();
    this.startCurrentMatch();
  }

  private buildTournamentCourse(): void {
    const leftX = 1.6;
    const rightX = WORLD_WIDTH - 1.6; // 9.2

    // Closed race stadium
    this.addWall(leftX, 3.0, rightX, 3.0);
    this.addWall(leftX, 3.0, leftX, 16.5);
    this.addWall(rightX, 3.0, rightX, 16.5);
    this.addWall(leftX, 16.5, rightX, 16.5);

    // Symmetric funneling shoulders so left & right lanes are 100% fair
    this.addWall(leftX, 5.2, 4.1, 6.4);
    this.addWall(rightX, 5.2, 6.7, 6.4);

    this.addWall(leftX, 9.8, 4.0, 11.0);
    this.addWall(rightX, 9.8, 6.8, 11.0);

    // Galton-style symmetric physical pins
    const pinRows = [4.4, 7.5, 8.6, 12.1, 13.3, 14.5];
    for (let r = 0; r < pinRows.length; r++) {
      const py = pinRows[r];
      const count = r % 2 === 0 ? 5 : 4;
      const spacing = 1.25;
      const startX = 5.4 - ((count - 1) * spacing) * 0.5;
      for (let c = 0; c < count; c++) {
        const px = startX + c * spacing;
        const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(px, py));
        this.physics.world.createCollider(
          RAPIER.ColliderDesc.ball(0.14).setRestitution(0.78).setFriction(0.03),
          rb
        );
        this.pins.push({ x: px, y: py, r: 0.14 });
      }
    }

    // Two symmetric counter-rotating spinners
    const omega = this.rng.range(2.4, 3.4);
    this.addSpinner(4.3, 6.9, 0.55, 0.08, omega);
    this.addSpinner(6.5, 6.9, 0.55, 0.08, -omega);
    this.addSpinner(5.4, 11.4, 0.72, 0.08, this.rng.sign() * omega);
  }

  private addWall(x1: number, y1: number, x2: number, y2: number): void {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const rb = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle));
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len * 0.5, 0.08)
        .setRestitution(0.72)
        .setFriction(0.03)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    this.wallSegments.push({ x1, y1, x2, y2, stroke: 'THEME_WALL', lineWidthPx: 15 });
  }

  private addSpinner(x: number, y: number, halfW: number, halfH: number, omega: number): void {
    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicVelocityBased().setTranslation(x, y).setAngvel(omega)
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(halfW, halfH).setRestitution(0.8), rb);
    this.spinners.push({ body: rb, halfW, halfH });
  }

  private startCurrentMatch(): void {
    // Clear previous heat bodies
    for (const r of this.activeRacers) {
      this.physics.queueRemoveRigidBody(r.body.handle);
    }
    this.physics.flushRemovals();
    this.activeRacers = [];

    let pair: [ContenderSpec, ContenderSpec];
    if (this.matchIndex === 0) {
      pair = [this.contenders[0], this.contenders[1]];
    } else if (this.matchIndex === 1) {
      pair = [this.contenders[2], this.contenders[3]];
    } else {
      pair = [this.finalists[0], this.finalists[1]];
    }

    // Fair symmetric starting positions mirrored across x = 5.4, with slight seed jitter swap
    const swapSide = this.rng.next() < 0.5;
    const leftSpec = swapSide ? pair[1] : pair[0];
    const rightSpec = swapSide ? pair[0] : pair[1];
    const offset = 0.85;
    const radius = 0.23;

    for (const item of [
      { spec: leftSpec, x: 5.4 - offset },
      { spec: rightSpec, x: 5.4 + offset },
    ]) {
      const { body, collider } = this.physics.createDynamicBall({
        x: item.x,
        y: 3.55,
        radius,
        vx: 0,
        vy: 0.4,
        density: 1.25,
        restitution: 0.74,
        friction: 0.035,
      });
      this.activeRacers.push({ spec: item.spec, body, collider, radius });
    }

    this.emitEvent({ type: 'mechanical_click', intensity: 0.65, meaningful: true });
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const hitRacer = this.activeRacers.find((r) => r.collider.handle === h1 || r.collider.handle === h2);
    if (!hitRacer) return;
    if (!this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.055)) return;

    const sp = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (sp > 1.2) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.8, sp / 15),
        pitchSemitoneOffset: (hitRacer.spec.id - 2) * 2,
        meaningful: true,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(_simTime: number, dt: number): void {
    if (this.betweenHeatCooldown > 0) {
      this.betweenHeatCooldown -= dt;
      if (this.betweenHeatCooldown <= 0) {
        this.startCurrentMatch();
      }
      return;
    }

    for (const r of this.activeRacers) {
      const p = r.body.translation();
      if (p.y + r.radius >= this.finishY) {
        if (this.matchIndex < 2) {
          this.finalists.push(r.spec);
          this.matchIndex += 1;
          this.timeline.setCompletedStages(this.matchIndex);
          this.betweenHeatCooldown = 0.75;
          this.emitEvent({ type: 'stage_complete', intensity: 0.8, meaningful: true });
        } else {
          this.timeline.setCompletedStages(3);
          this.finishSuccess(`${r.spec.name} Wins the Championship!`, r.spec.color);
        }
        break;
      }
    }
  }

  protected onTimeExpired(): void {
    // Determine leader in current match or tournament state honestly
    if (this.activeRacers.length >= 2) {
      const sorted = [...this.activeRacers].sort(
        (a, b) => b.body.translation().y - a.body.translation().y
      );
      if (this.matchIndex === 2) {
        this.finishComplete(`${sorted[0].spec.name} Leads Final at Timeout`, sorted[0].spec.color);
        return;
      }
    }
    this.finishFailure('Tournament Time Limit Reached');
  }

  getRenderState(): RenderFrameState {
    const matchTitle =
      this.matchIndex === 0
        ? `Semifinal 1: ${this.contenders[0].name} vs ${this.contenders[1].name}`
        : this.matchIndex === 1
        ? `Semifinal 2: ${this.contenders[2].name} vs ${this.contenders[3].name}`
        : `Final: ${this.finalists[0]?.name ?? ''} vs ${this.finalists[1]?.name ?? ''}`;

    const segments: RenderSegment[] = [
      ...this.wallSegments,
      {
        x1: 1.7,
        y1: this.finishY,
        x2: WORLD_WIDTH - 1.7,
        y2: this.finishY,
        stroke: '#34D399',
        lineWidthPx: 6,
      },
    ];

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

    const circles: RenderCircle[] = [
      ...this.pins.map((p) => ({ x: p.x, y: p.y, radius: p.r, fill: 'THEME_MUTED' })),
      ...this.activeRacers.map((r) => {
        const p = r.body.translation();
        return {
          x: p.x,
          y: p.y,
          radius: r.radius,
          fill: r.spec.color,
          rotation: r.body.rotation(),
        };
      }),
    ];

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: matchTitle,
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
