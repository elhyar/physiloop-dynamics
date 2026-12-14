import RAPIER from '@dimforge/rapier2d-compat';
import { RenderArc } from './types';
import { isAngleInArc, normalizeAngle } from './units';

export interface AngularOpening {
  /** Opening start angle in radians [0, 2*PI) in the ring's local coordinate frame */
  start: number;
  /** Opening end angle in radians (end > start) in the ring's local coordinate frame */
  end: number;
}

export interface PhysicalRingHandle {
  body: RAPIER.RigidBody;
  colliderHandles: number[];
  centerX: number;
  centerY: number;
  innerRadius: number;
  thickness: number;
  outerRadius: number;
  openings: AngularOpening[];
  angularVelocity: number;
}

/**
 * Builds a genuine physical circular ring out of solid convex arc-wedge colliders.
 * Supports completely closed rings (`openings = []`) as well as rotating or stationary
 * rings with genuine physical openings (`openings.length > 0`).
 *
 * Each solid wedge has exact inner radius, outer radius, and radial end-cap faces at every opening.
 */
export function createPhysicalRing(params: {
  world: RAPIER.World;
  centerX: number;
  centerY: number;
  innerRadius: number;
  thickness: number;
  initialRotation?: number;
  angularVelocity?: number; // rad/s; if non-zero uses KinematicVelocityBased for physical momentum transfer
  openings?: AngularOpening[];
  segmentCount?: number;
  restitution?: number;
  friction?: number;
}): PhysicalRingHandle {
  const {
    world,
    centerX,
    centerY,
    innerRadius,
    thickness,
    initialRotation = 0,
    angularVelocity = 0,
    openings = [],
    segmentCount = 72,
    restitution = 0.94,
    friction = 0.05,
  } = params;

  const outerRadius = innerRadius + thickness;

  const rbDesc =
    Math.abs(angularVelocity) > 1e-7
      ? RAPIER.RigidBodyDesc.kinematicVelocityBased()
          .setTranslation(centerX, centerY)
          .setRotation(initialRotation)
          .setAngvel(angularVelocity)
      : RAPIER.RigidBodyDesc.fixed()
          .setTranslation(centerX, centerY)
          .setRotation(initialRotation);

  const body = world.createRigidBody(rbDesc);
  const colliderHandles = attachRingWedges({
    world,
    body,
    innerRadius,
    thickness,
    openings,
    segmentCount,
    restitution,
    friction,
  });

  return {
    body,
    colliderHandles,
    centerX,
    centerY,
    innerRadius,
    thickness,
    outerRadius,
    openings: openings.map((o) => ({ ...o })),
    angularVelocity,
  };
}

/**
 * Attaches solid convex quadrilateral arc wedges around `[0, 2*PI)` excluding authorized openings.
 */
export function attachRingWedges(params: {
  world: RAPIER.World;
  body: RAPIER.RigidBody;
  innerRadius: number;
  thickness: number;
  openings?: AngularOpening[];
  segmentCount?: number;
  restitution?: number;
  friction?: number;
}): number[] {
  const {
    world,
    body,
    innerRadius,
    thickness,
    openings = [],
    segmentCount = 90,
    restitution = 0.94,
    friction = 0.05,
  } = params;

  const outerRadius = innerRadius + thickness;
  const solidArcs = computeSolidArcIntervals(openings);
  const fullStep = (Math.PI * 2) / segmentCount;
  // Fixed secant factor on fixed angular grid so untouched ring sectors remain bit-for-bit identical
  const innerSecant = innerRadius / Math.cos(fullStep * 0.5);
  const handles: number[] = [];

  for (let slot = 0; slot < segmentCount; slot++) {
    const slotStart = slot * fullStep;
    const slotEnd = (slot + 1) * fullStep;

    for (const arc of solidArcs) {
      const a0 = Math.max(slotStart, arc.start);
      const a1 = Math.min(slotEnd, arc.end);
      if (a1 - a0 <= 1e-4) continue;

      const vertices = new Float32Array([
        Math.cos(a0) * innerSecant,
        Math.sin(a0) * innerSecant,
        Math.cos(a1) * innerSecant,
        Math.sin(a1) * innerSecant,
        Math.cos(a1) * outerRadius,
        Math.sin(a1) * outerRadius,
        Math.cos(a0) * outerRadius,
        Math.sin(a0) * outerRadius,
      ]);

      const colDesc = RAPIER.ColliderDesc.convexHull(vertices);
      if (!colDesc) continue;
      colDesc
        .setRestitution(restitution)
        .setFriction(friction)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

      const col = world.createCollider(colDesc, body);
      handles.push(col.handle);
    }
  }

  return handles;
}

/**
 * Given normalized openings in `[0, 2*PI)`, returns the exact complementary solid intervals.
 */
export function computeSolidArcIntervals(openings: AngularOpening[]): AngularOpening[] {
  if (openings.length === 0) {
    return [{ start: 0, end: Math.PI * 2 }];
  }

  // Split wrap-around intervals into [0, 2*PI]
  const intervals: Array<{ start: number; end: number }> = [];
  for (const op of openings) {
    const span = op.end - op.start;
    if (span >= Math.PI * 2) return [];
    if (span <= 0) continue;
    const s = normalizeAngle(op.start);
    const e = s + span;
    if (e <= Math.PI * 2) {
      intervals.push({ start: s, end: e });
    } else {
      intervals.push({ start: s, end: Math.PI * 2 });
      intervals.push({ start: 0, end: e - Math.PI * 2 });
    }
  }

  if (intervals.length === 0) {
    return [{ start: 0, end: Math.PI * 2 }];
  }

  intervals.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = intervals[i];
    if (curr.start <= prev.end + 1e-6) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }

  const solids: AngularOpening[] = [];
  let cursor = 0;
  for (const gap of merged) {
    if (gap.start > cursor + 1e-5) {
      solids.push({ start: cursor, end: gap.start });
    }
    cursor = Math.max(cursor, gap.end);
  }
  if (cursor < Math.PI * 2 - 1e-5) {
    solids.push({ start: cursor, end: Math.PI * 2 });
  }
  return solids;
}

/**
 * Converts a PhysicalRingHandle's solid intervals into RenderArc primitives so visible walls
 * match physical colliders 1-to-1.
 */
export function ringToRenderArcs(ring: PhysicalRingHandle, stroke: string, opacity = 1): RenderArc[] {
  const rot = ring.body.rotation();
  const midRadius = ring.innerRadius + ring.thickness * 0.5;
  const solids = computeSolidArcIntervals(ring.openings);
  return solids.map((s) => ({
    x: ring.centerX,
    y: ring.centerY,
    radius: midRadius,
    thickness: ring.thickness,
    startAngle: s.start + rot,
    endAngle: s.end + rot,
    stroke,
    opacity,
  }));
}

/**
 * Checks whether a ball at `(bx, by)` with `ballRadius` is aligned with an authorized physical
 * opening of the ring (accounting for ball radius clearance).
 */
export function isBallAlignedWithOpening(params: {
  ballX: number;
  ballY: number;
  ballRadius: number;
  centerX: number;
  centerY: number;
  ringRotation: number;
  openings: AngularOpening[];
}): boolean {
  const { ballX, ballY, ballRadius, centerX, centerY, ringRotation, openings } = params;
  if (openings.length === 0) return false;

  const dx = ballX - centerX;
  const dy = ballY - centerY;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-5) return false;

  const worldAngle = Math.atan2(dy, dx);
  const localAngle = normalizeAngle(worldAngle - ringRotation);
  const angularRadius = Math.asin(Math.min(0.98, ballRadius / Math.max(dist, ballRadius + 1e-4)));

  for (const op of openings) {
    const opSpan = op.end - op.start;
    if (opSpan <= angularRadius * 2.0) continue; // Opening physically too narrow for ball
    const safeStart = op.start + angularRadius * 0.92;
    const safeEnd = op.end - angularRadius * 0.92;
    if (safeEnd > safeStart && isAngleInArc(localAngle, safeStart, safeEnd)) {
      return true;
    }
  }
  return false;
}

/**
 * Section 5 — Circular Wall Protection Safeguard.
 *
 * While a closed outer ring remains intact (or on the solid wall sections of an outer ring with openings),
 * enforces:
 *   distance(ball.center, arena.center) + ball.radius <= arena.innerRadius
 *
 * Resolves any numerical penetration along the exact radial surface normal, reflects ONLY the outward
 * normal velocity component (accounting for any inward wall shrink velocity), and strictly preserves
 * natural tangential movement. Never closes genuine physical openings.
 */
export function enforceCircularContainment(params: {
  body: RAPIER.RigidBody;
  ballRadius: number;
  centerX: number;
  centerY: number;
  innerRadius: number;
  restitution?: number;
  ringRotation?: number;
  openings?: AngularOpening[];
  inwardWallSpeed?: number; // >= 0 when arena shrinks on impact
}): boolean {
  const {
    body,
    ballRadius,
    centerX,
    centerY,
    innerRadius,
    restitution = 0.92,
    ringRotation = 0,
    openings = [],
    inwardWallSpeed = 0,
  } = params;

  const pos = body.translation();
  const dx = pos.x - centerX;
  const dy = pos.y - centerY;
  const dist = Math.hypot(dx, dy);
  const maxAllowedDist = innerRadius - ballRadius;

  if (dist <= maxAllowedDist || maxAllowedDist <= 0) {
    return false;
  }

  // Distinguish solid wall sections from authorized physical openings!
  if (
    openings.length > 0 &&
    isBallAlignedWithOpening({
      ballX: pos.x,
      ballY: pos.y,
      ballRadius,
      centerX,
      centerY,
      ringRotation,
      openings,
    })
  ) {
    return false;
  }

  // Numerical penetration against solid wall: resolve along true outward normal
  const nx = dist > 1e-6 ? dx / dist : 1;
  const ny = dist > 1e-6 ? dy / dist : 0;

  body.setTranslation(
    {
      x: centerX + nx * maxAllowedDist,
      y: centerY + ny * maxAllowedDist,
    },
    true
  );

  const lv = body.linvel();
  // Relative outward radial speed with respect to wall (wall radial velocity is -inwardWallSpeed)
  const vOutRel = lv.x * nx + lv.y * ny + inwardWallSpeed;
  if (vOutRel > 0) {
    const impulseDelta = (1 + restitution) * vOutRel;
    body.setLinvel(
      {
        x: lv.x - impulseDelta * nx,
        y: lv.y - impulseDelta * ny,
      },
      true
    );
  }

  return true;
}

/**
 * Tracks and validates a genuine complete crossing through an authorized ring opening.
 * Returns true ONLY when the entire ball collider (`dist - ballRadius > outerRadius`) has exited
 * after being verified aligned with a genuine opening while crossing the ring's radial band.
 */
export class RingEscapeTracker {
  private alignedInAperture = new Set<number>();

  checkBallEscape(params: {
    ballId: number;
    ballX: number;
    ballY: number;
    ballRadius: number;
    ring: PhysicalRingHandle;
  }): boolean {
    const { ballId, ballX, ballY, ballRadius, ring } = params;
    if (ring.openings.length === 0) return false;

    const dx = ballX - ring.centerX;
    const dy = ballY - ring.centerY;
    const dist = Math.hypot(dx, dy);
    const rot = ring.body.rotation();

    // Check if ball is currently inside or entering the radial band of the opening
    if (
      dist + ballRadius >= ring.innerRadius - ballRadius * 0.5 &&
      dist - ballRadius <= ring.outerRadius + ballRadius * 0.5
    ) {
      if (
        isBallAlignedWithOpening({
          ballX,
          ballY,
          ballRadius,
          centerX: ring.centerX,
          centerY: ring.centerY,
          ringRotation: rot,
          openings: ring.openings,
        })
      ) {
        this.alignedInAperture.add(ballId);
      }
    } else if (dist + ballRadius < ring.innerRadius - ballRadius) {
      // Ball bounced back cleanly inside the ring
      this.alignedInAperture.delete(ballId);
    }

    // Complete crossing requires entire ball collider outside outerRadius AND verified aperture passage
    if (dist - ballRadius > ring.outerRadius && this.alignedInAperture.has(ballId)) {
      this.alignedInAperture.delete(ballId);
      return true;
    }

    return false;
  }
}
