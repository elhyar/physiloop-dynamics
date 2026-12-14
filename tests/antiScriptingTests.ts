import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier2d-compat';
import {
  createPhysicalRing,
  enforceCircularContainment,
  RingEscapeTracker,
} from '../src/engine/arena';
import { MultiplicationController } from '../src/engine/multiplication';
import { ensureRapierInitialized, PhysicsEngine } from '../src/engine/physics';
import { ARENA_CENTER_X, ARENA_CENTER_Y, DEFAULT_GRAVITY_Y, FIXED_DT } from '../src/engine/units';

export interface AntiScriptingTestResult {
  id: string;
  name: string;
  passed: boolean;
  details: string;
}

export async function runAllAntiScriptingTests(): Promise<AntiScriptingTestResult[]> {
  await ensureRapierInitialized();
  const results: AntiScriptingTestResult[] = [];

  const runTest = async (id: string, name: string, fn: () => Promise<string> | string) => {
    try {
      const details = await fn();
      results.push({ id, name, passed: true, details });
    } catch (err) {
      results.push({
        id,
        name,
        passed: false,
        details: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // TEST A — Gravity
  await runTest('Test A', 'Gravity Acceleration Accuracy', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      const startY = 3.0;
      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X,
        y: startY,
        radius: 0.2,
        vx: 0,
        vy: 0,
        linearDamping: 0,
      });

      const steps = 120; // 1.000 second
      for (let i = 0; i < steps; i++) {
        physics.stepOnce();
      }

      const pos = body.translation();
      const vel = body.linvel();
      const tSec = steps * FIXED_DT; // 1.000 s
      const expectedVy = DEFAULT_GRAVITY_Y * tSec; // 9.81 m/s
      const expectedDeltaY = 0.5 * DEFAULT_GRAVITY_Y * tSec * tSec; // 4.905 m
      const actualDeltaY = pos.y - startY;

      assert.ok(Math.abs(vel.x) < 1e-6, `Expected vx=0, got ${vel.x}`);
      assert.ok(
        Math.abs(vel.y - expectedVy) < 0.015,
        `Expected vy ~ ${expectedVy.toFixed(4)}, got ${vel.y.toFixed(4)}`
      );
      assert.ok(
        Math.abs(actualDeltaY - expectedDeltaY) < 0.015,
        `Expected deltaY ~ ${expectedDeltaY.toFixed(4)}, got ${actualDeltaY.toFixed(4)}`
      );

      return `vy=${vel.y.toFixed(4)} m/s (expected ${expectedVy.toFixed(4)}), dy=${actualDeltaY.toFixed(4)} m`;
    } finally {
      physics.dispose();
    }
  });

  // TEST B — Momentum
  await runTest('Test B', 'Momentum Conservation & Damping Fidelity', () => {
    // Part 1: Zero damping => exact constant velocity
    const pZero = new PhysicsEngine({ gravityX: 0, gravityY: 0, dt: FIXED_DT });
    const pDamped = new PhysicsEngine({ gravityX: 0, gravityY: 0, dt: FIXED_DT });
    try {
      const b0 = pZero.createDynamicBall({
        x: 2.0,
        y: 5.0,
        radius: 0.2,
        vx: 6.0,
        vy: -4.5,
        linearDamping: 0.0,
      }).body;

      const damping = 0.6;
      const b1 = pDamped.createDynamicBall({
        x: 2.0,
        y: 5.0,
        radius: 0.2,
        vx: 6.0,
        vy: -4.5,
        linearDamping: damping,
      }).body;

      const steps = 180; // 1.5s
      for (let i = 0; i < steps; i++) {
        pZero.stepOnce();
        pDamped.stepOnce();
      }

      const v0 = b0.linvel();
      assert.ok(Math.abs(v0.x - 6.0) < 1e-4 && Math.abs(v0.y - -4.5) < 1e-4, 'Zero-damping momentum drifted');

      const v1 = b1.linvel();
      const initialSpeed = Math.hypot(6.0, -4.5);
      const dampedSpeed = Math.hypot(v1.x, v1.y);
      const expectedDampedSpeed = initialSpeed * Math.exp(-damping * steps * FIXED_DT);
      assert.ok(
        Math.abs(dampedSpeed - expectedDampedSpeed) < 0.08,
        `Damped speed ${dampedSpeed.toFixed(3)} deviated from theoretical ${expectedDampedSpeed.toFixed(3)}`
      );

      // Verify exact heading angle is preserved under isotropic linear damping
      const angle0 = Math.atan2(-4.5, 6.0);
      const angle1 = Math.atan2(v1.y, v1.x);
      assert.ok(Math.abs(angle0 - angle1) < 1e-5, 'Heading angle changed without external force');

      return `Undamped v=(${v0.x.toFixed(2)}, ${v0.y.toFixed(2)}) m/s; Damped speed=${dampedSpeed.toFixed(3)} m/s (theory ${expectedDampedSpeed.toFixed(3)})`;
    } finally {
      pZero.dispose();
      pDamped.dispose();
    }
  });

  // TEST C — Exit Independence
  await runTest('Test C', 'Exit Independence (Zero Knowledge of Opening Location)', () => {
    const runWithOpeningAt = (gapCenterAngle: number) => {
      const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
      createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: 3.6,
        thickness: 0.2,
        openings: [{ start: gapCenterAngle - 0.32, end: gapCenterAngle + 0.32 }],
      });
      // Ball launched downward-right toward solid bottom-right quadrant (~1.15 rad), away from both top openings
      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y - 0.4,
        radius: 0.22,
        vx: 2.1,
        vy: 3.4,
      });

      const trace: Array<{ x: number; y: number; vx: number; vy: number }> = [];
      // Step 85 frames (including first bounce off the solid lower-right wall!)
      for (let i = 0; i < 85; i++) {
        physics.stepOnce();
        const p = body.translation();
        const v = body.linvel();
        trace.push({ x: p.x, y: p.y, vx: v.x, vy: v.y });
      }
      physics.dispose();
      return trace;
    };

    // Opening in top-left (~3.8 rad) vs top-right (~5.5 rad)
    const traceA = runWithOpeningAt(3.8);
    const traceB = runWithOpeningAt(5.5);

    let maxDiff = 0;
    for (let i = 0; i < traceA.length; i++) {
      const dx = Math.abs(traceA[i].x - traceB[i].x);
      const dy = Math.abs(traceA[i].y - traceB[i].y);
      const dvx = Math.abs(traceA[i].vx - traceB[i].vx);
      const dvy = Math.abs(traceA[i].vy - traceB[i].vy);
      maxDiff = Math.max(maxDiff, dx, dy, dvx, dvy);
    }

    assert.ok(
      maxDiff === 0,
      `Ball trajectory differed by ${maxDiff} when distant opening moved!`
    );
    return `85 physics steps (including solid wall bounce) matched with max deviation = ${maxDiff}`;
  });

  // TEST D — Closed Exit
  await runTest('Test D', 'Closed Exit Containment & Honest Timeout', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      const innerRadius = 3.4;
      const ballRadius = 0.22;
      const ring = createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius,
        thickness: 0.22,
        angularVelocity: 1.4,
        openings: [], // Completely closed!
      });
      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X + 0.5,
        y: ARENA_CENTER_Y - 0.8,
        radius: ballRadius,
        vx: 11.5,
        vy: -9.2,
        restitution: 0.96,
      });

      const escapeTracker = new RingEscapeTracker();
      let escaped = false;
      let maxRadialExtent = 0;

      // Run 1,440 steps (12.0 full seconds)
      for (let i = 0; i < 1440; i++) {
        physics.stepOnce();
        enforceCircularContainment({
          body,
          ballRadius,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius,
          restitution: 0.96,
          openings: [],
        });
        const pos = body.translation();
        const extent = Math.hypot(pos.x - ARENA_CENTER_X, pos.y - ARENA_CENTER_Y) + ballRadius;
        if (extent > maxRadialExtent) maxRadialExtent = extent;
        if (
          escapeTracker.checkBallEscape({
            ballId: 1,
            ballX: pos.x,
            ballY: pos.y,
            ballRadius,
            ring,
          })
        ) {
          escaped = true;
        }
      }

      const timedOutHonestly = !escaped;
      assert.equal(escaped, false, 'Ball escaped a closed ring!');
      assert.ok(
        maxRadialExtent <= innerRadius + 1e-4,
        `Ball exceeded innerRadius (${maxRadialExtent} > ${innerRadius})`
      );
      assert.equal(timedOutHonestly, true);
      return `Zero escapes over 1,440 steps; max(dist + r)=${maxRadialExtent.toFixed(4)} <= ${innerRadius.toFixed(4)}; honest timeout verified`;
    } finally {
      physics.dispose();
    }
  });

  // TEST E — Genuine Escape
  await runTest('Test E', 'Genuine Unassisted Escape Through Physical Opening', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      const innerRadius = 2.6;
      const ballRadius = 0.2;
      // Opening directly at bottom (PI/2) wide enough for ball
      const openings = [{ start: Math.PI * 0.5 - 0.35, end: Math.PI * 0.5 + 0.35 }];
      const ring = createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius,
        thickness: 0.2,
        openings,
      });

      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        radius: ballRadius,
        vx: 0,
        vy: 1.5,
      });

      const tracker = new RingEscapeTracker();
      let escapeTime: number | null = null;

      for (let i = 0; i < 240; i++) {
        physics.stepOnce();
        enforceCircularContainment({
          body,
          ballRadius,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius,
          ringRotation: ring.body.rotation(),
          openings,
        });
        const p = body.translation();
        if (
          tracker.checkBallEscape({
            ballId: 1,
            ballX: p.x,
            ballY: p.y,
            ballRadius,
            ring,
          })
        ) {
          escapeTime = physics.time;
          // Verify complete collider is actually past outerRadius at escape instant
          const dist = Math.hypot(p.x - ARENA_CENTER_X, p.y - ARENA_CENTER_Y);
          assert.ok(dist - ballRadius > ring.outerRadius, 'Escape recorded before full collider cleared outerRadius');
          break;
        }
      }

      assert.notEqual(escapeTime, null, 'Ball failed to fall through open bottom gap under gravity');
      return `Ball genuinely crossed bottom physical opening at t=${escapeTime!.toFixed(3)}s with full collider clearance`;
    } finally {
      physics.dispose();
    }
  });

  // TEST F — No Fake Ring Removal
  await runTest('Test F', 'No Arbitrary Timer-Based Ring Removal', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      // Closed inner containment ring prevents ball from ever reaching outer ring
      const innerRing = createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: 1.6,
        thickness: 0.18,
        openings: [],
      });
      const outerRing = createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius: 3.4,
        thickness: 0.2,
        angularVelocity: 1.1,
        openings: [{ start: 0, end: 0.5 }],
      });

      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        radius: 0.18,
        vx: 3.2,
        vy: -2.5,
      });

      const tracker = new RingEscapeTracker();
      let outerRingRemoved = false;

      for (let i = 0; i < 1200; i++) {
        physics.stepOnce();
        enforceCircularContainment({
          body,
          ballRadius: 0.18,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius: innerRing.innerRadius,
          openings: [],
        });
        const p = body.translation();
        if (
          tracker.checkBallEscape({
            ballId: 1,
            ballX: p.x,
            ballY: p.y,
            ballRadius: 0.18,
            ring: outerRing,
          })
        ) {
          outerRingRemoved = true;
        }
      }

      assert.equal(outerRingRemoved, false, 'Outer ring was falsely removed without physical escape!');
      assert.ok(physics.world.getRigidBody(outerRing.body.handle) !== undefined, 'Outer ring body disappeared!');
      return `Outer ring remained 100% intact across 1,200 steps while ball was physically contained inside inner ring`;
    } finally {
      physics.dispose();
    }
  });

  // TEST G — Natural Failure
  await runTest('Test G', 'Natural Failure on Difficult Configuration (No Forced Late Win)', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      const ballRadius = 0.25;
      const innerRadius = 3.8;
      // Narrow opening at top (3*PI/2) while low-energy ball bounces gently near bottom (PI/2)
      const openings = [{ start: Math.PI * 1.5 - 0.16, end: Math.PI * 1.5 + 0.16 }];
      const ring = createPhysicalRing({
        world: physics.world,
        centerX: ARENA_CENTER_X,
        centerY: ARENA_CENTER_Y,
        innerRadius,
        thickness: 0.22,
        angularVelocity: 0, // Opening stays at very top!
        openings,
      });

      // Low initial energy so ball cannot physically reach top opening against gravity
      const { body } = physics.createDynamicBall({
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y + 2.2,
        radius: ballRadius,
        vx: 2.0,
        vy: 0,
        restitution: 0.78,
      });

      const tracker = new RingEscapeTracker();
      let escaped = false;
      for (let i = 0; i < 600; i++) {
        physics.stepOnce();
        enforceCircularContainment({
          body,
          ballRadius,
          centerX: ARENA_CENTER_X,
          centerY: ARENA_CENTER_Y,
          innerRadius,
          restitution: 0.78,
          openings,
        });
        const p = body.translation();
        if (
          tracker.checkBallEscape({
            ballId: 1,
            ballX: p.x,
            ballY: p.y,
            ballRadius,
            ring,
          })
        ) {
          escaped = true;
        }
      }

      const outcome = escaped ? 'success' : 'failure';
      assert.equal(outcome, 'failure', 'Difficult low-energy setup secretly succeeded!');
      return `Insufficient-energy configuration honestly ended in '${outcome}' after 600 steps`;
    } finally {
      physics.dispose();
    }
  });

  // TEST H — Crushing Accuracy
  await runTest('Test H', 'Crushing & Splitting Accuracy (1 Crushed => Exactly 2, Empty => 0)', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      const controller = new MultiplicationController(100);
      const validFn = (x: number, y: number, r: number) =>
        Math.hypot(x - ARENA_CENTER_X, y - ARENA_CENTER_Y) + r <= 3.8;

      // 1. Empty machine cycle => 0 balls
      assert.equal(controller.activeCount, 0, 'Empty machine started non-zero');

      // 2. Spawn 1 ball and trigger a valid crush WITH duplicate collision callbacks in cycle #1
      const b1 = controller.spawnInitialBall({
        physics,
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
        vx: 2.0,
        vy: 3.0,
        radius: 0.16,
        color: '#22D3EE',
      });
      assert.equal(controller.activeCount, 1);

      const firstCrush = controller.crushAndSplitOneToTwo({
        ball: b1,
        collisionEventKey: 'press-cycle-1-ball-1',
        machineCycleId: 1,
        simTime: 0.5,
        physics,
        spawnCenterX: ARENA_CENTER_X,
        spawnCenterY: ARENA_CENTER_Y + 0.4,
        baseVx: 1.5,
        baseVy: 3.2,
        isValidSpawnPosition: validFn,
      });

      // Fire duplicate callback for same ball
      const duplicateCrush = controller.crushAndSplitOneToTwo({
        ball: b1,
        collisionEventKey: 'press-cycle-1-ball-1-dup',
        machineCycleId: 1,
        simTime: 0.508,
        physics,
        spawnCenterX: ARENA_CENTER_X,
        spawnCenterY: ARENA_CENTER_Y + 0.4,
        baseVx: 1.5,
        baseVy: 3.2,
        isValidSpawnPosition: validFn,
      });

      physics.flushRemovals();

      assert.equal(firstCrush, true, 'First valid crush should succeed');
      assert.equal(duplicateCrush, false, 'Duplicate crush on consumed ball must be rejected');
      assert.equal(controller.activeCount, 2, `Expected exact population 2, got ${controller.activeCount}`);

      // 3. Verify recursive multiplication protection in the SAME machineCycleId (cycle #1)
      const replacements = controller.activePhysicalBalls;
      assert.equal(replacements.length, 2);
      const recursiveAttempt = controller.crushAndSplitOneToTwo({
        ball: replacements[0],
        collisionEventKey: 'press-cycle-1-recursive',
        machineCycleId: 1,
        simTime: 0.52,
        physics,
        spawnCenterX: ARENA_CENTER_X,
        spawnCenterY: ARENA_CENTER_Y + 0.5,
        baseVx: 1.5,
        baseVy: 3.2,
        isValidSpawnPosition: validFn,
      });
      assert.equal(recursiveAttempt, false, 'Replacement ball must be protected during same machine cycle');
      assert.equal(controller.activeCount, 2);

      return `Empty cycle=0 balls; 1 crushed ball => exact 2 replacements (net +1); duplicate & same-cycle recursion blocked`;
    } finally {
      physics.dispose();
    }
  });

  // TEST I — Fair Racing
  await runTest('Test I', 'Fair Racing Equivalence & Genuine Finish-Line Order', () => {
    const physics = new PhysicsEngine({ gravityX: 0, gravityY: DEFAULT_GRAVITY_Y, dt: FIXED_DT });
    try {
      // Track 1: steeper clean ramp; Track 2: shallower ramp. Both racers have identical physical properties.
      const makeRamp = (xStart: number, yStart: number, xEnd: number, yEnd: number) => {
        const cx = (xStart + xEnd) * 0.5;
        const cy = (yStart + yEnd) * 0.5;
        const len = Math.hypot(xEnd - xStart, yEnd - yStart);
        const angle = Math.atan2(yEnd - yStart, xEnd - xStart);
        const rb = physics.world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy).setRotation(angle)
        );
        physics.world.createCollider(
          RAPIER.ColliderDesc.cuboid(len * 0.5, 0.08).setFriction(0.04).setRestitution(0.2),
          rb
        );
      };

      // Racer A near-optimal 44 deg ramp (sin(2*theta) ~ 1.0) vs Racer B shallow 19 deg ramp (sin(2*theta) ~ 0.62)
      makeRamp(1.5, 4.0, 5.0, 7.4); // Racer A ~44.2 deg
      makeRamp(5.8, 4.0, 9.3, 5.2); // Racer B ~18.9 deg

      const racerA = physics.createDynamicBall({
        x: 1.8,
        y: 3.6,
        radius: 0.2,
        vx: 0,
        vy: 0,
        density: 1.2,
        restitution: 0.3,
        friction: 0.04,
      });
      const racerB = physics.createDynamicBall({
        x: 6.1,
        y: 3.6,
        radius: 0.2,
        vx: 0,
        vy: 0,
        density: 1.2,
        restitution: 0.3,
        friction: 0.04,
      });

      // Verify identical physical properties
      assert.ok(Math.abs(racerA.body.mass() - racerB.body.mass()) < 1e-6, 'Racers have unequal mass!');
      assert.equal(racerA.collider.restitution(), racerB.collider.restitution());
      assert.equal(racerA.collider.friction(), racerB.collider.friction());

      const finishXOffset = 3.0;
      let finishTimeA: number | null = null;
      let finishTimeB: number | null = null;

      for (let i = 0; i < 360; i++) {
        physics.stepOnce();
        if (finishTimeA === null && racerA.body.translation().x - 1.8 >= finishXOffset) {
          finishTimeA = physics.time;
        }
        if (finishTimeB === null && racerB.body.translation().x - 6.1 >= finishXOffset) {
          finishTimeB = physics.time;
        }
      }

      assert.notEqual(finishTimeA, null, 'Racer A did not finish');
      assert.notEqual(finishTimeB, null, 'Racer B did not finish');
      const recordedWinner = finishTimeA! < finishTimeB! ? 'A' : 'B';
      assert.equal(recordedWinner, 'A', 'Steeper ramp racer should reach +3.0m horizontal mark faster');

      return `Equal mass=${racerA.body.mass().toFixed(4)} kg verified; finish times A=${finishTimeA!.toFixed(3)}s, B=${finishTimeB!.toFixed(3)}s => Winner ${recordedWinner}`;
    } finally {
      physics.dispose();
    }
  });

  // TEST J — Source Code Audit
  await runTest('Test J', 'Automated Source Code Audit Against Forbidden Steering/Scripting', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const filesToAudit: string[] = [];

    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          filesToAudit.push(full);
        }
      }
    };
    walk(srcRoot);

    const prohibitedPatterns: Array<{ regex: RegExp; reason: string }> = [
      { regex: /steerTowardExit|moveTowardExit|attractToOpening/i, reason: 'Exit steering/attraction helper' },
      { regex: /findPath|aStarSearch|waypointIndex/i, reason: 'Pathfinding / waypoint navigation' },
      { regex: /forceLateWinner|predeterminedWinner|scriptedTrajectory/i, reason: 'Scripted outcome / forced winner' },
      { regex: /gsap\.to|tweenBall|lerpBallToExit/i, reason: 'Tweening / interpolating dynamic ball positions' },
    ];

    const violations: string[] = [];
    for (const file of filesToAudit) {
      const content = fs.readFileSync(file, 'utf8');
      for (const rule of prohibitedPatterns) {
        if (rule.regex.test(content)) {
          violations.push(`${path.relative(process.cwd(), file)}: matched prohibited pattern (${rule.reason})`);
        }
      }
    }

    assert.equal(violations.length, 0, `Source audit violations:\n${violations.join('\n')}`);
    return `Audited ${filesToAudit.length} source files in src/ — 0 prohibited movement/scripting patterns found`;
  });

  return results;
}

// Allow standalone CLI execution via `npx tsx tests/antiScriptingTests.ts`
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, '/').endsWith('tests/antiScriptingTests.ts');

if (isDirectExecution) {
  runAllAntiScriptingTests().then((results) => {
    console.log('\n=== PhysiLoop Dynamics — Mandatory Anti-Scripting Tests (A–J) ===');
    let failed = 0;
    for (const r of results) {
      const badge = r.passed ? 'PASS' : 'FAIL';
      console.log(`[${badge}] ${r.id} (${r.name}): ${r.details}`);
      if (!r.passed) failed++;
    }
    console.log('=================================================================\n');
    if (failed > 0) {
      process.exit(1);
    }
  });
}
