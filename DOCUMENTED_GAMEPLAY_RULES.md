# Documented Intentional Gameplay Rules (Section 16 — Test J)

All dynamic ball and competitor motion in **PhysiLoop Dynamics** is governed by **Rapier 2D** (`@dimforge/rapier2d-compat`) rigid-body physics at a fixed `120 Hz` simulation timestep (`dt = 1/120 s`) with Continuous Collision Detection (`CCD`).

No simulation steers balls toward openings, computes exit vectors for ball movement, uses pathfinding/waypoints, tweens dynamic ball positions, removes rings on arbitrary timers, or forces winners.

Per **Section 3** and **Section 16 (Test J)**, every explicit gameplay rule layered atop rigid-body collisions is documented below:

1. **Circular Wall Containment Safeguard (`src/engine/arena.ts`)**:
   - While a closed circular ring remains intact (or along solid wall arcs of a ring with openings), `distance(ball.center, arena.center) + ball.radius <= arena.innerRadius` is enforced as a numerical penetration safeguard.
   - Resolves numerical overlap strictly along the true radial surface normal and reflects **only** the outward normal component of velocity, preserving 100% of tangential motion. Authorized physical openings are never blocked.

2. **Game 01 — Shrink Every Bounce**:
   - Each deduplicated ball-wall collision reduces `innerRadius` by `shrinkStep`, clamped so the wall never shrinks through the ball's current radial position (`ballDist + ballRadius + clearance`). Rebuilds physical Rapier wedges immediately.

3. **Game 02 — Grow Every Bounce**:
   - Each deduplicated wall collision increases the ball's physical collider radius by `growthStep` after validating radial wall clearance so resizing never causes artificial wall penetration.

4. **Game 03 — Speed Every Bounce & Energy-Preserving Enclosed Games (08, 15, 19)**:
   - In Game 03, each deduplicated wall bounce scales the ball's post-bounce linear velocity vector `(vx, vy)` by a constant scalar percentage (`boostMultiplier`), strictly preserving the exact natural reflected direction.
   - Global safety clamping (`PhysicsEngine.clampBodySpeed`) scales velocity magnitude only, never altering direction.

5. **Game 04 — Bouncing Square & Mechanical Obstacles (08, 09, 10, 12, 13, 14, 15, 18, 20)**:
   - Mechanical walls, rotating rings, paddles, sliding gates, and reciprocating press jaws use Rapier `KinematicVelocityBased` or `KinematicPositionBased` rigid bodies representing physical machines with cyclic motion.

6. **Game 05 — Regenerating Walls**:
   - Destructible internal ring segments lose 1 HP per valid collision and are removed at `0 HP`. After `regrowDelay` seconds, a destroyed segment respawns **only** when its arc volume is physically clear of the ball.

7. **Game 07 — Glass Tower**:
   - Each horizontal glass platform fractures only when the heavy sphere's pre-impact downward velocity exceeds that layer's physical fracture threshold, deducting fracture momentum loss (`momentumLossRatio`) from downward velocity upon breakthrough.

8. **Games 13, 14, 15 — Validated Multiplication (`src/engine/multiplication.ts`)**:
   - **Games 13 & 14**: One valid consumed ball produces **exactly two** replacement balls (`net +1`). Empty press cycles produce **zero** balls. Newly spawned balls carry `protectedCycleId` and `spawnProtectionUntil` to prevent recursive same-cycle multiplication.
   - **Game 15**: Complete directional passage through a gate (`×2` or `×3`) replaces 1 ball with the exact displayed factor (`2` or `3`) at validated non-overlapping arena coordinates.

9. **Game 16 — Chain Explosion**:
   - Unactivated reactive nodes activate **only** upon genuine Rapier collision with the initiator ball or an already-activated node, applying an inverse-distance radial impulse (`body.applyImpulse`) to rigid bodies within `blastRadius`.

10. **Game 18 — Musical Escape & Game 20 — Hole Survival**:
    - Escape/elimination is recorded by `RingEscapeTracker` **only** when the ball's complete collider (`dist - ballRadius > outerRadius`) exits outside the ring after verified alignment with an actual physical opening.
