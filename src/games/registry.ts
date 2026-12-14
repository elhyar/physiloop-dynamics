import { GameMetadata, GameSimulation, SimulationConfig } from '../engine/types';
import { GAME_01_METADATA, ShrinkEveryBounceGame } from './game01ShrinkEveryBounce';
import { GAME_02_METADATA, GrowEveryBounceGame } from './game02GrowEveryBounce';
import { GAME_03_METADATA, SpeedEveryBounceGame } from './game03SpeedEveryBounce';
import { BouncingSquareGame, GAME_04_METADATA } from './game04BouncingSquare';
import { GAME_05_METADATA, RegeneratingWallsGame } from './game05RegeneratingWalls';
import { GAME_06_METADATA, SpiralBreakerGame } from './game06SpiralBreaker';
import { GAME_07_METADATA, GlassTowerGame } from './game07GlassTower';
import { GAME_08_METADATA, ThousandBlocksGame } from './game08ThousandBlocks';
import { FunnelRaceGame, GAME_09_METADATA } from './game09FunnelRace';
import { GAME_10_METADATA, MarbleSurvivalRaceGame } from './game10MarbleSurvivalRace';
import { GAME_11_METADATA, GravityRaceGame } from './game11GravityRace';
import { GAME_12_METADATA, MarbleTournamentGame } from './game12MarbleTournament';
import { GAME_13_METADATA, RotatingSplitterGame } from './game13RotatingSplitter';
import { BallFactoryGame, GAME_14_METADATA } from './game14BallFactory';
import { GAME_15_METADATA, MultiplicationGateGame } from './game15MultiplicationGate';
import { ChainExplosionGame, GAME_16_METADATA } from './game16ChainExplosion';
import { BounceDrawingGame, GAME_17_METADATA } from './game17BounceDrawing';
import { GAME_18_METADATA, MusicalEscapeGame } from './game18MusicalEscape';
import { GAME_19_METADATA, SwordBallBattleGame } from './game19SwordBallBattle';
import { GAME_20_METADATA, HoleSurvivalGame } from './game20HoleSurvival';

export interface RegisteredGameEntry {
  metadata: GameMetadata;
  create: (config: SimulationConfig) => GameSimulation;
}

export const ALL_20_GAMES: readonly RegisteredGameEntry[] = [
  { metadata: GAME_01_METADATA, create: (c) => new ShrinkEveryBounceGame(c) },
  { metadata: GAME_02_METADATA, create: (c) => new GrowEveryBounceGame(c) },
  { metadata: GAME_03_METADATA, create: (c) => new SpeedEveryBounceGame(c) },
  { metadata: GAME_04_METADATA, create: (c) => new BouncingSquareGame(c) },
  { metadata: GAME_05_METADATA, create: (c) => new RegeneratingWallsGame(c) },
  { metadata: GAME_06_METADATA, create: (c) => new SpiralBreakerGame(c) },
  { metadata: GAME_07_METADATA, create: (c) => new GlassTowerGame(c) },
  { metadata: GAME_08_METADATA, create: (c) => new ThousandBlocksGame(c) },
  { metadata: GAME_09_METADATA, create: (c) => new FunnelRaceGame(c) },
  { metadata: GAME_10_METADATA, create: (c) => new MarbleSurvivalRaceGame(c) },
  { metadata: GAME_11_METADATA, create: (c) => new GravityRaceGame(c) },
  { metadata: GAME_12_METADATA, create: (c) => new MarbleTournamentGame(c) },
  { metadata: GAME_13_METADATA, create: (c) => new RotatingSplitterGame(c) },
  { metadata: GAME_14_METADATA, create: (c) => new BallFactoryGame(c) },
  { metadata: GAME_15_METADATA, create: (c) => new MultiplicationGateGame(c) },
  { metadata: GAME_16_METADATA, create: (c) => new ChainExplosionGame(c) },
  { metadata: GAME_17_METADATA, create: (c) => new BounceDrawingGame(c) },
  { metadata: GAME_18_METADATA, create: (c) => new MusicalEscapeGame(c) },
  { metadata: GAME_19_METADATA, create: (c) => new SwordBallBattleGame(c) },
  { metadata: GAME_20_METADATA, create: (c) => new HoleSurvivalGame(c) },
];

export function getGameById(gameId: string): RegisteredGameEntry {
  return ALL_20_GAMES.find((g) => g.metadata.id === gameId) ?? ALL_20_GAMES[0];
}
