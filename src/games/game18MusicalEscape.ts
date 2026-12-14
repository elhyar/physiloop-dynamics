import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  RingEscapeTracker,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import {
  GameMetadata,
  RenderArc,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_18_METADATA: GameMetadata = {
  id: 'game-18-musical-escape',
  number: 18,
  name: 'Musical Escape',
  defaultHook: 'Can the Ball Finish the Melody and Escape?',
  supportsBallSize: true,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 38,
};

/**
 * Verified public-domain classical themes & original procedural motifs (MIDI note sequences):
 * 1. Beethoven — Ode to Joy (Symphony No. 9, 1824, Public Domain)
 * 2. J.S. Bach — Prelude in C Major BWV 846 (1722, Public Domain)
 * 3. W.A. Mozart — Eine kleine Nachtmusik K. 525 (1787, Public Domain)
 * 4. Original Procedural Pentatonic Ascending Motif
 */
const PUBLIC_DOMAIN_MELODIES: Array<{ title: string; notes: number[] }> = [
  {
    title: 'Ode to Joy',
    notes: [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62, 64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 62, 60, 60],
  },
  {
    title: 'Bach Prelude',
    notes: [60, 64, 67, 72, 76, 67, 72, 76, 60, 62, 69, 74, 77, 69, 74, 77, 59, 62, 67, 74, 77, 67, 74, 77, 60, 64, 67, 72, 76, 72],
  },
  {
    title: 'Mozart Serenade',
    notes: [67, 62, 67, 62, 67, 62, 67, 71, 74, 72, 69, 72, 69, 72, 69, 66, 69, 62, 67, 67, 71, 69, 67, 67, 66, 66, 69, 72, 66, 67],
  },
  {
    title: 'Harmonic Cascade',
    notes: [60, 63, 67, 70, 72, 75, 79, 75, 72, 70, 67, 63, 62, 65, 69, 72, 74, 77, 81, 77, 74, 72, 69, 65, 67, 71, 74, 79, 83, 84],
  },
];

interface EscapeRingSlot {
  ring: PhysicalRingHandle;
  escapeTracker: RingEscapeTracker;
  removed: boolean;
  color: string;
}

/**
 * GAME 18 — Musical Escape
 *
 * One dynamic ball bounces under real gravity inside 4 concentric rotating rings with
 * genuine physical openings. Every eligible physical bounce plays the next note of a
 * verified public-domain or procedural melody.
 * A ring is removed ONLY when the entire ball collider physically escapes through its opening.
 * Never guides the ball toward openings to synchronize music!
 */
export class MusicalEscapeGame extends BaseGameSimulation {
  private readonly ringSlots: EscapeRingSlot[] = [];
  private readonly outerCatchBoundary: PhysicalRingHandle;
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly ballRadius: number;
  private readonly melody: { title: string; notes: number[] };
  private noteCursor = 0;
  private escapedRings = 0;

  constructor(config: SimulationConfig) {
    super(GAME_18_METADATA, config, { gravityY: 9.81 });

    this.ballRadius = 0.20 * config.ballSizeMultiplier;
    this.melody = this.rng.pick(PUBLIC_DOMAIN_MELODIES);

    // Subtle outer boundary only outside all 4 escape rings so ball remains cleanly visible on victory
    this.outerCatchBoundary = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: 4.65,
      thickness: 0.12,
      restitution: 0.9,
    });

    const radii = [1.55, 2.32, 3.09, 3.86];
    const ringColors = ['#22D3EE', '#34D399', '#FBBF24', '#FB7185'];

    for (let i = 0; i < radii.length; i++) {
      const rIn = radii[i];
      // Ensure physical opening arc width comfortably exceeds 2 * ballRadius + clearance
      const minArcForBall = (this.ballRadius * 2.85) / rIn;
      const gapSpan = Math.max(minArcForBall, this.rng.range(0.52, 0.68));
      const startAngle = this.rng.range(0, Math.PI * 2);
      const omega = (i % 2 === 0 ? 1 : -1) * this.rng.range(0.85, 1.55);

      const ring = createPhysicalRing({
        world: this.physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: rIn,
        thickness: 0.17,
        initialRotation: startAngle,
        angularVelocity: omega,
        openings: [{ start: 0, end: gapSpan }],
        restitution: 0.985,
        friction: 0.02,
      });

      this.ringSlots.push({
        ring,
        escapeTracker: new RingEscapeTracker(),
        removed: false,
        color: ringColors[i],
      });
    }

    const launchAng = this.rng.range(0, Math.PI * 2);
    const launchSpeed = this.rng.range(7.8, 10.2);

    const created = this.physics.createDynamicBall({
      x: ARENA_CENTER_X + this.rng.range(-0.3, 0.3),
      y: ARENA_CENTER_Y + this.rng.range(-0.3, 0.3),
      radius: this.ballRadius,
      vx: Math.cos(launchAng) * launchSpeed,
      vy: Math.sin(launchAng) * launchSpeed,
      restitution: 0.985,
      friction: 0.02,
    });
    this.ballBody = created.body;
    this.ballCollider = created.collider;
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const isBall1 = h1 === this.ballCollider.handle;
    const isBall2 = h2 === this.ballCollider.handle;
    if (!isBall1 && !isBall2) return;

    if (!this.deduplicator.canRegisterImpact(this.ballCollider.handle, -1800, simTime, 0.065)) {
      return;
    }

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);
    if (relSpeed < 0.7) return;

    const midi = this.melody.notes[this.noteCursor % this.melody.notes.length];
    this.noteCursor += 1;

    this.emitEvent({
      type: 'musical_note',
      midiNote: midi,
      intensity: Math.min(0.9, 0.35 + relSpeed / 18),
      meaningful: true,
      countAsCollision: true,
    });
  }

  protected onAfterSubstep(): void {
    const pos = this.ballBody.translation();

    // Check active innermost ring containment & genuine physical opening escape
    for (const slot of this.ringSlots) {
      if (slot.removed) continue;

      // Safeguard solid wall sections while respecting the ring's real physical opening!
      const dist = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y);
      if (dist <= slot.ring.outerRadius) {
        enforceCircularContainment({
          body: this.ballBody,
          ballRadius: this.ballRadius,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius: slot.ring.innerRadius,
          restitution: 0.985,
          ringRotation: slot.ring.body.rotation(),
          openings: slot.ring.openings,
        });
      }

      const refreshedPos = this.ballBody.translation();
      if (
        slot.escapeTracker.checkBallEscape({
          ballId: 1,
          ballX: refreshedPos.x,
          ballY: refreshedPos.y,
          ballRadius: this.ballRadius,
          ring: slot.ring,
        })
      ) {
        // Authorized gameplay rule: remove escaped ring ONLY after verified full collider exit
        slot.removed = true;
        this.escapedRings += 1;
        this.physics.queueRemoveRigidBody(slot.ring.body.handle);
        this.timeline.setCompletedStages(this.escapedRings);
        this.emitEvent({ type: 'stage_complete', intensity: 0.75, meaningful: true });
      }

      // Only innermost remaining ring encloses the ball until escaped
      break;
    }

    enforceCircularContainment({
      body: this.ballBody,
      ballRadius: this.ballRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.outerCatchBoundary.innerRadius,
      restitution: 0.9,
    });

    PhysicsEngine.clampBodySpeed(this.ballBody, 26);

    if (this.escapedRings >= this.ringSlots.length) {
      this.finishSuccess(`Escaped All Rings (${this.noteCursor} Notes)!`, this.config.ballColor);
    }
  }

  protected onTimeExpired(): void {
    const ringsLeft = this.ringSlots.length - this.escapedRings;
    this.finishFailure(`Time Up — ${ringsLeft} Ring${ringsLeft === 1 ? '' : 's'} Remaining`);
  }

  getRenderState(): RenderFrameState {
    const arcs: RenderArc[] = [];
    for (const slot of this.ringSlots) {
      if (slot.removed) continue;
      arcs.push(...ringToRenderArcs(slot.ring, slot.color));
    }

    const pos = this.ballBody.translation();
    const ringsLeft = this.ringSlots.length - this.escapedRings;

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Rings Left: ${ringsLeft} • Notes: ${this.noteCursor}`,
      result: this.result,
      polygons: [],
      arcs,
      boxes: [],
      segments: [],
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
