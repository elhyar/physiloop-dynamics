import { CollisionDeduplicator } from '../engine/collisions';
import { GameplayEventTimeline } from '../engine/events';
import { PhysicsEngine, PhysicsWorldOptions } from '../engine/physics';
import { SeededRandom } from '../engine/rng';
import {
  GameMetadata,
  GameplayEvent,
  GameSimulation,
  QualityMetrics,
  RenderFrameState,
  SimulationConfig,
  SimulationResult,
  SoundEventType,
} from '../engine/types';

export abstract class BaseGameSimulation implements GameSimulation {
  readonly metadata: GameMetadata;
  readonly config: SimulationConfig;
  protected readonly physics: PhysicsEngine;
  protected readonly rng: SeededRandom;
  protected readonly timeline: GameplayEventTimeline;
  protected readonly deduplicator: CollisionDeduplicator;
  protected result: SimulationResult = { status: 'running', headline: '' };
  private frameEventsBuffer: GameplayEvent[] = [];

  constructor(
    metadata: GameMetadata,
    config: SimulationConfig,
    physicsOptions: PhysicsWorldOptions = {}
  ) {
    this.metadata = metadata;
    this.config = { ...config };
    this.rng = new SeededRandom(config.seed);
    this.timeline = new GameplayEventTimeline();
    this.deduplicator = new CollisionDeduplicator(0.035);
    this.physics = new PhysicsEngine(physicsOptions);
  }

  protected emitEvent(params: {
    type: SoundEventType;
    intensity?: number;
    pitchSemitoneOffset?: number;
    midiNote?: number;
    label?: string;
    meaningful?: boolean;
    countAsCollision?: boolean;
  }): void {
    const ev = this.timeline.emit({
      time: this.physics.time,
      ...params,
    });
    this.frameEventsBuffer.push(ev);
  }

  protected finishSuccess(headline: string, winnerColor?: string): void {
    if (this.result.status !== 'running') return;
    this.result = {
      status: 'success',
      headline,
      winnerColor,
      finishedAt: this.physics.time,
    };
    this.emitEvent({ type: 'final_success', intensity: 0.9, meaningful: true });
  }

  protected finishComplete(headline: string, winnerColor?: string): void {
    if (this.result.status !== 'running') return;
    this.result = {
      status: 'complete',
      headline,
      winnerColor,
      finishedAt: this.physics.time,
    };
    this.emitEvent({ type: 'final_success', intensity: 0.85, meaningful: true });
  }

  protected finishFailure(headline: string): void {
    if (this.result.status !== 'running') return;
    this.result = {
      status: 'failure',
      headline,
      finishedAt: this.physics.time,
    };
    this.emitEvent({ type: 'final_timeout', intensity: 0.8, meaningful: true });
  }

  step(dt: number): GameplayEvent[] {
    this.frameEventsBuffer = [];
    if (this.result.status !== 'running') {
      return this.frameEventsBuffer;
    }

    this.physics.advance(dt, {
      shouldStop: () => this.result.status !== 'running',
      onBeforeSubstep: (simTime, subDt) => this.onBeforeSubstep(simTime, subDt),
      onCollisionStarted: (h1, h2, simTime) => this.onCollisionStarted(h1, h2, simTime),
      onAfterSubstep: (simTime, subDt) => {
        this.onAfterSubstep(simTime, subDt);
        if (
          this.result.status === 'running' &&
          this.physics.time >= this.config.maxDurationSeconds
        ) {
          this.onTimeExpired();
        }
      },
    });

    return this.frameEventsBuffer;
  }

  protected onBeforeSubstep(_simTime: number, _dt: number): void {}
  protected onCollisionStarted(_h1: number, _h2: number, _simTime: number): void {}
  protected onAfterSubstep(_simTime: number, _dt: number): void {}
  protected abstract onTimeExpired(): void;
  abstract getRenderState(): RenderFrameState;

  getTimelineEvents(): GameplayEvent[] {
    return this.timeline.getAll();
  }

  getQualityMetrics(): QualityMetrics {
    return this.timeline.computeQualityMetrics(this.physics.time, this.result);
  }

  isFinished(): boolean {
    return this.result.status !== 'running';
  }

  dispose(): void {
    this.physics.dispose();
  }
}
