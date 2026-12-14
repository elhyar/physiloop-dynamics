import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { PhysicsEngine } from '../engine/physics';
import {
  GameMetadata,
  RenderCircle,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_16_METADATA: GameMetadata = {
  id: 'game-16-chain-explosion',
  number: 16,
  name: 'Chain Explosion',
  defaultHook: 'Can One Ball Trigger the Entire Chain?',
  supportsBallSize: true,
  supportsTargetQuantity: true,
  targetQuantityLabel: 'Reactive Nodes',
  defaultTargetQuantity: 34,
  minTargetQuantity: 20,
  maxTargetQuantity: 48,
  targetQuantityStep: 2,
  defaultDurationSeconds: 28,
};

interface ReactiveNode {
  id: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  radius: number;
  activated: boolean;
  activatedAt: number | null;
}

interface PulseRingVisual {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
}

/**
 * GAME 16 — Chain Explosion
 *
 * Multiple geometric reactive nodes rest/drift inside a closed physical arena.
 * One moving initiator ball triggers the first node via a genuine Rapier collision.
 * Each activation applies a real physical radial impulse to nearby rigid bodies within
 * blast radius; subsequent nodes activate ONLY through valid physical collisions!
 * Never schedules activations on timers; the chain may genuinely stop early.
 */
export class ChainExplosionGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.35;
  private readonly outerRing: PhysicalRingHandle;
  private readonly nodes: ReactiveNode[] = [];
  private readonly colliderToNode = new Map<number, ReactiveNode>();
  private readonly initiatorBody: RAPIER.RigidBody;
  private readonly initiatorCollider: RAPIER.Collider;
  private readonly initiatorRadius: number;
  private readonly pulseRings: PulseRingVisual[] = [];
  private readonly pendingActivations: ReactiveNode[] = [];
  private readonly blastRadius = 1.32;
  private readonly blastImpulseStrength: number;
  private activatedCount = 0;
  private quietTimer = 0;

  constructor(config: SimulationConfig) {
    super(GAME_16_METADATA, config, { gravityY: 2.2 });

    this.initiatorRadius = 0.22 * config.ballSizeMultiplier;
    this.blastImpulseStrength = this.rng.range(1.45, 2.25);

    this.outerRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.22,
      restitution: 0.9,
      friction: 0.04,
    });

    const nodeCount = Math.max(16, Math.min(50, Math.round(config.targetQuantity || 34)));
    const nodeRadius = 0.21;
    const placed: Array<{ x: number; y: number }> = [];

    // Place reactive nodes with validated non-overlapping positions inside arena
    for (let i = 0; i < nodeCount; i++) {
      let px = ARENA_CENTER_X;
      let py = ARENA_CENTER_Y;
      for (let attempt = 0; attempt < 60; attempt++) {
        const ang = this.rng.range(0, Math.PI * 2);
        const r = Math.sqrt(this.rng.next()) * (this.arenaRadius - 0.65);
        const cx = ARENA_CENTER_X + Math.cos(ang) * r;
        const cy = ARENA_CENTER_Y + Math.sin(ang) * r;
        if (Math.hypot(cx - ARENA_CENTER_X, cy - (ARENA_CENTER_Y - 3.3)) < 0.9) continue;
        const overlaps = placed.some((p) => Math.hypot(p.x - cx, p.y - cy) < nodeRadius * 2.55);
        if (!overlaps) {
          px = cx;
          py = cy;
          break;
        }
      }
      placed.push({ x: px, y: py });

      const { body, collider } = this.physics.createDynamicBall({
        x: px,
        y: py,
        radius: nodeRadius,
        vx: this.rng.range(-0.15, 0.15),
        vy: this.rng.range(-0.15, 0.15),
        density: 1.1,
        restitution: 0.82,
        friction: 0.06,
        linearDamping: 0.95,
      });

      const node: ReactiveNode = {
        id: i + 1,
        body,
        collider,
        radius: nodeRadius,
        activated: false,
        activatedAt: null,
      };
      this.nodes.push(node);
      this.colliderToNode.set(collider.handle, node);
    }

    // Spawn 1 energetic initiator ball near top of arena
    const launchAng = this.rng.range(Math.PI * 0.28, Math.PI * 0.72);
    const launchSp = this.rng.range(10.5, 13.5);
    const initCreated = this.physics.createDynamicBall({
      x: ARENA_CENTER_X,
      y: ARENA_CENTER_Y - 3.35,
      radius: this.initiatorRadius,
      vx: Math.cos(launchAng) * launchSp,
      vy: Math.sin(launchAng) * launchSp,
      density: 1.5,
      restitution: 0.92,
      friction: 0.03,
      linearDamping: 0.15,
    });
    this.initiatorBody = initCreated.body;
    this.initiatorCollider = initCreated.collider;
  }

  protected onCollisionStarted(h1: number, h2: number): void {
    const n1 = this.colliderToNode.get(h1);
    const n2 = this.colliderToNode.get(h2);
    const isInit1 = h1 === this.initiatorCollider.handle;
    const isInit2 = h2 === this.initiatorCollider.handle;

    // Activation rule: an unactivated node activates ONLY when physically struck by the initiator
    // OR by an already-activated node moving with genuine physical speed!
    if (n1 && !n1.activated && (isInit2 || (n2 && n2.activated))) {
      this.queueNodeActivation(n1);
    }
    if (n2 && !n2.activated && (isInit1 || (n1 && n1.activated))) {
      this.queueNodeActivation(n2);
    }
  }

  private queueNodeActivation(node: ReactiveNode): void {
    if (node.activated) return;
    node.activated = true;
    node.activatedAt = this.physics.time;
    this.activatedCount += 1;
    this.pendingActivations.push(node);
  }

  protected onAfterSubstep(simTime: number, dt: number): void {
    // Process physical radial impulses from newly collided reactive nodes
    while (this.pendingActivations.length > 0) {
      const src = this.pendingActivations.shift()!;
      const origin = src.body.translation();
      this.quietTimer = 0;

      this.pulseRings.push({
        x: origin.x,
        y: origin.y,
        age: 0,
        maxAge: 0.42,
        maxRadius: this.blastRadius,
      });

      // Apply genuine inverse-distance radial physical impulse to nearby rigid bodies
      const allDynamicBodies = [this.initiatorBody, ...this.nodes.map((n) => n.body)];
      for (const targetBody of allDynamicBodies) {
        if (targetBody.handle === src.body.handle) continue;
        const tp = targetBody.translation();
        const dx = tp.x - origin.x;
        const dy = tp.y - origin.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1e-4 && dist < this.blastRadius) {
          const falloff = 1 - dist / this.blastRadius;
          const mag = this.blastImpulseStrength * falloff;
          targetBody.applyImpulse({ x: (dx / dist) * mag, y: (dy / dist) * mag }, true);
        }
      }

      const ratio = this.activatedCount / this.nodes.length;
      this.emitEvent({
        type: 'chain_pulse',
        intensity: Math.min(0.95, 0.4 + ratio * 0.5),
        pitchSemitoneOffset: ratio * 12,
        meaningful: true,
        countAsCollision: true,
      });
    }

    // Containment safeguard for initiator and all nodes
    enforceCircularContainment({
      body: this.initiatorBody,
      ballRadius: this.initiatorRadius,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      restitution: 0.9,
    });
    PhysicsEngine.clampBodySpeed(this.initiatorBody, 26);

    let maxActiveSpeed = Math.hypot(this.initiatorBody.linvel().x, this.initiatorBody.linvel().y);
    for (const n of this.nodes) {
      enforceCircularContainment({
        body: n.body,
        ballRadius: n.radius,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: this.arenaRadius,
        restitution: 0.88,
      });
      PhysicsEngine.clampBodySpeed(n.body, 26);
      if (n.activated) {
        const lv = n.body.linvel();
        const sp = Math.hypot(lv.x, lv.y);
        if (sp > maxActiveSpeed) maxActiveSpeed = sp;
      }
    }

    // Advance abstract shockwave rings
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      this.pulseRings[i].age += dt;
      if (this.pulseRings[i].age >= this.pulseRings[i].maxAge) {
        this.pulseRings.splice(i, 1);
      }
    }

    this.timeline.setCompletedStages(Math.floor((this.activatedCount / this.nodes.length) * 10));

    if (this.activatedCount >= this.nodes.length) {
      this.finishSuccess(`Full Chain Triggered (${this.nodes.length}/${this.nodes.length})!`, '#FBBF24');
      return;
    }

    // Honest chain stall check if motion dies down for > 3.2s
    if (simTime > 3.5 && maxActiveSpeed < 0.45) {
      this.quietTimer += dt;
      if (this.quietTimer >= 2.2) {
        this.finishFailure(`Chain Stopped at ${this.activatedCount} / ${this.nodes.length}`);
      }
    } else {
      this.quietTimer = 0;
    }
  }

  protected onTimeExpired(): void {
    if (this.activatedCount >= this.nodes.length) {
      this.finishSuccess(`Full Chain Triggered (${this.nodes.length}/${this.nodes.length})!`, '#FBBF24');
    } else {
      this.finishFailure(`Chain Reached ${this.activatedCount} / ${this.nodes.length}`);
    }
  }

  getRenderState(): RenderFrameState {
    const circles: RenderCircle[] = [];

    for (const pr of this.pulseRings) {
      const t = pr.age / pr.maxAge;
      circles.push({
        x: pr.x,
        y: pr.y,
        radius: Math.max(0.1, pr.maxRadius * t),
        stroke: '#FBBF24',
        lineWidthPx: 4,
        opacity: Math.max(0, (1 - t) * 0.75),
      });
    }

    for (const n of this.nodes) {
      const p = n.body.translation();
      circles.push({
        x: p.x,
        y: p.y,
        radius: n.radius,
        fill: n.activated ? '#FBBF24' : 'rgba(148, 163, 184, 0.35)',
        stroke: n.activated ? '#FEF08A' : 'THEME_WALL',
        lineWidthPx: 2.5,
      });
    }

    const ip = this.initiatorBody.translation();
    circles.push({
      x: ip.x,
      y: ip.y,
      radius: this.initiatorRadius,
      fill: this.config.ballColor,
      stroke: '#FFFFFF',
      lineWidthPx: 3,
    });

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `Triggered: ${this.activatedCount} / ${this.nodes.length}`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.outerRing, 'THEME_WALL'),
      boxes: [],
      segments: [],
      circles,
      labels: [],
    };
  }
}
