import assert from 'node:assert/strict';
import { synthesizeOfflineAudioTrack } from '../src/engine/audio';
import { ensureRapierInitialized } from '../src/engine/physics';
import { GameSimulation, SimulationConfig } from '../src/engine/types';
import { FRAME_DT, WORLD_HEIGHT, WORLD_WIDTH } from '../src/engine/units';
import { GAME_01_METADATA, ShrinkEveryBounceGame } from '../src/games/game01ShrinkEveryBounce';
import { GAME_05_METADATA, RegeneratingWallsGame } from '../src/games/game05RegeneratingWalls';
import { FunnelRaceGame, GAME_09_METADATA } from '../src/games/game09FunnelRace';
import { GAME_13_METADATA, RotatingSplitterGame } from '../src/games/game13RotatingSplitter';
import { BounceDrawingGame, GAME_17_METADATA } from '../src/games/game17BounceDrawing';
import { runAllAntiScriptingTests } from './antiScriptingTests';

async function main() {
  await ensureRapierInitialized();

  const specs: Array<{
    name: string;
    create: (seed: number) => GameSimulation;
  }> = [
    {
      name: 'Game 01 — Shrink Every Bounce',
      create: (seed) =>
        new ShrinkEveryBounceGame({
          gameId: GAME_01_METADATA.id,
          seed,
          challengeTitle: GAME_01_METADATA.defaultHook,
          background: 'charcoal',
          ballColor: '#22D3EE',
          ballSizeMultiplier: 1.0,
          targetQuantity: 0,
          maxDurationSeconds: 32,
        }),
    },
    {
      name: 'Game 05 — Regenerating Walls',
      create: (seed) =>
        new RegeneratingWallsGame({
          gameId: GAME_05_METADATA.id,
          seed,
          challengeTitle: GAME_05_METADATA.defaultHook,
          background: 'charcoal',
          ballColor: '#FB7185',
          ballSizeMultiplier: 1.0,
          targetQuantity: 0,
          maxDurationSeconds: 34,
        }),
    },
    {
      name: 'Game 09 — Funnel Race',
      create: (seed) =>
        new FunnelRaceGame({
          gameId: GAME_09_METADATA.id,
          seed,
          challengeTitle: GAME_09_METADATA.defaultHook,
          background: 'charcoal',
          ballColor: '#22D3EE',
          ballSizeMultiplier: 1.0,
          targetQuantity: 0,
          maxDurationSeconds: 34,
        }),
    },
    {
      name: 'Game 13 — Rotating Splitter',
      create: (seed) =>
        new RotatingSplitterGame({
          gameId: GAME_13_METADATA.id,
          seed,
          challengeTitle: GAME_13_METADATA.defaultHook,
          background: 'charcoal',
          ballColor: '#22D3EE',
          ballSizeMultiplier: 1.0,
          targetQuantity: 80,
          maxDurationSeconds: 30,
        }),
    },
    {
      name: 'Game 17 — Bounce Drawing',
      create: (seed) =>
        new BounceDrawingGame({
          gameId: GAME_17_METADATA.id,
          seed,
          challengeTitle: GAME_17_METADATA.defaultHook,
          background: 'charcoal',
          ballColor: '#22D3EE',
          ballSizeMultiplier: 1.0,
          targetQuantity: 60,
          maxDurationSeconds: 30,
        }),
    },
  ];

  console.log('\n=== Phase 3 Verification — 5 Representative Games ===');

  for (const spec of specs) {
    const seeds = [10101, 20202, 30303];
    const headlines: string[] = [];

    for (const seed of seeds) {
      const sim = spec.create(seed);
      const maxSteps = Math.ceil(35 / FRAME_DT);

      for (let f = 0; f < maxSteps; f++) {
        sim.step(FRAME_DT);
        const state = sim.getRenderState();
        // Verify no unintended boundary escape outside world bounds
        for (const c of state.circles) {
          assert.ok(
            c.x >= -0.5 && c.x <= WORLD_WIDTH + 0.5 && c.y >= -0.5 && c.y <= WORLD_HEIGHT + 0.5,
            `${spec.name} (seed ${seed}): circle escaped world bounds (${c.x}, ${c.y})`
          );
        }
        if (sim.isFinished()) break;
      }

      const q = sim.getQualityMetrics();
      assert.ok(q.genuineCollisions > 3, `${spec.name} had too few collisions (${q.genuineCollisions})`);
      assert.ok(
        q.timeToFirstMeaningfulEvent !== null && q.timeToFirstMeaningfulEvent < 2.2,
        `${spec.name} took too long for first meaningful event (${q.timeToFirstMeaningfulEvent})`
      );
      assert.notEqual(q.outcomeStatus, 'running', `${spec.name} did not conclude cleanly`);
      headlines.push(`${q.outcomeStatus}:${q.outcomeHeadline}@${q.actualDuration.toFixed(1)}s`);

      // Verify offline audio synthesis on seed 10101
      if (seed === 10101) {
        const pcm = synthesizeOfflineAudioTrack(sim.getTimelineEvents(), q.actualDuration, 48000);
        let peak = 0;
        for (let i = 0; i < pcm.left.length; i += 16) {
          const v = Math.abs(pcm.left[i]);
          assert.ok(Number.isFinite(v), 'NaN audio sample');
          if (v > peak) peak = v;
        }
        assert.ok(peak > 0.01 && peak <= 1.0, `Audio peak out of valid range: ${peak}`);
      }

      sim.dispose();
    }

    // Verify determinism for seed 10101
    const detA = spec.create(10101);
    const detB = spec.create(10101);
    for (let i = 0; i < 180; i++) {
      detA.step(FRAME_DT);
      detB.step(FRAME_DT);
    }
    const cA = detA.getRenderState().circles[0];
    const cB = detB.getRenderState().circles[0];
    assert.equal(cA.x, cB.x, `${spec.name} non-deterministic X`);
    assert.equal(cA.y, cB.y, `${spec.name} non-deterministic Y`);
    detA.dispose();
    detB.dispose();

    console.log(`[PASS] ${spec.name} -> Outcomes: ${headlines.join(' | ')}`);
  }

  // Re-run all Anti-Scripting Tests A-J (including Source Code Audit over new game files)
  const antiResults = await runAllAntiScriptingTests();
  const failedAnti = antiResults.filter((r) => !r.passed);
  assert.equal(failedAnti.length, 0, `Anti-scripting tests failed: ${JSON.stringify(failedAnti)}`);
  console.log(`[PASS] All 10 Anti-Scripting Tests (A–J) re-verified across Phase 2 codebase!\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
