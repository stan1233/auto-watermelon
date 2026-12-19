import Matter from 'matter-js';
import {
  DANGER_LINE_Y,
  DROPPER_Y,
  FRUIT_TIERS,
  WALL_THICKNESS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './constants';
import type { WatermelonEngine } from './physics';
import {
  RL_FEATURE_DIM,
  RL_GAMMA,
  computeRlMergeReward,
  extractRlFeatures,
} from './rlFeatures';
import { RlValueNetwork, type SerializedRlModel } from './rlModel';
import { TRAINED_RL_MODEL } from './rlWeights';
import type { AiPolicyMode, FruitBodyState, GameSnapshot } from './types';

export interface AiTelemetry {
  targetX: number | null;
  dropsPerSec: number;
  lastSearchMs: number;
  candidatesEvaluated: number;
  phase: 'idle' | 'searching' | 'aiming';
  mode: AiPolicyMode;
}

interface SimFruit {
  id: number;
  tier: number;
  body: Matter.Body;
  isDropped: boolean;
}

export interface SimFruitSnapshot {
  tier: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
}

export interface SimRolloutResult {
  fruits: SimFruitSnapshot[];
  mergeScore: number;
  mergeCount: number;
  maxMergedTier: number;
  mergedTiers: number[];
  boardEval: number;
  totalScore: number;
}

export type RolloutEvaluator = (
  fruits: ReadonlyArray<SimFruitSnapshot>,
  mergeScore: number,
  mergeCount: number,
  maxMergedTier: number,
  mergedTiers: ReadonlyArray<number>,
) => { boardEval: number; totalScore: number };

interface Stage1Evaluation {
  x: number;
  rollout: SimRolloutResult;
  combinedScore: number;
}

interface Stage2Task {
  stage1Index: number;
  x: number;
}

interface CandidatePoint {
  x: number;
  priority: number;
}

const FIXED_DT = 1000 / 60;
const MAX_FRUIT_TIER = FRUIT_TIERS.length - 1;
const OUTER_WALL_PAD = 40;
const WALL_TOP_EXTENSION = 220;
const SUPER_MERGE_BASE_SCORE = 200;

const STAGE1_MAX_CANDIDATES = 14;
const STAGE1_MAX_STEPS = 40;
const RL_STAGE1_MAX_CANDIDATES = 20;
const RL_STAGE1_MAX_STEPS = 52;
const STAGE2_TOP_K = 3;
const STAGE2_PER_BOARD = 4;
const STAGE2_MAX_STEPS = 28;
const STAGE2_DISCOUNT = 0.45;
const EARLY_EXIT_MIN_STEP = 16;
const CHAIN_MERGE_SETTLE_STEPS = 10;
const SETTLED_SPEED_SQ = 0.5 * 0.5;
const SETTLED_TICKS_REQUIRED = 3;
const FREE_FALL_CLEARANCE = 12;
const FREE_FALL_ACTIVE_SPEED_SQ = 3.5 * 3.5;

const SLICE_COUNT = 15;
const BASELINE_COUNT = 9;
const DEDUP_DISTANCE = 8;
const HIGH_RES_BASELINE_COUNT = 11;
const HIGH_RES_DEDUP_DISTANCE = 6;
const DEFAULT_BUDGET_MS = 4.5;
const DROP_WINDOW_MS = 3000;
const READY_DEADLINE_MS = 35;

const FLOOR_LABEL = 'floor';
const WALL_LABEL = 'wall';
const FRUIT_LABEL = 'fruit';

// Exact Matter.js free-fall lookup table from DROPPER_Y under identical gravity/frictionAir.
// Avoids wasting ~12-18 Matter.Engine.update ticks while a candidate falls through empty air.
const FREE_FALL_TABLE: ReadonlyArray<{ y: number; vy: number }> = (() => {
  const table: Array<{ y: number; vy: number }> = [{ y: DROPPER_Y, vy: 0 }];
  const tempEngine = Matter.Engine.create({
    positionIterations: 2,
    velocityIterations: 2,
    gravity: { x: 0, y: 1.45, scale: 0.001 },
  });
  const body = Matter.Bodies.circle(0, DROPPER_Y, 16, {
    frictionAir: 0.008,
    density: 0.001,
  });
  Matter.Composite.add(tempEngine.world, body);
  for (let step = 1; step <= 45; step += 1) {
    Matter.Engine.update(tempEngine, FIXED_DT);
    table.push({ y: body.position.y, vy: body.velocity.y });
    if (body.position.y > WORLD_HEIGHT) break;
  }
  Matter.World.clear(tempEngine.world, false);
  Matter.Engine.clear(tempEngine);
  return table;
})();

function getFreeFallStart(
  targetStartY: number,
): { y: number; vy: number; stepsSkipped: number } {
  let bestIdx = 0;
  for (let i = 1; i < FREE_FALL_TABLE.length; i += 1) {
    if (FREE_FALL_TABLE[i].y <= targetStartY) {
      bestIdx = i;
    } else {
      break;
    }
  }
  const entry = FREE_FALL_TABLE[bestIdx];
  return { y: entry.y, vy: entry.vy, stepsSkipped: bestIdx };
}

function nowMs(): number {
  return typeof performance !== 'undefined' &&
    typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function clampDropX(x: number, radius: number): number {
  const minX = WALL_THICKNESS + radius;
  const maxX = WORLD_WIDTH - WALL_THICKNESS - radius;
  return Math.min(maxX, Math.max(minX, x));
}

function computeLandingY(
  x: number,
  radius: number,
  fruits: ReadonlyArray<{ x: number; y: number; tier: number }>,
): number {
  let landingY = WORLD_HEIGHT - WALL_THICKNESS - radius;
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    const sumR = FRUIT_TIERS[f.tier].radius + radius;
    const dx = x - f.x;
    if (Math.abs(dx) < sumR) {
      const contactY = f.y - Math.sqrt(sumR * sumR - dx * dx);
      if (contactY < landingY) {
        landingY = contactY;
      }
    }
  }
  return landingY;
}

function deduplicateCandidates(
  candidates: CandidatePoint[],
  radius: number,
  minDist = DEDUP_DISTANCE,
): CandidatePoint[] {
  const sorted = candidates
    .map((c) => ({ x: clampDropX(c.x, radius), priority: c.priority }))
    .sort((a, b) => b.priority - a.priority);

  const kept: CandidatePoint[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const cand = sorted[i];
    let tooClose = false;
    for (let j = 0; j < kept.length; j += 1) {
      if (Math.abs(cand.x - kept[j].x) < minDist) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      kept.push(cand);
    }
  }
  return kept;
}

export function generateCandidates(
  fruits: ReadonlyArray<{ x: number; y: number; tier: number }>,
  tier: number,
  maxCandidates: number,
): number[] {
  const r = FRUIT_TIERS[tier].radius;
  const minX = WALL_THICKNESS + r;
  const maxX = WORLD_WIDTH - WALL_THICKNESS - r;
  const span = Math.max(0, maxX - minX);
  const highRes = maxCandidates >= 16;
  const dedupDist = highRes ? HIGH_RES_DEDUP_DISTANCE : DEDUP_DISTANCE;
  const baselineCount = highRes ? HIGH_RES_BASELINE_COUNT : BASELINE_COUNT;

  const raw: CandidatePoint[] = [];

  // Locate highest-tier fruit as anchor for outer-flank wedge/nudge candidates.
  let highestIdx = -1;
  let highestTier = -1;
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    if (
      f.tier > highestTier ||
      (f.tier === highestTier && highestIdx >= 0 && f.y > fruits[highestIdx].y)
    ) {
      highestTier = f.tier;
      highestIdx = i;
    }
  }

  // 1. Direct & slightly offset positions over every same-tier fruit.
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    if (f.tier === tier) {
      const landY = computeLandingY(f.x, r, fruits);
      const fr = FRUIT_TIERS[f.tier].radius;
      // Slightly prefer accessible (higher/closer to surface) same-tier fruits.
      const accessible = landY <= f.y - fr * 0.25 ? 18 : 0;
      raw.push({ x: f.x, priority: 100 + accessible + f.tier * 2 });
      raw.push({ x: f.x - r * 0.45, priority: 74 + accessible * 0.4 });
      raw.push({ x: f.x + r * 0.45, priority: 74 + accessible * 0.4 });
    }
  }

  // 2. Top 3 lowest-surface valley columns across 15 vertical slices.
  const slices: Array<{ x: number; landingY: number }> = [];
  for (let s = 0; s < SLICE_COUNT; s += 1) {
    const x =
      span > 0
        ? minX + (span * (s + 0.5)) / SLICE_COUNT
        : WORLD_WIDTH * 0.5;
    slices.push({ x, landingY: computeLandingY(x, r, fruits) });
  }
  slices.sort((a, b) => b.landingY - a.landingY); // largest Y = lowest valley
  const valleyCount = Math.min(3, slices.length);
  for (let i = 0; i < valleyCount; i += 1) {
    raw.push({ x: slices[i].x, priority: 95 - i * 2 });
  }

  // 3. Adjacent nestling spots next to currentTier +/- 1 fruits.
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    if (Math.abs(f.tier - tier) === 1) {
      const offset = (FRUIT_TIERS[f.tier].radius + r) * 0.72;
      raw.push({ x: f.x - offset, priority: 66 });
      raw.push({ x: f.x + offset, priority: 66 });
    }
  }

  // 4. Outer-flank nudge/wedge candidates for high-tier fruits (tier >= 6) to roll them together.
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    if (f.tier < 6) continue;
    const rF = FRUIT_TIERS[f.tier].radius;
    const flankOffset = (rF + r) * 0.88;

    // Prefer pushing toward nearest same-tier partner, else toward the highest-tier fruit.
    let targetX: number | null = null;
    let bestDist = Infinity;
    for (let j = 0; j < fruits.length; j += 1) {
      if (j === i || fruits[j].tier !== f.tier) continue;
      const d = Math.hypot(fruits[j].x - f.x, fruits[j].y - f.y);
      if (d < bestDist) {
        bestDist = d;
        targetX = fruits[j].x;
      }
    }
    if (targetX === null && highestIdx >= 0 && highestIdx !== i) {
      targetX = fruits[highestIdx].x;
    }

    const pushRightPriority =
      targetX !== null && targetX > f.x + 8 ? 82 + f.tier : 58;
    const pushLeftPriority =
      targetX !== null && targetX < f.x - 8 ? 82 + f.tier : 58;

    // Outer-left flank nudges fruit right; outer-right flank nudges fruit left.
    raw.push({ x: f.x - flankOffset, priority: pushRightPriority });
    raw.push({ x: f.x + flankOffset, priority: pushLeftPriority });
  }

  // 5. Evenly spaced baseline points (11 in high-res RL mode, 9 otherwise).
  for (let i = 0; i < baselineCount; i += 1) {
    const x =
      baselineCount > 1 && span > 0
        ? minX + (span * i) / (baselineCount - 1)
        : WORLD_WIDTH * 0.5;
    raw.push({ x, priority: 40 });
  }

  const deduped = deduplicateCandidates(raw, r, dedupDist);

  if (deduped.length <= maxCandidates) {
    return deduped.map((c) => c.x);
  }

  // Score geometric desirability as a tiebreaker while keeping priority guarantees.
  const geomBonus = (x: number): number => {
    const landY = computeLandingY(x, r, fruits);
    const depth = (landY - DANGER_LINE_Y) / (WORLD_HEIGHT - DANGER_LINE_Y);
    let bonus = depth * 12;

    // Slight penalty for dropping straight onto a much smaller fruit.
    for (let i = 0; i < fruits.length; i += 1) {
      const f = fruits[i];
      if (f.tier < tier) {
        const fr = FRUIT_TIERS[f.tier].radius;
        if (Math.abs(x - f.x) < fr + r * 0.5 && landY < f.y) {
          bonus -= (tier - f.tier) * 2.5;
        }
      }
    }
    return bonus;
  };

  deduped.sort((a, b) => {
    const aGuaranteed = a.priority >= 90 ? 1 : 0;
    const bGuaranteed = b.priority >= 90 ? 1 : 0;
    if (aGuaranteed !== bGuaranteed) return bGuaranteed - aGuaranteed;
    return b.priority + geomBonus(b.x) - (a.priority + geomBonus(a.x));
  });

  return deduped.slice(0, maxCandidates).map((c) => c.x);
}

export function evaluateMergeReward(
  mergeScore: number,
  mergeCount: number,
  maxMergedTier: number,
): number {
  const tierBonus = maxMergedTier > 0 ? maxMergedTier * maxMergedTier * 5 : 0;
  let highTierBoost = 0;
  if (maxMergedTier >= 10) {
    highTierBoost = 8000;
  } else if (maxMergedTier === 9) {
    highTierBoost = 1600;
  } else if (maxMergedTier === 8) {
    highTierBoost = 520;
  } else if (maxMergedTier === 7) {
    highTierBoost = 160;
  }
  return mergeScore * 20 + mergeCount * 45 + tierBonus + highTierBoost;
}

export function evaluateBoard(
  fruits: ReadonlyArray<{ x: number; y: number; tier: number }>,
): number {
  const count = fruits.length;
  if (count === 0) return 80;

  const usableHeight = Math.max(
    1,
    WORLD_HEIGHT - WALL_THICKNESS - DANGER_LINE_Y,
  );
  const floorY = WORLD_HEIGHT - WALL_THICKNESS;
  const innerW = Math.max(1, WORLD_WIDTH - 2 * WALL_THICKNESS);

  // 1. Single-Corner Anchor Selection: highest-tier fruit >= 5 (tiebreak largest y).
  let anchorTier = -1;
  let anchorIdx = -1;
  let maxTier = -1;
  for (let i = 0; i < count; i += 1) {
    const f = fruits[i];
    if (f.tier > maxTier) maxTier = f.tier;
    if (f.tier < 5) continue;
    if (
      f.tier > anchorTier ||
      (f.tier === anchorTier && anchorIdx >= 0 && f.y > fruits[anchorIdx].y)
    ) {
      anchorTier = f.tier;
      anchorIdx = i;
    }
  }
  const anchorLeft =
    anchorIdx >= 0 ? fruits[anchorIdx].x <= WORLD_WIDTH * 0.5 : true;
  const wallU = (x: number): number => {
    const raw = anchorLeft
      ? (x - WALL_THICKNESS) / innerW
      : (WORLD_WIDTH - WALL_THICKNESS - x) / innerW;
    return raw < 0 ? 0 : raw > 1 ? 1 : raw;
  };

  let score = -count * 11;
  let minTopY = floorY;

  const highFruits: Array<{ x: number; y: number; tier: number; u: number; r: number }> = [];

  for (let i = 0; i < count; i += 1) {
    const a = fruits[i];
    const rA = FRUIT_TIERS[a.tier].radius;
    const topY = a.y - rA;
    if (topY < minTopY) minTopY = topY;

    // Danger line & warning-zone penalties.
    if (topY < DANGER_LINE_Y) {
      const excess = DANGER_LINE_Y - topY;
      score -= 600 + excess * 24 + excess * excess * 0.25;
    } else if (topY < DANGER_LINE_Y + 70) {
      const warn = DANGER_LINE_Y + 70 - topY;
      score -= warn * warn * 0.14;
    }

    // Gravity-order bonus: larger fruits lower keeps ceiling clear.
    const depthFrac = Math.max(0, Math.min(1.2, (a.y - DANGER_LINE_Y) / usableHeight));
    score += Math.pow(a.tier + 1, 1.6) * depthFrac * 10;

    // Keep big fruits (tier >= 6) flush on the floor (no trapped garbage beneath!).
    if (a.tier >= 6) {
      const floorGap = Math.max(0, floorY - (a.y + rA));
      score -= floorGap * 0.9 * (a.tier - 5);
    }

    // Discourage small fruits (tier <= 3) settling in the bottom trench once big fruits exist.
    if (maxTier >= 5 && a.tier <= 3 && a.y > 340) {
      const lowFrac = (a.y - 340) / Math.max(1, floorY - 340);
      score -= lowFrac * lowFrac * 14 * (4 - a.tier);
    }

    // Gentle single-corner anchor-wall bias (replaces broken double-wall line).
    const uA = wallU(a.x);
    if (a.tier >= 4) {
      score += (1 - uA) * Math.pow(a.tier - 3, 1.5) * 2;
    }
    if (a.tier >= 5) {
      highFruits.push({ x: a.x, y: a.y, tier: a.tier, u: uA, r: rA });
    }

    // Pairwise heuristics: buried small fruits, monotonic ordering, magnetism & adjacency.
    for (let j = i + 1; j < count; j += 1) {
      const b = fruits[j];
      const rB = FRUIT_TIERS[b.tier].radius;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const absDx = Math.abs(dx);
      const sumR = rA + rB;

      // Buried small fruit penalty (extra harsh under tier >= 7).
      if (a.tier !== b.tier && absDx < sumR) {
        const aIsUpper = a.y < b.y;
        const upper = aIsUpper ? a : b;
        const lower = aIsUpper ? b : a;
        if (upper.tier > lower.tier) {
          const lowerR = aIsUpper ? rB : rA;
          const overlap = sumR - absDx;
          const overlapRatio = overlap / Math.min(sumR, lowerR * 2);
          const tierDiff = upper.tier - lower.tier;
          const bigMult = upper.tier >= 7 ? 2.4 : 1.0;
          score -= (34 + tierDiff * 36) * overlapRatio * bigMult;
        }
      }

      // Gentle pairwise monotonic ordering toward anchor wall for high tiers.
      if (a.tier !== b.tier) {
        const big = a.tier > b.tier ? a : b;
        const small = a.tier > b.tier ? b : a;
        if (big.tier >= 5 && small.tier <= 6) {
          const uBig = wallU(big.x);
          const uSmall = wallU(small.x);
          if (uBig > uSmall) {
            score -= (uBig - uSmall) * (big.tier - 3) * 6;
          }
        }
      }

      // Strong same-tier high-fruit magnetism (tier >= 5): never split T7/T8/T9!
      if (a.tier === b.tier && a.tier >= 5) {
        const dist = Math.hypot(dx, dy);
        score -= (dist / innerW) * Math.pow(a.tier - 3, 2) * 42;
      }

      // Adjacency & chain-ladder reward for touching/nearby equal or +/-1 pairs.
      const maxCheck = sumR + 52;
      if (absDx < maxCheck && Math.abs(dy) < maxCheck) {
        const gap = Math.hypot(dx, dy) - sumR;
        if (a.tier === b.tier && gap < 52) {
          score += (32 + a.tier * 10) * (1 - Math.max(0, gap) / 52);
        } else if (Math.abs(a.tier - b.tier) === 1 && gap < 40) {
          score +=
            (18 + Math.min(a.tier, b.tier) * 7) *
            (1 - Math.max(0, gap) / 40);
        }
      }
    }
  }

  // Top-tier chain-ladder cohesion + anti-wedge penalty between same-tier high fruits.
  if (highFruits.length >= 2) {
    highFruits.sort((p, q) => q.tier - p.tier || p.u - q.u);
    for (let k = 0; k < highFruits.length - 1; k += 1) {
      const p = highFruits[k];
      const q = highFruits[k + 1];
      if (p.tier - q.tier <= 1) {
        const dist = Math.hypot(p.x - q.x, p.y - q.y);
        const gap = Math.max(0, dist - (p.r + q.r));
        score -= (gap / innerW) * (q.tier - 3) * 30;
      }
      if (p.tier === q.tier) {
        const minX = Math.min(p.x, q.x);
        const maxX = Math.max(p.x, q.x);
        const bandTop = Math.min(p.y, q.y) - p.r * 0.8;
        const bandBot = Math.max(p.y, q.y) + p.r * 0.8;
        for (let i = 0; i < count; i += 1) {
          const o = fruits[i];
          if (o.tier >= p.tier) continue;
          const oR = FRUIT_TIERS[o.tier].radius;
          if (
            o.x + oR > minX &&
            o.x - oR < maxX &&
            o.y + oR > bandTop &&
            o.y - oR < bandBot
          ) {
            score -= 32 * (p.tier - 4);
          }
        }
      }
    }
  }

  // Overall stack height penalty.
  const heightFrac = Math.max(0, (floorY - minTopY) / usableHeight);
  score -= heightFrac * heightFrac * 45;

  return score;
}

export class HeadlessSimulator {
  private readonly engine: Matter.Engine;
  private readonly world: Matter.World;
  private readonly simFruits = new Map<number, SimFruit>();
  private readonly pendingMerges: Array<{ idA: number; idB: number }> = [];

  constructor() {
    this.engine = Matter.Engine.create({
      positionIterations: 4,
      velocityIterations: 4,
      gravity: { x: 0, y: 1.45, scale: 0.001 },
    });
    this.world = this.engine.world;

    const wallOptions: Matter.IBodyDefinition = {
      isStatic: true,
      friction: 0.4,
      frictionStatic: 0.5,
      restitution: 0.15,
    };
    const wallWidth = WALL_THICKNESS + OUTER_WALL_PAD;
    const wallHeight = WORLD_HEIGHT + WALL_TOP_EXTENSION + OUTER_WALL_PAD;
    const wallCenterY =
      (-WALL_TOP_EXTENSION + WORLD_HEIGHT + OUTER_WALL_PAD) / 2;

    const leftWall = Matter.Bodies.rectangle(
      WALL_THICKNESS - wallWidth / 2,
      wallCenterY,
      wallWidth,
      wallHeight,
      { ...wallOptions, label: WALL_LABEL },
    );
    const rightWall = Matter.Bodies.rectangle(
      WORLD_WIDTH - WALL_THICKNESS + wallWidth / 2,
      wallCenterY,
      wallWidth,
      wallHeight,
      { ...wallOptions, label: WALL_LABEL },
    );
    const floorHeight = WALL_THICKNESS + OUTER_WALL_PAD;
    const floor = Matter.Bodies.rectangle(
      WORLD_WIDTH / 2,
      WORLD_HEIGHT - WALL_THICKNESS + floorHeight / 2,
      WORLD_WIDTH + OUTER_WALL_PAD * 2,
      floorHeight,
      { ...wallOptions, label: FLOOR_LABEL },
    );
    Matter.Composite.add(this.world, [leftWall, rightWall, floor]);
  }

  public simulateDrop(
    sourceFruits: ReadonlyArray<SimFruitSnapshot>,
    dropTier: number,
    dropX: number,
    maxSteps: number,
    customEval?: RolloutEvaluator,
  ): SimRolloutResult {
    this.resetWorld();

    const dropRadius = FRUIT_TIERS[dropTier].radius;
    const clampedX = clampDropX(dropX, dropRadius);
    let columnClear = true;

    const bodies: Matter.Body[] = [];
    for (let i = 0; i < sourceFruits.length; i += 1) {
      const f = sourceFruits[i];
      if (
        columnClear &&
        Math.abs(f.x - clampedX) < FRUIT_TIERS[f.tier].radius + dropRadius + 24 &&
        f.vx * f.vx + f.vy * f.vy > FREE_FALL_ACTIVE_SPEED_SQ
      ) {
        columnClear = false;
      }
      const body = this.createFruitBody(f.tier, f.x, f.y, f.angle);
      if (f.vx !== 0 || f.vy !== 0) {
        Matter.Body.setVelocity(body, { x: f.vx, y: f.vy });
      }
      this.simFruits.set(body.id, {
        id: body.id,
        tier: f.tier,
        body,
        isDropped: false,
      });
      bodies.push(body);
    }

    // Fast-forward dropped fruit through empty air using exact Matter.js kinematics.
    let spawnY = DROPPER_Y;
    let spawnVy = 0;
    let stepsSkipped = 0;
    if (columnClear) {
      const landingY = computeLandingY(clampedX, dropRadius, sourceFruits);
      const targetStartY = landingY - FREE_FALL_CLEARANCE;
      if (targetStartY > DROPPER_Y + 20) {
        const ff = getFreeFallStart(targetStartY);
        spawnY = ff.y;
        spawnVy = ff.vy;
        stepsSkipped = Math.min(ff.stepsSkipped, Math.max(0, maxSteps - 14));
      }
    }

    const droppedBody = this.createFruitBody(dropTier, clampedX, spawnY, 0);
    if (spawnVy !== 0) {
      Matter.Body.setVelocity(droppedBody, { x: 0, y: spawnVy });
    }
    this.simFruits.set(droppedBody.id, {
      id: droppedBody.id,
      tier: dropTier,
      body: droppedBody,
      isDropped: true,
    });
    bodies.push(droppedBody);

    Matter.Composite.add(this.world, bodies);

    let mergeScore = 0;
    let mergeCount = 0;
    let maxMergedTier = 0;
    const mergedTiers: number[] = [];
    let droppedMerged = false;
    let lastMergeStep = -1;
    let settledTicks = 0;
    const simSteps = Math.max(12, maxSteps - stepsSkipped);

    for (let step = 1; step <= simSteps; step += 1) {
      Matter.Engine.update(this.engine, FIXED_DT);

      const pairsList = this.engine.pairs.list;
      for (let p = 0; p < pairsList.length; p += 1) {
        const pair = pairsList[p];
        if (!pair.isActive) continue;
        const a = this.simFruits.get(pair.bodyA.id);
        const b = this.simFruits.get(pair.bodyB.id);
        if (a && b && a.tier === b.tier) {
          this.pendingMerges.push({ idA: a.id, idB: b.id });
        }
      }

      if (this.pendingMerges.length > 0) {
        const consumed = new Set<number>();
        const pairs = this.pendingMerges.splice(0, this.pendingMerges.length);

        for (let i = 0; i < pairs.length; i += 1) {
          const { idA, idB } = pairs[i];
          if (idA === idB || consumed.has(idA) || consumed.has(idB)) continue;
          const fruitA = this.simFruits.get(idA);
          const fruitB = this.simFruits.get(idB);
          if (!fruitA || !fruitB || fruitA.tier !== fruitB.tier) continue;

          consumed.add(idA);
          consumed.add(idB);

          const tier = fruitA.tier;
          const midX = (fruitA.body.position.x + fruitB.body.position.x) * 0.5;
          const midY = (fruitA.body.position.y + fruitB.body.position.y) * 0.5;
          const involvedDropped = fruitA.isDropped || fruitB.isDropped;

          Matter.Composite.remove(this.world, [fruitA.body, fruitB.body]);
          this.simFruits.delete(idA);
          this.simFruits.delete(idB);

          mergeCount += 1;
          lastMergeStep = step;
          if (involvedDropped) droppedMerged = true;

          const isSuper = tier >= MAX_FRUIT_TIER;
          if (isSuper) {
            mergeScore += SUPER_MERGE_BASE_SCORE;
            mergedTiers.push(MAX_FRUIT_TIER + 1);
            if (MAX_FRUIT_TIER > maxMergedTier) maxMergedTier = MAX_FRUIT_TIER;
            const sx = Math.min(
              WORLD_WIDTH - WALL_THICKNESS,
              Math.max(WALL_THICKNESS, midX),
            );
            const sy = Math.min(WORLD_HEIGHT - WALL_THICKNESS, midY);
            this.applyRadialNudge(sx, sy, 280, 5.2, -1);
          } else {
            const newTier = tier + 1;
            const newRadius = FRUIT_TIERS[newTier].radius;
            mergeScore += FRUIT_TIERS[newTier].score;
            mergedTiers.push(newTier);
            if (newTier > maxMergedTier) maxMergedTier = newTier;

            const sx = clampDropX(midX, newRadius);
            const sy = Math.min(
              WORLD_HEIGHT - WALL_THICKNESS - newRadius,
              midY,
            );
            const mergedBody = this.createFruitBody(newTier, sx, sy, 0);
            Matter.Composite.add(this.world, mergedBody);
            this.simFruits.set(mergedBody.id, {
              id: mergedBody.id,
              tier: newTier,
              body: mergedBody,
              isDropped: involvedDropped,
            });
            this.applyRadialNudge(
              sx,
              sy,
              newRadius * 2.4,
              2.6,
              mergedBody.id,
            );
          }
        }
      }

      const virtualStep = step + stepsSkipped;
      if (virtualStep >= EARLY_EXIT_MIN_STEP) {
        if (
          droppedMerged &&
          lastMergeStep >= 0 &&
          step - lastMergeStep >= CHAIN_MERGE_SETTLE_STEPS
        ) {
          break;
        }

        let allSettled = true;
        for (const rec of this.simFruits.values()) {
          const vx = rec.body.velocity.x;
          const vy = rec.body.velocity.y;
          if (vx * vx + vy * vy >= SETTLED_SPEED_SQ) {
            allSettled = false;
            break;
          }
        }
        if (allSettled) {
          settledTicks += 1;
          if (settledTicks >= SETTLED_TICKS_REQUIRED) break;
        } else {
          settledTicks = 0;
        }
      }
    }

    const resultFruits: SimFruitSnapshot[] = [];
    for (const rec of this.simFruits.values()) {
      resultFruits.push({
        tier: rec.tier,
        x: rec.body.position.x,
        y: rec.body.position.y,
        vx: rec.body.velocity.x,
        vy: rec.body.velocity.y,
        angle: rec.body.angle,
      });
    }

    let boardEval: number;
    let totalScore: number;
    if (customEval) {
      const evaluated = customEval(
        resultFruits,
        mergeScore,
        mergeCount,
        maxMergedTier,
        mergedTiers,
      );
      boardEval = evaluated.boardEval;
      totalScore = evaluated.totalScore;
    } else {
      boardEval = evaluateBoard(resultFruits);
      totalScore =
        boardEval + evaluateMergeReward(mergeScore, mergeCount, maxMergedTier);
    }

    return {
      fruits: resultFruits,
      mergeScore,
      mergeCount,
      maxMergedTier,
      mergedTiers,
      boardEval,
      totalScore,
    };
  }

  private createFruitBody(
    tier: number,
    x: number,
    y: number,
    angle: number,
  ): Matter.Body {
    const info = FRUIT_TIERS[tier];
    return Matter.Bodies.circle(
      x,
      y,
      info.radius,
      {
        label: FRUIT_LABEL,
        angle,
        restitution: 0.22,
        friction: 0.35,
        frictionStatic: 0.5,
        frictionAir: 0.008,
        density: 0.001 + tier * 0.00018,
        slop: 0.05,
      },
      12,
    );
  }

  private applyRadialNudge(
    cx: number,
    cy: number,
    effectRadius: number,
    maxSpeed: number,
    excludeId: number,
  ): void {
    const maxFruitSpeed = 12;
    for (const rec of this.simFruits.values()) {
      if (rec.id === excludeId) continue;
      const dx = rec.body.position.x - cx;
      const dy = rec.body.position.y - cy;
      const dist = Math.hypot(dx, dy);
      const threshold = effectRadius + FRUIT_TIERS[rec.tier].radius;
      if (dist >= threshold) continue;

      const speedAdd = maxSpeed * (1 - dist / threshold);
      const nx = dist > 1e-3 ? dx / dist : 0;
      const ny = dist > 1e-3 ? dy / dist : -1;
      const vx = rec.body.velocity.x + nx * speedAdd;
      const vy = rec.body.velocity.y + ny * speedAdd;
      const speed = Math.hypot(vx, vy);
      if (speed > maxFruitSpeed) {
        const s = maxFruitSpeed / speed;
        Matter.Body.setVelocity(rec.body, { x: vx * s, y: vy * s });
      } else {
        Matter.Body.setVelocity(rec.body, { x: vx, y: vy });
      }
    }
  }

  private resetWorld(): void {
    this.pendingMerges.length = 0;
    this.simFruits.clear();
    Matter.Composite.clear(this.world, true);
    Matter.Engine.clear(this.engine);
  }
}

export function toSimSnapshots(fruits: ReadonlyArray<FruitBodyState>): SimFruitSnapshot[] {
  const out: SimFruitSnapshot[] = new Array(fruits.length);
  for (let i = 0; i < fruits.length; i += 1) {
    const f = fruits[i];
    out[i] = {
      tier: f.tier,
      x: f.x,
      y: f.y,
      vx: f.vx ?? 0,
      vy: f.vy ?? 0,
      angle: f.angle,
    };
  }
  return out;
}

export class WatermelonAIController {
  private readonly sim = new HeadlessSimulator();
  private readonly rlNet: RlValueNetwork | null;
  private readonly rlFeatureBuf = new Float32Array(RL_FEATURE_DIM);
  private mode: AiPolicyMode;

  private phase: 'idle' | 'searching' | 'aiming' = 'idle';
  private settleRemainingMs = 0;
  private readyWaitMs = 0;

  private searchTier = -1;
  private searchNextTier = -1;
  private baseFruits: SimFruitSnapshot[] = [];
  private stage1Candidates: number[] = [];
  private stage1Index = 0;
  private stage1Results: Stage1Evaluation[] = [];

  private stage2Built = false;
  private stage2Tasks: Stage2Task[] = [];
  private stage2Index = 0;
  private stage2BestGain: number[] = [];

  private targetX: number | null = null;
  private bestScore = -Infinity;
  private candidatesEvaluated = 0;
  private currentSearchMs = 0;
  private lastSearchMs = 0;
  private estRolloutMs = 0.8;

  private dropTimestamps: number[] = [];
  private simClockMs = 0;

  constructor(
    initialMode?: AiPolicyMode,
    customModel?: SerializedRlModel | null,
  ) {
    const modelData =
      customModel !== undefined ? customModel : TRAINED_RL_MODEL;
    if (
      modelData !== null &&
      Array.isArray(modelData.dims) &&
      modelData.dims[0] === RL_FEATURE_DIM
    ) {
      this.rlNet = RlValueNetwork.fromJSON(modelData);
    } else {
      this.rlNet = null;
    }

    if (initialMode === 'rl' && this.rlNet !== null) {
      this.mode = 'rl';
    } else if (initialMode === 'heuristic') {
      this.mode = 'heuristic';
    } else {
      this.mode = this.rlNet !== null ? 'rl' : 'heuristic';
    }
  }

  public setMode(mode: AiPolicyMode): void {
    const nextMode: AiPolicyMode =
      mode === 'rl' && this.rlNet !== null ? 'rl' : 'heuristic';
    if (nextMode === this.mode) return;
    this.mode = nextMode;
    this.clearSearch();
    this.phase = 'idle';
    this.settleRemainingMs = 0;
  }

  public getMode(): AiPolicyMode {
    return this.mode;
  }

  public hasRlModel(): boolean {
    return this.rlNet !== null;
  }

  public reset(): void {
    this.phase = 'idle';
    this.settleRemainingMs = 0;
    this.readyWaitMs = 0;
    this.clearSearch();
    this.lastSearchMs = 0;
    this.dropTimestamps = [];
    this.simClockMs = 0;
  }

  public tick(
    engine: WatermelonEngine,
    realDeltaMs: number,
    speedMultiplier: number,
    budgetMs = DEFAULT_BUDGET_MS,
  ): AiTelemetry {
    const dt = Number.isFinite(realDeltaMs) && realDeltaMs > 0 ? realDeltaMs : 0;
    this.simClockMs += dt;
    const now = this.simClockMs;
    const speed = speedMultiplier >= 2 ? speedMultiplier : 1;
    const snapshot = engine.getSnapshot();

    if (snapshot.status !== 'playing') {
      this.clearSearch();
      this.phase = 'idle';
      this.readyWaitMs = 0;
      return this.buildTelemetry(now);
    }

    if (snapshot.canDrop) {
      this.readyWaitMs += dt;
    } else {
      this.readyWaitMs = 0;
    }

    // If the board's currentTier changed externally (e.g., manual drop/restart), restart search.
    if (
      (this.phase === 'searching' || this.phase === 'aiming') &&
      snapshot.currentTier !== this.searchTier
    ) {
      this.clearSearch();
      this.phase = 'idle';
      this.settleRemainingMs = 0;
    }

    const glideSpeed = speed >= 2 ? 2400 : 900;

    if (this.phase === 'idle') {
      if (this.settleRemainingMs > 0) {
        this.settleRemainingMs = Math.max(0, this.settleRemainingMs - dt);
      }
      if (this.settleRemainingMs <= 0) {
        this.startSearch(snapshot);
      }
    }

    if (this.phase === 'searching') {
      const sliceStart = nowMs();
      const effectiveBudget =
        Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : DEFAULT_BUDGET_MS;
      let ranInSlice = 0;
      let finishedNow = false;

      while (true) {
        const elapsed = nowMs() - sliceStart;
        if (
          ranInSlice > 0 &&
          elapsed + this.estRolloutMs * 0.7 >= effectiveBudget
        ) {
          break;
        }
        if (elapsed >= effectiveBudget && ranInSlice > 0) {
          break;
        }

        if (this.stage1Index < this.stage1Candidates.length) {
          const r0 = nowMs();
          this.stepStage1();
          this.updateRolloutEstimate(nowMs() - r0);
          ranInSlice += 1;
        } else if (!this.stage2Built) {
          if (!this.buildStage2()) {
            finishedNow = true;
            break;
          }
        } else if (this.stage2Index < this.stage2Tasks.length) {
          const r0 = nowMs();
          this.stepStage2();
          this.updateRolloutEstimate(nowMs() - r0);
          ranInSlice += 1;
        } else {
          finishedNow = true;
          break;
        }
      }

      this.currentSearchMs += nowMs() - sliceStart;

      if (finishedNow) {
        this.finalizeSearch();
      } else {
        const stage1Done = this.stage1Index >= this.stage1Candidates.length;

        // Deadline safety valve: if canDrop has waited > 35ms after Stage 1, fire immediately.
        if (
          stage1Done &&
          this.readyWaitMs > READY_DEADLINE_MS &&
          this.targetX !== null
        ) {
          this.finalizeSearch();
        } else if (
          this.readyWaitMs > READY_DEADLINE_MS * 2.5 &&
          this.targetX !== null
        ) {
          this.finalizeSearch();
        } else if (stage1Done && this.targetX !== null) {
          // Start gliding concurrently with Stage-2 & cooldown.
          this.glideDropper(engine, snapshot, this.targetX, glideSpeed, dt);
        }
      }
    }

    if (this.phase === 'aiming' && this.targetX !== null) {
      const radius = FRUIT_TIERS[snapshot.currentTier].radius;
      const clampedTarget = clampDropX(this.targetX, radius);
      this.glideDropper(engine, snapshot, clampedTarget, glideSpeed, dt);

      const updated = engine.getSnapshot();
      const dist = Math.abs(updated.dropperX - clampedTarget);
      if (
        updated.canDrop &&
        (dist <= 2 || this.readyWaitMs > READY_DEADLINE_MS)
      ) {
        engine.setDropperX(clampedTarget);
        if (engine.drop()) {
          this.dropTimestamps.push(now);
          this.pruneDropTimestamps(now);
          this.clearSearch();
          this.phase = 'idle';
          this.readyWaitMs = 0;
          this.settleRemainingMs = speed >= 2 ? 40 : 100;
        }
      }
    }

    return this.buildTelemetry(now);
  }

  private startSearch(snapshot: GameSnapshot): void {
    this.clearSearch();
    this.phase = 'searching';
    this.searchTier = snapshot.currentTier;
    this.searchNextTier = snapshot.nextTier;
    this.baseFruits = toSimSnapshots(snapshot.fruits);
    const maxCandidates =
      this.mode === 'rl' && this.rlNet !== null
        ? RL_STAGE1_MAX_CANDIDATES
        : STAGE1_MAX_CANDIDATES;
    this.stage1Candidates = generateCandidates(
      this.baseFruits,
      this.searchTier,
      maxCandidates,
    );
    this.targetX =
      this.stage1Candidates.length > 0 ? this.stage1Candidates[0] : snapshot.dropperX;
  }

  private stepStage1(): void {
    const x = this.stage1Candidates[this.stage1Index];
    this.stage1Index += 1;

    const useRl = this.mode === 'rl' && this.rlNet !== null;
    const customEval = useRl
      ? (
          fruits: ReadonlyArray<SimFruitSnapshot>,
          mergeScore: number,
          _mergeCount: number,
          _maxMergedTier: number,
          mergedTiers: ReadonlyArray<number>,
        ) => {
          const value = this.rlNet!.predict(
            extractRlFeatures(fruits, this.searchNextTier, this.rlFeatureBuf),
          );
          const boardEval = RL_GAMMA * value;
          return {
            boardEval,
            totalScore: computeRlMergeReward(mergeScore, mergedTiers) + boardEval,
          };
        }
      : undefined;

    const rollout = this.sim.simulateDrop(
      this.baseFruits,
      this.searchTier,
      x,
      useRl ? RL_STAGE1_MAX_STEPS : STAGE1_MAX_STEPS,
      customEval,
    );
    this.candidatesEvaluated += 1;

    this.stage1Results.push({
      x,
      rollout,
      combinedScore: rollout.totalScore,
    });

    if (rollout.totalScore > this.bestScore) {
      this.bestScore = rollout.totalScore;
      this.targetX = x;
    }
  }

  private buildStage2(): boolean {
    this.stage2Built = true;
    this.stage1Results.sort((a, b) => b.rollout.totalScore - a.rollout.totalScore);

    if (this.stage1Results.length > 0) {
      this.bestScore = this.stage1Results[0].rollout.totalScore;
      this.targetX = this.stage1Results[0].x;
    }

    // RL mode runs exact 1-step high-precision lookahead only (matches TD(λ) training).
    if (this.mode === 'rl' && this.rlNet !== null) {
      this.stage2Tasks = [];
      return false;
    }

    const topK = Math.min(STAGE2_TOP_K, this.stage1Results.length);
    this.stage2BestGain = new Array(topK).fill(-Infinity);
    this.stage2Tasks = [];

    for (let i = 0; i < topK; i += 1) {
      const s1 = this.stage1Results[i];
      const nextCandidates = generateCandidates(
        s1.rollout.fruits,
        this.searchNextTier,
        STAGE2_PER_BOARD,
      );
      for (let j = 0; j < nextCandidates.length; j += 1) {
        this.stage2Tasks.push({ stage1Index: i, x: nextCandidates[j] });
      }
    }

    return this.stage2Tasks.length > 0;
  }

  private stepStage2(): void {
    const task = this.stage2Tasks[this.stage2Index];
    this.stage2Index += 1;

    const s1 = this.stage1Results[task.stage1Index];
    const s2 = this.sim.simulateDrop(
      s1.rollout.fruits,
      this.searchNextTier,
      task.x,
      STAGE2_MAX_STEPS,
    );
    this.candidatesEvaluated += 1;

    const stage2Gain = s2.totalScore - s1.rollout.boardEval;
    if (stage2Gain > this.stage2BestGain[task.stage1Index]) {
      this.stage2BestGain[task.stage1Index] = stage2Gain;
      s1.combinedScore =
        s1.rollout.totalScore + STAGE2_DISCOUNT * stage2Gain;
    }

    // Keep provisional targetX synced with the best evaluated beam so far.
    let bestIdx = 0;
    let bestVal = this.stage1Results[0].combinedScore;
    const limit = Math.min(STAGE2_TOP_K, this.stage1Results.length);
    for (let i = 1; i < limit; i += 1) {
      if (this.stage1Results[i].combinedScore > bestVal) {
        bestVal = this.stage1Results[i].combinedScore;
        bestIdx = i;
      }
    }
    this.bestScore = bestVal;
    this.targetX = this.stage1Results[bestIdx].x;
  }

  private finalizeSearch(): void {
    this.lastSearchMs = this.currentSearchMs;
    this.phase = 'aiming';
  }

  private updateRolloutEstimate(ms: number): void {
    if (ms > 0) {
      this.estRolloutMs = this.estRolloutMs * 0.7 + ms * 0.3;
    }
  }

  private glideDropper(
    engine: WatermelonEngine,
    snapshot: GameSnapshot,
    targetX: number,
    glideSpeed: number,
    dtMs: number,
  ): void {
    const diff = targetX - snapshot.dropperX;
    const maxStep = (glideSpeed * dtMs) / 1000;
    if (Math.abs(diff) <= maxStep) {
      engine.setDropperX(targetX);
    } else {
      engine.moveDropperBy(Math.sign(diff) * maxStep);
    }
  }

  private clearSearch(): void {
    this.searchTier = -1;
    this.searchNextTier = -1;
    this.baseFruits = [];
    this.stage1Candidates = [];
    this.stage1Index = 0;
    this.stage1Results = [];
    this.stage2Built = false;
    this.stage2Tasks = [];
    this.stage2Index = 0;
    this.stage2BestGain = [];
    this.targetX = null;
    this.bestScore = -Infinity;
    this.candidatesEvaluated = 0;
    this.currentSearchMs = 0;
  }

  private pruneDropTimestamps(now: number): void {
    const cutoff = now - DROP_WINDOW_MS;
    while (this.dropTimestamps.length > 0 && this.dropTimestamps[0] < cutoff) {
      this.dropTimestamps.shift();
    }
  }

  private buildTelemetry(now: number): AiTelemetry {
    this.pruneDropTimestamps(now);
    const count = this.dropTimestamps.length;
    let dropsPerSec = 0;
    if (count > 0) {
      const elapsed = Math.min(DROP_WINDOW_MS, Math.max(250, now));
      dropsPerSec = (count * 1000) / elapsed;
    }

    return {
      targetX: this.targetX,
      dropsPerSec,
      lastSearchMs: this.lastSearchMs,
      candidatesEvaluated: this.candidatesEvaluated,
      phase: this.phase,
      mode: this.mode,
    };
  }
}
