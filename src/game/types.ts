export type GameStatus = 'playing' | 'gameover';

export interface FruitTier {
  tier: number;          // 0..10
  id: string;
  name: string;          // Chinese name
  radius: number;        // logical px in 420x620 world
  score: number;         // points awarded when merged into this tier
  primaryColor: string;
  secondaryColor: string;
}

export interface FruitBodyState {
  id: number;
  tier: number;
  x: number;
  y: number;
  radius: number;
  angle: number;
  spawnScale: number;    // 0.6 -> 1.0 pop-in animation scale
  isDanger: boolean;     // currently above danger line after grace period
  vx?: number;
  vy?: number;
}

export type AiPolicyMode = 'heuristic' | 'rl';

export interface AiOverlayState {
  active: boolean;
  targetX: number | null;
  searching: boolean;
  mode?: AiPolicyMode;
}

export interface MergeEvent {
  x: number;
  y: number;
  newTier: number;       // 1..10, or 11 when two tier-10 watermelons merge (super burst +200)
  scoreAwarded: number;
  comboCount: number;
  isFirstWatermelon: boolean;
}

export interface GameSnapshot {
  status: GameStatus;
  score: number;
  bestScore: number;
  currentTier: number;
  nextTier: number;
  dropperX: number;
  canDrop: boolean;
  fruits: FruitBodyState[];
  dangerRatio: number;     // 0..1 countdown progress toward gameover
  dangerWarning: boolean;  // true if any settled fruit is near/above danger line
  highestTier: number;     // 0..10
  watermelonCount: number;
  mergeCount: number;
}
