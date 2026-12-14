import RAPIER from '@dimforge/rapier2d-compat';
import { CollisionDeduplicator } from '../engine/collisions';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderCircle,
  RenderFrameState,
  RenderLabel,
  RenderSegment,
  SimulationConfig,
} from '../engine/types';
import { BaseGameSimulation } from './baseGame';

export const GAME_11_METADATA: GameMetadata = {
  id: 'game-11-gravity-race',
  number: 11,
  name: 'Gravity Race',
  defaultHook: 'Which Path Is Actually Faster?',
  supportsBallSize: false,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 24,
};

interface GravityLane {
  index: number;
  label: string;
  color: string;
  marbleBody: RAPIER.RigidBody;
  marbleCollider: RAPIER.Collider;
  radius: number;
  segments: RenderSegment[];
  finishX: number;
  finishedAt: number | null;
}

/**
 * GAME 11 — Gravity Race
 *
 * Compares 4 distinct physical ramp profiles (Linear Ramp, Brachistochrone Plunge,
 * Wave Track, and Plateau Step) across identical horizontal distance and identical vertical drop.
 * All 4 marbles have strictly identical physical properties (mass, radius, friction, restitution, v0=0)
 * and are released simultaneously under pure gravity. Never forces close finishes.
 */
export class GravityRaceGame extends BaseGameSimulation {
  private readonly lanes: GravityLane[] = [];
  private readonly colliderToLane = new Map<number, GravityLane>();
  private startGates: RAPIER.RigidBody[] = [];
  private released = false;
  private firstWinnerRecorded = false;
  private allFinishedTimer = 0;

  constructor(config: SimulationConfig) {
    super(GAME_11_METADATA, config, { gravityY: 4.8 }); // Clean visual scale for 8.2m horizontal race

    const xStart = 1.25;
    const xFinish = 9.35;
    const xCatchEnd = 9.75;
    const dropHeight = 1.65;
    const marbleRadius = 0.21;

    const profileTypes = this.rng.shuffle([
      {
        name: 'Linear Slope',
        color: COMPETITOR_PALETTE[0],
        evalY: (u: number) => u,
      },
      {
        name: 'Steep Curve',
        color: COMPETITOR_PALETTE[1],
        // Brachistochrone-inspired fast initial descent
        evalY: (u: number) => 1 - Math.pow(1 - u, this.rng.range(2.2, 2.9)),
      },
      {
        name: 'Double Wave',
        color: COMPETITOR_PALETTE[2],
        evalY: (u: number) => u + Math.sin(u * Math.PI * 3) * this.rng.range(0.09, 0.14) * (1 - u * 0.3),
      },
      {
        name: 'Late Plunge',
        color: COMPETITOR_PALETTE[3],
        evalY: (u: number) => 0.35 * u + 0.65 * Math.pow(u, 2.3),
      },
    ]);

    const laneTopYs = [3.35, 6.75, 10.15, 13.55];

    for (let i = 0; i < 4; i++) {
      const y0 = laneTopYs[i];
      const prof = profileTypes[i];
      const segs: RenderSegment[] = [];

      // Sample smooth polyline with 36 physical segments
      const samples = 36;
      const pts: Array<{ x: number; y: number }> = [];
      for (let s = 0; s <= samples; s++) {
        const u = s / samples;
        const px = xStart + (xFinish - xStart) * u;
        const py = y0 + dropHeight * prof.evalY(u);
        pts.push({ x: px, y: py });
      }
      // Level catch shelf + right end stop
      pts.push({ x: xCatchEnd, y: y0 + dropHeight });
      pts.push({ x: xCatchEnd, y: y0 + dropHeight - 0.65 });
      // Left backstop
      this.buildTrackPiece(xStart - 0.15, y0 - 0.6, xStart - 0.15, y0 + 0.1, segs);

      for (let k = 0; k < pts.length - 1; k++) {
        this.buildTrackPiece(pts[k].x, pts[k].y, pts[k + 1].x, pts[k + 1].y, segs);
      }

      // Simultaneous vertical release gate directly in front of marble
      const gate = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(xStart + marbleRadius + 0.24, y0 - 0.22)
      );
      this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.04, 0.35), gate);
      this.startGates.push(gate);

      const { body, collider } = this.physics.createDynamicBall({
        x: xStart + 0.12,
        y: y0 - marbleRadius - 0.07,
        radius: marbleRadius,
        vx: 0,
        vy: 0,
        density: 1.25,
        restitution: 0.18,
        friction: 0.035,
      });

      const lane: GravityLane = {
        index: i,
        label: prof.name,
        color: prof.color,
        marbleBody: body,
        marbleCollider: collider,
        radius: marbleRadius,
        segments: segs,
        finishX: xFinish,
        finishedAt: null,
      };
      this.lanes.push(lane);
      this.colliderToLane.set(collider.handle, lane);
    }
  }

  private buildTrackPiece(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    outSegs: RenderSegment[]
  ): void {
    const cx = (x1 + x2) * 0.5;
    const cy = (y1 + y2) * 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const angle = Math.atan2(y2 - y1, x2 - x1);

    const rb = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle)
    );
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(len * 0.5 + 0.02, 0.055)
        .setRestitution(0.18)
        .setFriction(0.035)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      rb
    );
    outSegs.push({
      x1,
      y1,
      x2,
      y2,
      stroke: 'THEME_WALL',
      lineWidthPx: 11,
    });
  }

  protected onBeforeSubstep(simTime: number): void {
    if (!this.released && simTime >= 0.15) {
      this.released = true;
      for (const g of this.startGates) {
        this.physics.queueRemoveRigidBody(g.handle);
      }
      this.startGates = [];
      for (const l of this.lanes) {
        l.marbleBody.wakeUp();
      }
      this.emitEvent({ type: 'mechanical_click', intensity: 0.65, meaningful: true });
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const lane = this.colliderToLane.get(h1) ?? this.colliderToLane.get(h2);
    if (!lane) return;
    if (!this.deduplicator.canRegisterImpact(lane.marbleCollider.handle, -1100, simTime, 0.25)) return;
    const sp = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (sp > 0.6) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.5, sp / 14),
        pitchSemitoneOffset: lane.index * 2,
        meaningful: true,
        countAsCollision: true,
      });
    }
  }

  protected onAfterSubstep(simTime: number, dt: number): void {
    let finishedCount = 0;
    for (const lane of this.lanes) {
      const p = lane.marbleBody.translation();
      if (lane.finishedAt === null && p.x + lane.radius >= lane.finishX) {
        lane.finishedAt = simTime;
        this.emitEvent({
          type: 'stage_complete',
          intensity: 0.7,
          pitchSemitoneOffset: (4 - finishedCount) * 2,
          meaningful: true,
        });
      }
      if (lane.finishedAt !== null) finishedCount++;
    }

    this.timeline.setCompletedStages(finishedCount);

    if (finishedCount > 0 && !this.firstWinnerRecorded) {
      this.firstWinnerRecorded = true;
    }

    if (this.firstWinnerRecorded) {
      this.allFinishedTimer += dt;
      // Let trailing marbles visibly cross for up to 1.8s or until all finish, then report 1st place winner
      if (finishedCount === this.lanes.length || this.allFinishedTimer >= 2.0) {
        const sorted = [...this.lanes]
          .filter((l) => l.finishedAt !== null)
          .sort((a, b) => a.finishedAt! - b.finishedAt!);
        const winner = sorted[0];
        this.finishSuccess(`${winner.label} Wins (${winner.finishedAt!.toFixed(2)}s)!`, winner.color);
      }
    }
  }

  protected onTimeExpired(): void {
    const sorted = [...this.lanes]
      .filter((l) => l.finishedAt !== null)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    if (sorted.length > 0) {
      this.finishSuccess(`${sorted[0].label} Wins (${sorted[0].finishedAt!.toFixed(2)}s)!`, sorted[0].color);
    } else {
      this.finishFailure('Time Up — No Finisher');
    }
  }

  getRenderState(): RenderFrameState {
    const segments: RenderSegment[] = [];
    const circles: RenderCircle[] = [];
    const labels: RenderLabel[] = [];

    for (const lane of this.lanes) {
      segments.push(...lane.segments);
      // Finish vertical marker per lane
      const lastSeg = lane.segments[lane.segments.length - 3];
      segments.push({
        x1: lane.finishX,
        y1: lastSeg.y2 - 0.65,
        x2: lane.finishX,
        y2: lastSeg.y2,
        stroke: '#34D399',
        lineWidthPx: 5,
      });

      const p = lane.marbleBody.translation();
      circles.push({
        x: p.x,
        y: p.y,
        radius: lane.radius,
        fill: lane.color,
        rotation: lane.marbleBody.rotation(),
      });

      const statusTxt =
        lane.finishedAt !== null ? `${lane.label} — ${lane.finishedAt.toFixed(2)}s` : lane.label;
      labels.push({
        x: 1.35,
        y: lane.segments[1].y1 - 0.45,
        text: statusTxt,
        color: 'THEME_SECONDARY',
        fontSizePx: 28,
        align: 'left',
        weight: 600,
      });
    }

    // Current leader
    let leader = this.lanes[0];
    for (const l of this.lanes) {
      if (l.marbleBody.translation().x > leader.marbleBody.translation().x) leader = l;
    }

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Leading Path: ${leader.label}`,
      result: this.result,
      polygons: [],
      arcs: [],
      boxes: [],
      segments,
      circles,
      labels,
    };
  }
}
