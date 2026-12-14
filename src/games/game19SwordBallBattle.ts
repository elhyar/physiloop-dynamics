import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  PhysicalRingHandle,
  ringToRenderArcs,
} from '../engine/arena';
import { CollisionDeduplicator } from '../engine/collisions';
import { PhysicsEngine } from '../engine/physics';
import {
  COMPETITOR_PALETTE,
  GameMetadata,
  RenderBox,
  RenderCircle,
  RenderFrameState,
  SimulationConfig,
} from '../engine/types';
import { ARENA_CENTER_X, ARENA_CENTER_Y } from '../engine/units';
import { BaseGameSimulation } from './baseGame';

export const GAME_19_METADATA: GameMetadata = {
  id: 'game-19-sword-ball-battle',
  number: 19,
  name: 'Sword Ball Battle',
  defaultHook: 'Which Fighter Will Survive?',
  supportsBallSize: false,
  supportsTargetQuantity: false,
  defaultDurationSeconds: 36,
};

interface CombatFighter {
  id: number;
  name: string;
  color: string;
  body: RAPIER.RigidBody;
  coreCollider: RAPIER.Collider;
  bladeCollider: RAPIER.Collider;
  radius: number;
  bladeHalfLen: number;
  bladeHalfThick: number;
  bladeOffset: number;
  hp: number;
  maxHp: number;
  lastDamagedAt: number;
  eliminated: boolean;
}

/**
 * GAME 19 — Sword Ball Battle
 *
 * Two physically equivalent dynamic fighter spheres inside a closed circular arena,
 * each rigidly equipped with a physical geometric blade collider attached to its Rapier body.
 * Damage occurs ONLY when an opponent's blade collider physically strikes a fighter's core body.
 * Blade-on-blade parries transfer real rigid-body angular momentum and deflect naturally.
 * Zero AI steering — gravity, bouncing, spin torque, and collisions decide the winner!
 */
export class SwordBallBattleGame extends BaseGameSimulation {
  private readonly arenaRadius = 4.25;
  private readonly outerRing: PhysicalRingHandle;
  private readonly fighters: CombatFighter[] = [];
  private readonly coreColliderMap = new Map<number, CombatFighter>();
  private readonly bladeColliderMap = new Map<number, CombatFighter>();

  constructor(config: SimulationConfig) {
    super(GAME_19_METADATA, config, { gravityY: 9.81 });

    this.outerRing = createPhysicalRing({
      world: this.physics.world,
      centerX: ARENA_CENTER_X,
      centerY: ARENA_CENTER_Y,
      innerRadius: this.arenaRadius,
      thickness: 0.22,
      restitution: 0.98,
      friction: 0.04,
    });

    const specs = [
      { id: 1, name: 'Cyan', color: COMPETITOR_PALETTE[0], side: -1 },
      { id: 2, name: 'Coral', color: COMPETITOR_PALETTE[1], side: 1 },
    ];

    // Equivalent starting speed & mass, mirrored fairly across arena center
    const startSpeed = this.rng.range(8.8, 11.2);
    const elevationAngle = this.rng.range(0.35, 0.95);
    const spinSpeed = this.rng.range(5.2, 7.8);
    const radius = 0.42;
    const bladeHalfLen = 0.66;
    const bladeHalfThick = 0.075;
    const bladeOffset = radius + bladeHalfLen;

    for (const sp of specs) {
      const startX = ARENA_CENTER_X + sp.side * 1.95;
      const startY = ARENA_CENTER_Y - 0.6;
      const vx = -sp.side * Math.cos(elevationAngle) * startSpeed;
      const vy = -Math.sin(elevationAngle) * startSpeed;

      const rb = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(startX, startY)
          .setRotation(sp.side < 0 ? 0 : Math.PI)
          .setLinvel(vx, vy)
          .setAngvel(sp.side * spinSpeed)
          .setAngularDamping(0.0)
          .setLinearDamping(0.0)
          .setCcdEnabled(true)
      );

      const coreCol = this.physics.world.createCollider(
        RAPIER.ColliderDesc.ball(radius)
          .setDensity(1.8)
          .setRestitution(0.98)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
          .setFriction(0.04)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        rb
      );

      const bladeCol = this.physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(bladeHalfLen, bladeHalfThick)
          .setTranslation(bladeOffset, 0)
          .setDensity(0.55)
          .setRestitution(0.98)
          .setFriction(0.03)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
        rb
      );

      const fighter: CombatFighter = {
        id: sp.id,
        name: sp.name,
        color: sp.color,
        body: rb,
        coreCollider: coreCol,
        bladeCollider: bladeCol,
        radius,
        bladeHalfLen,
        bladeHalfThick,
        bladeOffset,
        hp: 100,
        maxHp: 100,
        lastDamagedAt: -1,
        eliminated: false,
      };
      this.fighters.push(fighter);
      this.coreColliderMap.set(coreCol.handle, fighter);
      this.bladeColliderMap.set(bladeCol.handle, fighter);
    }
  }

  protected onCollisionStarted(h1: number, h2: number, simTime: number): void {
    const bladeA = this.bladeColliderMap.get(h1);
    const bladeB = this.bladeColliderMap.get(h2);
    const coreA = this.coreColliderMap.get(h1);
    const coreB = this.coreColliderMap.get(h2);

    const relSpeed = CollisionDeduplicator.computeRelativeImpactSpeed(this.physics.world, h1, h2);

    // Case 1: Blade strikes Opponent Core Body => Genuine physical combat hit!
    if (bladeA && coreB && bladeA.id !== coreB.id) {
      this.applyBladeHit(bladeA, coreB, relSpeed, simTime);
      return;
    }
    if (bladeB && coreA && bladeB.id !== coreA.id) {
      this.applyBladeHit(bladeB, coreA, relSpeed, simTime);
      return;
    }

    // Case 2: Blade-on-Blade parry!
    if (bladeA && bladeB && bladeA.id !== bladeB.id) {
      if (this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.08)) {
        this.emitEvent({
          type: 'sword_clash',
          intensity: Math.min(0.95, 0.4 + relSpeed / 20),
          meaningful: true,
          countAsCollision: true,
        });
      }
      return;
    }

    // Case 3: Body or blade wall bounce
    if (relSpeed > 1.8 && this.deduplicator.canRegisterImpact(h1, h2, simTime, 0.06)) {
      this.emitEvent({
        type: 'bounce',
        intensity: Math.min(0.55, relSpeed / 22),
        meaningful: false,
        countAsCollision: true,
      });
    }
  }

  private applyBladeHit(
    _attacker: CombatFighter,
    defender: CombatFighter,
    relSpeed: number,
    simTime: number
  ): void {
    if (defender.eliminated) return;
    if (simTime - defender.lastDamagedAt < 0.20) return;
    if (relSpeed < 1.2) return;

    defender.lastDamagedAt = simTime;
    const dmg = Math.max(10, Math.min(26, Math.round(9 + relSpeed * 0.85)));
    defender.hp = Math.max(0, defender.hp - dmg);

    this.emitEvent({
      type: 'sword_hit',
      intensity: Math.min(1, 0.5 + dmg / 30),
      pitchSemitoneOffset: defender.id === 1 ? -2 : 2,
      meaningful: true,
      countAsCollision: true,
    });

    if (defender.hp <= 0) {
      defender.eliminated = true;
      this.coreColliderMap.delete(defender.coreCollider.handle);
      this.bladeColliderMap.delete(defender.bladeCollider.handle);
      this.physics.queueRemoveRigidBody(defender.body.handle);
    }
  }

  protected onAfterSubstep(): void {
    for (const f of this.fighters) {
      if (f.eliminated) continue;

      enforceCircularContainment({
        body: f.body,
        ballRadius: f.radius,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: this.arenaRadius,
        restitution: 0.98,
      });

      const lv = f.body.linvel();
      const sp = Math.hypot(lv.x, lv.y);
      if (sp > 24) {
        PhysicsEngine.clampBodySpeed(f.body, 24);
      } else if (sp > 0.2 && sp < 7.5) {
        const s = 7.5 / sp;
        f.body.setLinvel({ x: lv.x * s, y: lv.y * s }, true);
      }

      // Clamp extreme spin while keeping natural angular momentum sign & physics
      const av = f.body.angvel();
      if (Math.abs(av) > 16) {
        f.body.setAngvel(Math.sign(av) * 16, true);
      }
    }

    const totalLostHp = this.fighters.reduce((acc, f) => acc + (f.maxHp - f.hp), 0);
    this.timeline.setCompletedStages(Math.floor(totalLostHp / 20));

    const alive = this.fighters.filter((f) => !f.eliminated);
    if (alive.length === 1) {
      this.finishSuccess(`${alive[0].name} Wins (${alive[0].hp} HP Left)!`, alive[0].color);
    } else if (alive.length === 0) {
      this.finishComplete('Double KO — Draw!');
    }
  }

  protected onTimeExpired(): void {
    const alive = this.fighters.filter((f) => !f.eliminated);
    if (alive.length >= 2) {
      if (alive[0].hp > alive[1].hp) {
        this.finishComplete(`${alive[0].name} Wins by HP (${alive[0].hp} vs ${alive[1].hp})!`, alive[0].color);
      } else if (alive[1].hp > alive[0].hp) {
        this.finishComplete(`${alive[1].name} Wins by HP (${alive[1].hp} vs ${alive[0].hp})!`, alive[1].color);
      } else {
        this.finishComplete(`Draw (${alive[0].hp} HP Each)!`);
      }
    }
  }

  getRenderState(): RenderFrameState {
    const boxes: RenderBox[] = [];
    const circles: RenderCircle[] = [];

    for (const f of this.fighters) {
      if (f.eliminated) continue;
      const p = f.body.translation();
      const rot = f.body.rotation();

      // Attached geometric blade rendered at exact rigid-body world pose
      const bx = p.x + Math.cos(rot) * f.bladeOffset;
      const by = p.y + Math.sin(rot) * f.bladeOffset;
      boxes.push({
        x: bx,
        y: by,
        halfW: f.bladeHalfLen,
        halfH: f.bladeHalfThick,
        rotation: rot,
        fill: '#E2E8F0',
        stroke: f.color,
        lineWidthPx: 3,
      });

      circles.push({
        x: p.x,
        y: p.y,
        radius: f.radius,
        fill: f.color,
        label: `${f.hp}`,
        labelColor: '#0B0F17',
      });
    }

    const f1 = this.fighters[0];
    const f2 = this.fighters[1];

    return {
      simTime: this.physics.time,
      challengeTitle: this.config.challengeTitle,
      counterText: `${f1.name}: ${f1.hp} HP  •  ${f2.name}: ${f2.hp} HP`,
      result: this.result,
      polygons: [],
      arcs: ringToRenderArcs(this.outerRing, 'THEME_WALL'),
      boxes,
      segments: [],
      circles,
      labels: [],
    };
  }
}
