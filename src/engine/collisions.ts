import RAPIER from '@dimforge/rapier2d-compat';

export interface DeduplicatedCollision {
  pairKey: string;
  handleA: number;
  handleB: number;
  relativeSpeed: number;
  simTime: number;
}

/**
 * Deduplicates Rapier collision events across substeps and enforces a minimal cooldown
 * per collider pair so rapid micro-contacts do not trigger duplicate counters, splits, or audio clipping.
 */
export class CollisionDeduplicator {
  private lastImpactTimeByPair = new Map<string, number>();
  private readonly defaultCooldownSeconds: number;

  constructor(defaultCooldownSeconds = 0.035) {
    this.defaultCooldownSeconds = defaultCooldownSeconds;
  }

  static makePairKey(h1: number, h2: number): string {
    return h1 < h2 ? `${h1}:${h2}` : `${h2}:${h1}`;
  }

  canRegisterImpact(h1: number, h2: number, simTime: number, customCooldown?: number): boolean {
    const key = CollisionDeduplicator.makePairKey(h1, h2);
    const prev = this.lastImpactTimeByPair.get(key);
    const cd = customCooldown ?? this.defaultCooldownSeconds;
    if (prev !== undefined && simTime - prev < cd) {
      return false;
    }
    this.lastImpactTimeByPair.set(key, simTime);
    return true;
  }

  clearCollider(handle: number): void {
    const token = `${handle}`;
    for (const key of this.lastImpactTimeByPair.keys()) {
      const [a, b] = key.split(':');
      if (a === token || b === token) {
        this.lastImpactTimeByPair.delete(key);
      }
    }
  }

  /**
   * Computes relative linear velocity magnitude at approximate midpoint between two colliders/bodies.
   */
  static computeRelativeImpactSpeed(
    world: RAPIER.World,
    colliderHandleA: number,
    colliderHandleB: number
  ): number {
    const colA = world.getCollider(colliderHandleA);
    const colB = world.getCollider(colliderHandleB);
    if (!colA || !colB) return 0;

    const rbA = colA.parent();
    const rbB = colB.parent();

    const posA = colA.translation();
    const posB = colB.translation();
    const contactX = (posA.x + posB.x) * 0.5;
    const contactY = (posA.y + posB.y) * 0.5;

    let vxA = 0;
    let vyA = 0;
    if (rbA) {
      const lv = rbA.linvel();
      const av = rbA.angvel();
      const com = rbA.translation();
      vxA = lv.x - av * (contactY - com.y);
      vyA = lv.y + av * (contactX - com.x);
    }

    let vxB = 0;
    let vyB = 0;
    if (rbB) {
      const lv = rbB.linvel();
      const av = rbB.angvel();
      const com = rbB.translation();
      vxB = lv.x - av * (contactY - com.y);
      vyB = lv.y + av * (contactX - com.x);
    }

    return Math.hypot(vxA - vxB, vyA - vyB);
  }
}
