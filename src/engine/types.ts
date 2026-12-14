export type BackgroundThemeId = 'charcoal' | 'dark-blue' | 'light-gray' | 'black';

export interface BackgroundTheme {
  id: BackgroundThemeId;
  label: string;
  canvasBg: string;
  wallColor: string;
  wallMutedColor: string;
  primaryText: string;
  secondaryText: string;
  subtleLine: string;
}

export const BACKGROUND_THEMES: Record<BackgroundThemeId, BackgroundTheme> = {
  charcoal: {
    id: 'charcoal',
    label: 'Charcoal',
    canvasBg: '#17191E',
    wallColor: '#F3F4F6',
    wallMutedColor: '#525866',
    primaryText: '#FFFFFF',
    secondaryText: '#A1A8B8',
    subtleLine: 'rgba(255, 255, 255, 0.14)',
  },
  'dark-blue': {
    id: 'dark-blue',
    label: 'Dark Blue',
    canvasBg: '#0E192B',
    wallColor: '#F1F5F9',
    wallMutedColor: '#475E80',
    primaryText: '#FFFFFF',
    secondaryText: '#94A3B8',
    subtleLine: 'rgba(241, 245, 249, 0.15)',
  },
  'light-gray': {
    id: 'light-gray',
    label: 'Light Gray',
    canvasBg: '#E5E7EB',
    wallColor: '#1F2937',
    wallMutedColor: '#9CA3AF',
    primaryText: '#111827',
    secondaryText: '#4B5563',
    subtleLine: 'rgba(17, 24, 39, 0.14)',
  },
  black: {
    id: 'black',
    label: 'Black',
    canvasBg: '#060709',
    wallColor: '#F9FAFB',
    wallMutedColor: '#3F4451',
    primaryText: '#FFFFFF',
    secondaryText: '#9CA3AF',
    subtleLine: 'rgba(255, 255, 255, 0.12)',
  },
};

export interface BallColorPreset {
  id: string;
  label: string;
  hex: string;
}

export const BALL_COLOR_PRESETS: BallColorPreset[] = [
  { id: 'cyan', label: 'Cyan', hex: '#22D3EE' },
  { id: 'coral', label: 'Coral', hex: '#FB7185' },
  { id: 'amber', label: 'Amber', hex: '#FBBF24' },
  { id: 'emerald', label: 'Emerald', hex: '#34D399' },
  { id: 'sky', label: 'Sky Blue', hex: '#60A5FA' },
  { id: 'orange', label: 'Orange', hex: '#FB923C' },
];

export const COMPETITOR_PALETTE = [
  '#22D3EE', // Cyan
  '#FB7185', // Coral
  '#FBBF24', // Amber
  '#34D399', // Emerald
  '#60A5FA', // Sky
  '#FB923C', // Orange
  '#F472B6', // Pink
  '#A3E635', // Lime
  '#E879F9', // Fuchsia
  '#F87171', // Red
];

export type SoundEventType =
  | 'bounce'
  | 'glass_break'
  | 'block_destroy'
  | 'mechanical_click'
  | 'metallic_crush'
  | 'multiply_pop'
  | 'musical_note'
  | 'chain_pulse'
  | 'sword_hit'
  | 'sword_clash'
  | 'elimination'
  | 'stage_complete'
  | 'final_success'
  | 'final_timeout';

export interface GameplayEvent {
  id: number;
  time: number; // simulation time in seconds
  type: SoundEventType;
  intensity: number; // 0.05 .. 1.0 derived from physical impulse/context
  pitchSemitoneOffset?: number;
  midiNote?: number; // used for musical_note events
  label?: string;
  meaningful: boolean; // counts toward activity / quality analysis
}

export interface SimulationConfig {
  gameId: string;
  seed: number;
  challengeTitle: string;
  background: BackgroundThemeId;
  ballColor: string;
  ballSizeMultiplier: number; // 0.75 .. 1.35 when relevant
  targetQuantity: number; // game-specific target when relevant
  maxDurationSeconds: number; // typically 30 - 42s
}

export type SimulationOutcomeStatus = 'running' | 'success' | 'failure' | 'complete';

export interface SimulationResult {
  status: SimulationOutcomeStatus;
  headline: string; // Short final result shown on video when ended
  winnerColor?: string;
  finishedAt?: number;
}

export interface RenderCircle {
  x: number; // meters
  y: number; // meters
  radius: number; // meters
  fill?: string;
  stroke?: string;
  lineWidthPx?: number;
  rotation?: number;
  label?: string;
  labelColor?: string;
  opacity?: number;
}

export interface RenderBox {
  x: number; // center x in meters
  y: number; // center y in meters
  halfW: number; // meters
  halfH: number; // meters
  rotation: number; // radians
  fill?: string;
  stroke?: string;
  lineWidthPx?: number;
  opacity?: number;
  label?: string;
  labelColor?: string;
}

export interface RenderSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  lineWidthPx: number;
  opacity?: number;
  lineCap?: CanvasLineCap;
}

export interface RenderArc {
  x: number;
  y: number;
  radius: number; // center-line radius in meters
  thickness: number; // radial thickness in meters
  startAngle: number; // radians
  endAngle: number; // radians
  stroke: string;
  opacity?: number;
}

export interface RenderPolygon {
  points: Array<{ x: number; y: number }>; // world meters
  fill?: string;
  stroke?: string;
  lineWidthPx?: number;
  opacity?: number;
}

export interface RenderLabel {
  x: number;
  y: number;
  text: string;
  color: string;
  fontSizePx: number;
  align?: CanvasTextAlign;
  weight?: number;
  opacity?: number;
}

export interface RenderFrameState {
  simTime: number;
  challengeTitle: string;
  counterText?: string; // ONE essential counter or countdown when necessary
  result: SimulationResult;
  backgroundLines?: RenderSegment[]; // e.g. Bounce Drawing trajectory
  polygons: RenderPolygon[];
  arcs: RenderArc[];
  boxes: RenderBox[];
  segments: RenderSegment[];
  circles: RenderCircle[];
  labels: RenderLabel[];
}

export interface QualityMetrics {
  genuineCollisions: number;
  timeToFirstMeaningfulEvent: number | null;
  completedStages: number;
  longestInactivityPeriod: number;
  outcomeStatus: SimulationOutcomeStatus;
  outcomeHeadline: string;
  actualDuration: number;
  needsVariationSuggestion: boolean;
  suggestionReason?: string;
}

export interface GameMetadata {
  id: string;
  number: number; // 1 .. 20
  name: string;
  defaultHook: string;
  supportsBallSize: boolean;
  supportsTargetQuantity: boolean;
  targetQuantityLabel?: string;
  defaultTargetQuantity?: number;
  minTargetQuantity?: number;
  maxTargetQuantity?: number;
  targetQuantityStep?: number;
  defaultDurationSeconds: number;
}

export interface GameSimulation {
  readonly metadata: GameMetadata;
  readonly config: SimulationConfig;
  step(dt: number): GameplayEvent[]; // advances by exact dt using fixed physics steps
  getRenderState(): RenderFrameState;
  getTimelineEvents(): GameplayEvent[];
  getQualityMetrics(): QualityMetrics;
  isFinished(): boolean;
  dispose(): void;
}

export interface ProductionRecord {
  simulationId: string;
  applicationName: 'PhysiLoop Dynamics';
  applicationVersion: string;
  gameId: string;
  gameName: string;
  seed: number;
  createdAt: string;
  exportedAt: string;
  config: SimulationConfig;
  finalResult: SimulationResult;
  qualitySummary: QualityMetrics;
  eventCount: number;
  eventTimelineSample: GameplayEvent[];
  eventTimelineFullCount: number;
  exportedFilename: string;
  resolution: '1080x1920';
  fps: 60;
  sha256: string;
}
