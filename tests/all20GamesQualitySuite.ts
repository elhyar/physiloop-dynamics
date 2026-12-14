import assert from 'node:assert/strict';
import { synthesizeOfflineAudioTrack } from '../src/engine/audio';
import { ensureRapierInitialized } from '../src/engine/physics';
import { SimulationConfig } from '../src/engine/types';
import { FRAME_DT, WORLD_HEIGHT, WORLD_WIDTH } from '../src/engine/units';
import { ALL_20_GAMES } from '../src/games/registry';
import { runAllAntiScriptingTests } from './antiScriptingTests';

async function runFullQualitySuite() {
  await ensureRapierInitialized();

  assert.equal(ALL_20_GAMES.length, 20, `Expected exactly 20 games, got ${ALL_20_GAMES.length}`);

  console.log('\n=== PhysiLoop Dynamics — Complete 20-Game Quality & Physics Suite ===');

  const seeds = [41014, 72819];

  for (const entry of ALL_20_GAMES) {
    const meta = entry.metadata;
    const outcomes: string[] = [];

    const makeConfig = (seed: number): SimulationConfig => ({
      gameId: meta.id,
      seed,
      challengeTitle: meta.defaultHook,
      background: 'charcoal',
      ballColor: '#22D3EE',
      ballSizeMultiplier: 1.0,
      targetQuantity: meta.defaultTargetQuantity ?? 0,
      maxDurationSeconds: meta.defaultDurationSeconds,
    });

    for (const seed of seeds) {
      const sim = entry.create(makeConfig(seed));
      const maxFrames = Math.ceil((meta.defaultDurationSeconds + 1.0) / FRAME_DT);

      for (let f = 0; f < maxFrames; f++) {
        sim.step(FRAME_DT);
        const state = sim.getRenderState();

        assert.ok(
          typeof state.counterText === 'string' && !state.counterText.includes('NaN'),
          `Game ${meta.number} (${meta.name}) produced invalid counterText: ${state.counterText}`
        );

        // Verify active non-fading circles stay within valid frame region (Hole Survival allows eliminated fading balls to exit)
        for (const c of state.circles) {
          if ((c.opacity ?? 1) < 0.8) continue; // visual pulse ring or eliminated falling ball
          assert.ok(
            Number.isFinite(c.x) && Number.isFinite(c.y),
            `Game ${meta.number} (${meta.name}) NaN coordinates`
          );
          assert.ok(
            c.x >= -0.8 && c.x <= WORLD_WIDTH + 0.8 && c.y >= -0.8 && c.y <= WORLD_HEIGHT + 0.8,
            `Game ${meta.number} (${meta.name}) seed ${seed} unintended boundary escape (${c.x.toFixed(2)}, ${c.y.toFixed(2)})`
          );
        }

        if (sim.isFinished()) break;
      }

      const q = sim.getQualityMetrics();
      assert.notEqual(
        q.outcomeStatus,
        'running',
        `Game ${meta.number} (${meta.name}) failed to conclude by maxDuration`
      );
      assert.ok(
        q.genuineCollisions >= 1,
        `Game ${meta.number} (${meta.name}) recorded 0 physical collisions`
      );
      assert.ok(
        q.timeToFirstMeaningfulEvent !== null && q.timeToFirstMeaningfulEvent <= 2.6,
        `Game ${meta.number} (${meta.name}) slow start: first event at ${q.timeToFirstMeaningfulEvent}`
      );

      // Verify audio sync on first seed
      if (seed === seeds[0]) {
        const audio = synthesizeOfflineAudioTrack(sim.getTimelineEvents(), Math.min(8, q.actualDuration), 48000);
        for (let i = 0; i < audio.left.length; i += 64) {
          assert.ok(Math.abs(audio.left[i]) <= 1.0, `Audio clipped in ${meta.name}`);
        }
      }

      outcomes.push(`${q.outcomeStatus}("${q.outcomeHeadline}" @ ${q.actualDuration.toFixed(1)}s, hits=${q.genuineCollisions})`);
      sim.dispose();
    }

    // Verify deterministic replay & clean restart for Game
    const run1 = entry.create(makeConfig(99991));
    const run2 = entry.create(makeConfig(99991));
    for (let k = 0; k < 90; k++) {
      run1.step(FRAME_DT);
      run2.step(FRAME_DT);
    }
    assert.equal(
      run1.getRenderState().counterText,
      run2.getRenderState().counterText,
      `Game ${meta.number} (${meta.name}) counterText diverged on identical seed`
    );
    run1.dispose();
    run2.dispose();

    console.log(
      `[PASS] #${String(meta.number).padStart(2, '0')} ${meta.name.padEnd(22)} | ${outcomes.join('  ||  ')}`
    );
  }

  const anti = await runAllAntiScriptingTests();
  const failed = anti.filter((t) => !t.passed);
  assert.equal(failed.length, 0, `Anti-scripting regression failed: ${JSON.stringify(failed)}`);
  console.log(`\n[PASS] All 10 Anti-Scripting Tests (A–J) passed across all ${ALL_20_GAMES.length} games!\n`);
}

runFullQualitySuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
