import {
  DANGER_LINE_Y,
  FRUIT_TIERS,
  WALL_THICKNESS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './constants';

export const RL_FEATURE_DIM = 52;
export const RL_GAMMA = 0.99;
export const RL_REWARD_SCALE = 100;
export const RL_TERMINAL_PENALTY = -3.0;
export const RL_SURVIVAL_BONUS = 0.02;
export const RL_MILESTONE_BONUS: Readonly<Record<number, number>> = {
  7: 0.2,
  8: 0.6,
  9: 1.8,
  10: 6.0,
  11: 10.0,
};

export interface RlFruitLike {
  tier: number;
  x: number;
  y: number;
}

/**
 * Shared RL merge reward combining scaled score delta and milestone tier bonuses.
 * Used identically by both lookahead inference (ai.ts) and RL worker training.
 */
export function computeRlMergeReward(
  scoreDelta: number,
  mergedTiers: ReadonlyArray<number>,
): number {
  let reward = scoreDelta / RL_REWARD_SCALE;
  for (let i = 0; i < mergedTiers.length; i += 1) {
    reward += RL_MILESTONE_BONUS[mergedTiers[i]] ?? 0;
  }
  return reward;
}

const NUM_BINS = 8;
const NUM_TIERS = 11;
const NUM_NEXT_ONEHOT = 5;
const INNER_LEFT = WALL_THICKNESS;
const INNER_RIGHT = WORLD_WIDTH - WALL_THICKNESS;
const INNER_WIDTH = Math.max(1, INNER_RIGHT - INNER_LEFT);
const FLOOR_Y = WORLD_HEIGHT - WALL_THICKNESS;
const USABLE_HEIGHT = Math.max(1, FLOOR_Y - DANGER_LINE_Y);
const INNER_AREA = Math.max(1, INNER_WIDTH * USABLE_HEIGHT);
const BIN_WIDTH = INNER_WIDTH / NUM_BINS;
const WARNING_MARGIN = 65;
const MIRROR_CENTER_EPS = 4;
const MID_X = WORLD_WIDTH * 0.5;
const MAX_CORNER_DIST = Math.hypot(INNER_WIDTH, USABLE_HEIGHT);

// Reusable scratch buffers to keep feature extraction allocation-free in hot loops.
let scratchX = new Float32Array(64);
const scratchBinTop = new Float32Array(NUM_BINS);
const scratchBinHeight = new Float32Array(NUM_BINS);
const scratchBinMaxTier = new Int8Array(NUM_BINS);
const scratchTierCounts = new Int32Array(NUM_TIERS);
const top4Idx = new Int32Array(4);
const top4Tier = new Int8Array(4);
const top4Y = new Float32Array(4);
const top4X = new Float32Array(4);

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < lo ? lo : v > hi ? hi : v;
}

function computeAccessibility(
  idx: number,
  fruits: ReadonlyArray<RlFruitLike>,
  cxArr: Float32Array,
  targetRadius: number,
): number {
  const f = fruits[idx];
  const fx = cxArr[idx];
  const fy = f.y;
  const fr = FRUIT_TIERS[f.tier].radius;

  let blockCount = 0;
  for (let j = 0; j < fruits.length; j += 1) {
    if (j === idx) continue;
    const o = fruits[j];
    if (o.y >= fy) continue;
    const or = FRUIT_TIERS[o.tier].radius;
    const dx = Math.abs(cxArr[j] - fx);
    if (dx < or + Math.min(fr, targetRadius) * 0.85) {
      blockCount += 1;
    }
  }

  return 1 / (1 + blockCount * 0.9);
}

/**
 * Extracts a 52-dimensional, stably mirror-canonicalized Float32 feature vector
 * describing a board afterstate and the upcoming fruit tier.
 *
 * Layout:
 *   [0..7]   8 global/survival features
 *   [8..15]  8 canonicalized column surface heights
 *   [16..26] 11 tier counts (tier 0..10)
 *   [27..38] 12 strategic Suika features
 *   [39..43] 5 nextTier one-hot features (0..4)
 *   [44..51] 8 endgame/watermelon synthesis features
 */
export function extractRlFeatures(
  fruits: ReadonlyArray<RlFruitLike>,
  nextTier: number,
  out?: Float32Array,
): Float32Array {
  const feat =
    out && out.length >= RL_FEATURE_DIM
      ? out
      : new Float32Array(RL_FEATURE_DIM);
  feat.fill(0);

  const count = fruits.length;
  const clampedNext = Math.max(
    0,
    Math.min(NUM_NEXT_ONEHOT - 1, Math.floor(nextTier)),
  );

  // Next-tier one-hot [39..43] is populated even on empty boards.
  feat[39 + clampedNext] = 1;

  if (count === 0) {
    return feat;
  }

  if (scratchX.length < count) {
    scratchX = new Float32Array(count * 2);
  }

  // First pass: locate highest & second-highest fruits and COM for stable mirror canonicalization.
  let highestTier = -1;
  let secondHighestTier = -1;
  let highestIdx = -1;
  let secondHighestIdx = -1;
  let comNum = 0;
  let comDen = 0;

  for (let i = 0; i < count; i += 1) {
    const f = fruits[i];
    const t = Math.max(0, Math.min(NUM_TIERS - 1, f.tier));
    const w = (t + 1) * (t + 1);
    comNum += w * f.x;
    comDen += w;

    if (
      t > highestTier ||
      (t === highestTier && highestIdx >= 0 && f.y > fruits[highestIdx].y)
    ) {
      secondHighestTier = highestTier;
      secondHighestIdx = highestIdx;
      highestTier = t;
      highestIdx = i;
    } else if (
      t > secondHighestTier ||
      (t === secondHighestTier &&
        secondHighestIdx >= 0 &&
        f.y > fruits[secondHighestIdx].y)
    ) {
      secondHighestTier = t;
      secondHighestIdx = i;
    }
  }

  // Canonicalize strictly by highest-tier fruit's X so largest fruit always sits on canonical left.
  let mirror = false;
  if (
    highestIdx >= 0 &&
    Math.abs(fruits[highestIdx].x - MID_X) > MIRROR_CENTER_EPS
  ) {
    mirror = fruits[highestIdx].x > MID_X;
  } else if (
    secondHighestIdx >= 0 &&
    Math.abs(fruits[secondHighestIdx].x - MID_X) > MIRROR_CENTER_EPS
  ) {
    mirror = fruits[secondHighestIdx].x > MID_X;
  } else if (comDen > 0) {
    mirror = comNum / comDen > MID_X;
  }

  scratchBinTop.fill(FLOOR_Y);
  scratchBinMaxTier.fill(-1);
  scratchTierCounts.fill(0);

  let totalArea = 0;
  let minTopY = FLOOR_Y;
  let sumTopY = 0;
  let dangerCount = 0;
  let dangerExcessSum = 0;
  let warningCount = 0;

  let gravityNum = 0;
  let gravityDen = 0;

  let bigCount = 0;
  let minBigX = INNER_RIGHT;
  let maxBigX = INNER_LEFT;
  let totalMass = 0;

  // Track top-4 highest-tier fruits sorted descending by (tier, y, canonicalX).
  let top4Len = 0;

  for (let i = 0; i < count; i += 1) {
    const f = fruits[i];
    const t = Math.max(0, Math.min(NUM_TIERS - 1, f.tier));
    const r = FRUIT_TIERS[t].radius;
    const cx = mirror ? WORLD_WIDTH - f.x : f.x;
    scratchX[i] = cx;

    const topY = f.y - r;
    totalArea += Math.PI * r * r;
    totalMass += 1 << t;
    if (topY < minTopY) minTopY = topY;
    sumTopY += topY;

    if (topY < DANGER_LINE_Y) {
      dangerCount += 1;
      dangerExcessSum += DANGER_LINE_Y - topY;
    }
    if (topY < DANGER_LINE_Y + WARNING_MARGIN) {
      warningCount += 1;
    }

    scratchTierCounts[t] += 1;

    if (t >= 7) {
      bigCount += 1;
      if (cx < minBigX) minBigX = cx;
      if (cx > maxBigX) maxBigX = cx;
    }

    // Insertion into top-4 buffer (size <= 4).
    let insertAt = top4Len < 4 ? top4Len : -1;
    for (let k = 0; k < top4Len; k += 1) {
      const better =
        t > top4Tier[k] ||
        (t === top4Tier[k] &&
          (f.y > top4Y[k] || (f.y === top4Y[k] && cx < top4X[k])));
      if (better) {
        insertAt = k;
        break;
      }
    }
    if (insertAt >= 0) {
      const end = Math.min(3, top4Len);
      for (let k = end; k > insertAt; k -= 1) {
        top4Idx[k] = top4Idx[k - 1];
        top4Tier[k] = top4Tier[k - 1];
        top4Y[k] = top4Y[k - 1];
        top4X[k] = top4X[k - 1];
      }
      top4Idx[insertAt] = i;
      top4Tier[insertAt] = t;
      top4Y[insertAt] = f.y;
      top4X[insertAt] = cx;
      if (top4Len < 4) top4Len += 1;
    }

    // Gravity order weight.
    const depthFrac = clamp((f.y - DANGER_LINE_Y) / USABLE_HEIGHT, 0, 1.2);
    const gw = Math.pow(t + 1, 1.5);
    gravityNum += gw * depthFrac;
    gravityDen += gw;

    // Update 8 column bins using circular cap approximation.
    const startBin = Math.max(
      0,
      Math.floor((cx - r - INNER_LEFT) / BIN_WIDTH),
    );
    const endBin = Math.min(
      NUM_BINS - 1,
      Math.floor((cx + r - INNER_LEFT) / BIN_WIDTH),
    );
    for (let b = startBin; b <= endBin; b += 1) {
      const binCenter = INNER_LEFT + (b + 0.5) * BIN_WIDTH;
      const dx = Math.abs(cx - binCenter);
      const binTop =
        dx < r ? f.y - Math.sqrt(Math.max(0, r * r - dx * dx)) : topY;
      if (binTop < scratchBinTop[b]) {
        scratchBinTop[b] = binTop;
      }
      if (t > scratchBinMaxTier[b]) {
        scratchBinMaxTier[b] = t;
      }
    }
  }

  // Column surface heights [8..15] & roughness.
  let roughnessSum = 0;
  for (let b = 0; b < NUM_BINS; b += 1) {
    const h = clamp((FLOOR_Y - scratchBinTop[b]) / USABLE_HEIGHT, 0, 1.5);
    scratchBinHeight[b] = h;
    feat[8 + b] = h;
    if (b > 0) {
      roughnessSum += Math.abs(h - scratchBinHeight[b - 1]);
    }
  }
  const surfaceRoughness = roughnessSum / (NUM_BINS - 1);

  // Global/survival features [0..7].
  feat[0] = clamp(count / 35, 0, 2);
  feat[1] = clamp(totalArea / INNER_AREA, 0, 2);
  feat[2] = clamp((FLOOR_Y - minTopY) / USABLE_HEIGHT, 0, 1.5);
  feat[3] = clamp((FLOOR_Y - sumTopY / count) / USABLE_HEIGHT, 0, 1.5);
  feat[4] = clamp(dangerCount / 5, 0, 2);
  feat[5] = clamp(dangerExcessSum / 120, 0, 2);
  feat[6] = clamp(warningCount / 8, 0, 2);
  feat[7] = clamp(surfaceRoughness, 0, 1.5);

  // Tier counts [16..26].
  for (let t = 0; t < NUM_TIERS; t += 1) {
    feat[16 + t] = Math.min(scratchTierCounts[t], 4) / 4;
  }

  // Pairwise strategic features + closest tier >= 6 same-tier pair.
  let buriedSum = 0;
  let severeBuried = 0;
  let sameTouchSum = 0;
  let ladderSum = 0;

  let highPairDist = Infinity;
  let highPairA = -1;
  let highPairB = -1;

  for (let i = 0; i < count; i += 1) {
    const a = fruits[i];
    const ax = scratchX[i];
    const ay = a.y;
    const at = a.tier;
    const rA = FRUIT_TIERS[at].radius;

    for (let j = i + 1; j < count; j += 1) {
      const b = fruits[j];
      const bx = scratchX[j];
      const by = b.y;
      const bt = b.tier;
      const rB = FRUIT_TIERS[bt].radius;
      const dx = ax - bx;
      const dy = ay - by;
      const absDx = Math.abs(dx);
      const sumR = rA + rB;

      // Buried small fruits check.
      if (at !== bt && absDx < sumR) {
        const aIsUpper = ay < by;
        const upperTier = aIsUpper ? at : bt;
        const lowerTier = aIsUpper ? bt : at;
        if (upperTier > lowerTier) {
          const lowerR = aIsUpper ? rB : rA;
          const overlap = sumR - absDx;
          const overlapRatio = overlap / Math.min(sumR, lowerR * 2);
          const diff = upperTier - lowerTier;
          buriedSum += (diff / 10) * overlapRatio * 2.2;
          if (diff >= 2 && overlapRatio > 0.35) {
            severeBuried += 1;
          }
        }
      }

      // Adjacency & chain-ladder scores.
      const maxCheck = sumR + 48;
      if (absDx < maxCheck && Math.abs(dy) < maxCheck) {
        const gap = Math.hypot(dx, dy) - sumR;
        if (at === bt && gap < 48) {
          const prox = 1 - Math.max(0, gap) / 48;
          sameTouchSum += prox * (1 + at * 0.25);
        } else if (Math.abs(at - bt) === 1 && gap < 36) {
          const prox = 1 - Math.max(0, gap) / 36;
          ladderSum += prox * (1 + Math.min(at, bt) * 0.2);
        }
      }

      // Closest high-tier (tier >= 6) same-tier pair.
      if (at === bt && at >= 6) {
        const dist = Math.hypot(dx, dy);
        if (dist < highPairDist) {
          highPairDist = dist;
          highPairA = i;
          highPairB = j;
        }
      }
    }
  }

  // Top-two proximity.
  let topTwoProximity = 0;
  if (highestIdx >= 0 && secondHighestIdx >= 0) {
    const dist = Math.hypot(
      scratchX[highestIdx] - scratchX[secondHighestIdx],
      fruits[highestIdx].y - fruits[secondHighestIdx].y,
    );
    topTwoProximity = clamp(1 - dist / WORLD_WIDTH, 0, 1);
  }

  // Canonical left-to-right monotonicity of max tier across occupied columns.
  let monoSum = 0;
  let monoPairs = 0;
  let prevTier = -1;
  for (let b = 0; b < NUM_BINS; b += 1) {
    const bt = scratchBinMaxTier[b];
    if (bt < 0) continue;
    if (prevTier >= 0) {
      monoSum += clamp((prevTier - bt) / 5, -1, 1);
      monoPairs += 1;
    }
    prevTier = bt;
  }
  const monotonicityX = monoPairs > 0 ? clamp(monoSum / monoPairs, -1, 1) : 0;

  // Gravity order mapped to [-1, 1].
  const gravityOrder =
    gravityDen > 0 ? clamp((gravityNum / gravityDen) * 2 - 1, -1, 1) : 0;

  // Heavy corner tightness: closeness of highest-tier fruit to canonical bottom-left.
  let heavyCornerTightness = 0;
  if (highestIdx >= 0) {
    const hr = FRUIT_TIERS[Math.max(0, Math.min(NUM_TIERS - 1, highestTier))].radius;
    const cornerX = INNER_LEFT + hr;
    const cornerY = FLOOR_Y - hr;
    const dist = Math.hypot(
      scratchX[highestIdx] - cornerX,
      fruits[highestIdx].y - cornerY,
    );
    heavyCornerTightness = clamp(1 - dist / MAX_CORNER_DIST, 0, 1);
  }

  // Accessibility of nextTier match & ladder fruits.
  const nextRadius = FRUIT_TIERS[clampedNext].radius;
  let nextTierMatchAccess = 0;
  let nextTierLadderAccess = 0;
  for (let i = 0; i < count; i += 1) {
    const diff = Math.abs(fruits[i].tier - clampedNext);
    if (diff === 0) {
      const acc = computeAccessibility(i, fruits, scratchX, nextRadius);
      if (acc > nextTierMatchAccess) nextTierMatchAccess = acc;
    } else if (diff === 1) {
      const acc = computeAccessibility(i, fruits, scratchX, nextRadius);
      if (acc > nextTierLadderAccess) nextTierLadderAccess = acc;
    }
  }

  // Strategic Suika features [27..38].
  feat[27] = clamp(Math.max(0, highestTier) / 10, 0, 1);
  feat[28] = clamp(Math.max(0, secondHighestTier) / 10, 0, 1);
  feat[29] = clamp(buriedSum / 6, 0, 2);
  feat[30] = clamp(severeBuried / 6, 0, 2);
  feat[31] = clamp(sameTouchSum / 4, 0, 2);
  feat[32] = clamp(ladderSum / 6, 0, 2);
  feat[33] = topTwoProximity;
  feat[34] = monotonicityX;
  feat[35] = gravityOrder;
  feat[36] = heavyCornerTightness;
  feat[37] = nextTierMatchAccess;
  feat[38] = nextTierLadderAccess;

  // [44] highSameTierProx & [45] highSameTierBlocked.
  let highSameTierProx = 0;
  let highSameTierBlocked = 0;
  if (highPairA >= 0 && highPairB >= 0) {
    highSameTierProx = clamp(1 - highPairDist / WORLD_WIDTH, 0, 1);
    const ax = scratchX[highPairA];
    const bx = scratchX[highPairB];
    const ay = fruits[highPairA].y;
    const by = fruits[highPairB].y;
    const pairMinX = Math.min(ax, bx);
    const pairMaxX = Math.max(ax, bx);
    const spanX = pairMaxX - pairMinX;
    if (spanX > 1) {
      const pairR = FRUIT_TIERS[fruits[highPairA].tier].radius;
      const bandTop = Math.min(ay, by) - pairR * 0.75;
      const bandBot = Math.max(ay, by) + pairR * 0.75;
      let blockedSpan = 0;
      for (let i = 0; i < count; i += 1) {
        if (i === highPairA || i === highPairB) continue;
        const ox = scratchX[i];
        const oy = fruits[i].y;
        const oR = FRUIT_TIERS[fruits[i].tier].radius;
        if (
          ox + oR > pairMinX &&
          ox - oR < pairMaxX &&
          oy + oR > bandTop &&
          oy - oR < bandBot
        ) {
          const left = Math.max(pairMinX, ox - oR);
          const right = Math.min(pairMaxX, ox + oR);
          if (right > left) blockedSpan += right - left;
        }
      }
      highSameTierBlocked = clamp(blockedSpan / spanX, 0, 1);
    }
  }

  // [46] chainLadderCompactness & [47] chainLadderMonotonicity over top-4 fruits.
  let chainLadderCompactness = 0;
  let chainLadderMonotonicity = 0;
  if (top4Len >= 2) {
    let compNum = 0;
    let compDen = 0;
    let monoLadderSum = 0;
    for (let k = 0; k < top4Len - 1; k += 1) {
      const dist = Math.hypot(top4X[k] - top4X[k + 1], top4Y[k] - top4Y[k + 1]);
      const prox = clamp(1 - dist / WORLD_WIDTH, 0, 1);
      const w = top4Tier[k] + top4Tier[k + 1] + 2;
      compNum += w * prox;
      compDen += w;
      monoLadderSum += clamp((top4X[k + 1] - top4X[k]) / 80, -1, 1);
    }
    chainLadderCompactness = compDen > 0 ? clamp(compNum / compDen, 0, 1) : 0;
    chainLadderMonotonicity = clamp(monoLadderSum / (top4Len - 1), -1, 1);
  }

  // [48] bigFruitSplit across tier >= 7 fruits.
  const bigFruitSplit =
    bigCount >= 2 ? clamp((maxBigX - minBigX) / INNER_WIDTH, 0, 1) : 0;

  // [49] highestFruitAnchor: corner tightness of highest-tier fruit (tier >= 5), penalized by smaller fruits beneath.
  let highestFruitAnchor = 0;
  if (highestIdx >= 0 && highestTier >= 5) {
    const hx = scratchX[highestIdx];
    const hy = fruits[highestIdx].y;
    const hr = FRUIT_TIERS[highestTier].radius;
    let underPenalty = 0;
    for (let i = 0; i < count; i += 1) {
      if (i === highestIdx) continue;
      const o = fruits[i];
      if (o.tier >= highestTier || o.y <= hy) continue;
      const oR = FRUIT_TIERS[o.tier].radius;
      const dx = Math.abs(scratchX[i] - hx);
      const sumR = hr + oR;
      if (dx < sumR) {
        const overlapRatio = (sumR - dx) / Math.min(sumR, oR * 2);
        underPenalty += overlapRatio * 0.3;
      }
    }
    highestFruitAnchor = clamp(heavyCornerTightness - underPenalty, 0, 1);
  }

  // [50] tier9Readiness.
  const c9 = scratchTierCounts[9];
  const c8 = scratchTierCounts[8];
  const c7 = scratchTierCounts[7];
  let tier9Readiness = 0;
  if (c9 >= 2 || (c9 >= 1 && c8 >= 1 && c7 >= 1)) {
    tier9Readiness = 1.0;
  } else if (c9 >= 1 && c8 >= 1) {
    tier9Readiness = 0.66;
  } else if (c9 >= 1) {
    tier9Readiness = 0.33;
  }

  // [51] totalMassRatio.
  const totalMassRatio = clamp(totalMass / 1024, 0, 2);

  feat[44] = highSameTierProx;
  feat[45] = highSameTierBlocked;
  feat[46] = chainLadderCompactness;
  feat[47] = chainLadderMonotonicity;
  feat[48] = bigFruitSplit;
  feat[49] = highestFruitAnchor;
  feat[50] = tier9Readiness;
  feat[51] = totalMassRatio;

  return feat;
}
