import { GameplayEvent, QualityMetrics, SimulationResult, SoundEventType } from './types';

export class GameplayEventTimeline {
  private events: GameplayEvent[] = [];
  private nextId = 1;
  private genuineCollisions = 0;
  private completedStages = 0;
  private firstMeaningfulTime: number | null = null;
  private lastMeaningfulTime = 0;
  private longestInactivity = 0;

  emit(params: {
    time: number;
    type: SoundEventType;
    intensity?: number;
    pitchSemitoneOffset?: number;
    midiNote?: number;
    label?: string;
    meaningful?: boolean;
    countAsCollision?: boolean;
  }): GameplayEvent {
    const meaningful = params.meaningful ?? true;
    const clampedIntensity = Math.max(0.05, Math.min(1.0, params.intensity ?? 0.6));

    if (params.countAsCollision) {
      this.genuineCollisions += 1;
    }

    if (meaningful) {
      if (this.firstMeaningfulTime === null) {
        this.firstMeaningfulTime = params.time;
      }
      const gap = params.time - this.lastMeaningfulTime;
      if (gap > this.longestInactivity) {
        this.longestInactivity = gap;
      }
      this.lastMeaningfulTime = params.time;
    }

    const ev: GameplayEvent = {
      id: this.nextId++,
      time: params.time,
      type: params.type,
      intensity: clampedIntensity,
      pitchSemitoneOffset: params.pitchSemitoneOffset,
      midiNote: params.midiNote,
      label: params.label,
      meaningful,
    };
    this.events.push(ev);
    return ev;
  }

  recordCollisionCountOnly(simTime: number, meaningful = true): void {
    this.genuineCollisions += 1;
    if (meaningful) {
      if (this.firstMeaningfulTime === null) {
        this.firstMeaningfulTime = simTime;
      }
      const gap = simTime - this.lastMeaningfulTime;
      if (gap > this.longestInactivity) {
        this.longestInactivity = gap;
      }
      this.lastMeaningfulTime = simTime;
    }
  }

  incrementCompletedStage(): void {
    this.completedStages += 1;
  }

  setCompletedStages(count: number): void {
    this.completedStages = count;
  }

  getAll(): GameplayEvent[] {
    return this.events;
  }

  computeQualityMetrics(simTime: number, result: SimulationResult): QualityMetrics {
    const trailingGap = Math.max(0, simTime - this.lastMeaningfulTime);
    const maxGap = Math.max(this.longestInactivity, trailingGap);

    let needsSuggestion = false;
    let suggestionReason: string | undefined;

    if (simTime >= 3.0 && this.firstMeaningfulTime === null) {
      needsSuggestion = true;
      suggestionReason = 'No meaningful physical collision occurred in the first 3 seconds. Try New Variation.';
    } else if (maxGap > 5.0) {
      needsSuggestion = true;
      suggestionReason = `Detected ${maxGap.toFixed(1)}s without meaningful physical events. Consider New Variation for tighter pacing.`;
    }

    return {
      genuineCollisions: this.genuineCollisions,
      timeToFirstMeaningfulEvent: this.firstMeaningfulTime,
      completedStages: this.completedStages,
      longestInactivityPeriod: maxGap,
      outcomeStatus: result.status,
      outcomeHeadline: result.headline,
      actualDuration: result.finishedAt ?? simTime,
      needsVariationSuggestion: needsSuggestion,
      suggestionReason,
    };
  }
}
