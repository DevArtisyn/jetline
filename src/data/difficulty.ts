import rawDifficulty from './difficulty.json';

export type DifficultyId = 'easy' | 'normal' | 'hard';

export interface BotDifficultyProfile {
  id: DifficultyId;
  label: string;
  reactionDelayMs: number;
  aimErrorDeg: number;
  aimTurnSpeedDegPerSec: number;
  leadTarget: 'no' | 'partial' | 'yes';
  leadFactor: number;
  visionRangePx: number;
  fireBurstMaxShots: number;
  pauseBetweenBurstsMs: number;
  maxFireDistanceFactor: number;
  fleeHealth: number;
  grenadeUseChance: number;
  grenadeErrorDeg: number;
  pickupSeekRadiusPx: number;
  hearingRadiusPx: number;
  accuracyMultiplier: number;
}

export interface DifficultyConfig {
  defaultDifficulty: DifficultyId;
  panicDelayMs: number;
  panicAimSpeedMultiplier: number;
  errorDriftSpeed: number;
  errorSwitchIntervalSec: number;
  difficulties: Record<DifficultyId, BotDifficultyProfile>;
}

export const difficultyConfig: DifficultyConfig =
  rawDifficulty as DifficultyConfig;

/** Looks up a bot difficulty profile, defaulting to Easy. */
export function getDifficultyProfile(
  id: DifficultyId = difficultyConfig.defaultDifficulty
): BotDifficultyProfile {
  return (
    difficultyConfig.difficulties[id] ??
    difficultyConfig.difficulties[difficultyConfig.defaultDifficulty]
  );
}
