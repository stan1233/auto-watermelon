import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require(workerData.coreBundlePath);

const {
  WORLD_WIDTH,
  FRUIT_TIERS,
  WatermelonEngine,
  RL_FEATURE_DIM,
  RL_SURVIVAL_BONUS,
  computeRlMergeReward,
  extractRlFeatures,
  RlValueNetwork,
  HeadlessSimulator,
  generateCandidates,
  evaluateBoard,
  evaluateMergeReward,
  toSimSnapshots,
} = core;

const FIXED_DT = 1000 / 60;
const SETTLE_TICKS = 28;
const MAX_TICKS_PER_DROP = 60;
const DEFAULT_MAX_DROPS = 550;
const BC_SUBOPTIMAL_GAP = 15;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function selectSoftmaxAction(qValues, temp, epsilon, rng) {
  const n = qValues.length;
  if (n <= 1) return 0;
  if (epsilon > 0 && rng() < epsilon) {
    return Math.floor(rng() * n);
  }

  let mean = 0;
  let maxQ = -Infinity;
  for (let i = 0; i < n; i++) {
    const q = qValues[i];
    mean += q;
    if (q > maxQ) maxQ = q;
  }
  mean /= n;

  let variance = 0;
  for (let i = 0; i < n; i++) {
    const d = qValues[i] - mean;
    variance += d * d;
  }
  const std = Math.sqrt(variance / n);
  const scale = Math.max(0.15, std) * Math.max(0.05, temp);

  let sumExp = 0;
  const weights = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const z = Math.max(-40, Math.min(0, (qValues[i] - maxQ) / scale));
    const w = Math.exp(z);
    weights[i] = w;
    sumExp += w;
  }

  if (!Number.isFinite(sumExp) || sumExp <= 0) {
    let bestIdx = 0;
    for (let i = 1; i < n; i++) {
      if (qValues[i] > qValues[bestIdx]) bestIdx = i;
    }
    return bestIdx;
  }

  let r = rng() * sumExp;
  for (let i = 0; i < n; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return n - 1;
}

function argmax(values) {
  let bestIdx = 0;
  let bestVal = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] > bestVal) {
      bestVal = values[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

function computeBoardMass(fruits) {
  let mass = 0;
  for (let i = 0; i < fruits.length; i++) {
    const tier = fruits[i].tier;
    mass += 1 << Math.min(10, Math.max(0, tier));
  }
  return mass;
}

const simulator = new HeadlessSimulator();
let cachedModelKey = '';
let cachedNet = null;
const featScratch = new Float32Array(RL_FEATURE_DIM);

function getNetwork(modelJson) {
  if (!modelJson) return null;
  const key = modelJson._cacheKey || '';
  if (key && key === cachedModelKey && cachedNet) {
    return cachedNet;
  }
  cachedNet = RlValueNetwork.fromJSON(modelJson);
  cachedModelKey = key;
  return cachedNet;
}

function runEpisode(msg) {
  const {
    seed,
    mode = 'rl',
    modelJson = null,
    gamma = 0.99,
    temp = 0.5,
    epsilon = 0.0,
    recordTrajectory = false,
    recordBcPairs = false,
    maxCandidates = recordBcPairs ? 16 : recordTrajectory ? 14 : 20,
    maxSimSteps = recordBcPairs ? 48 : recordTrajectory ? 46 : 52,
    maxDrops = DEFAULT_MAX_DROPS,
  } = msg;

  const needTraj = recordTrajectory || recordBcPairs;
  const rng = mulberry32(seed);
  const net = mode === 'rl' ? getNetwork(modelJson) : null;
  const stepMergedTiers = [];
  const engine = new WatermelonEngine(0, {
    rng,
    onMerge: (ev) => {
      stepMergedTiers.push(ev.newTier);
    },
  });

  const featChunks = [];
  const rewards = [];
  const terminals = [];
  const endgames = [];

  const bcGoodChunks = [];
  const bcBadChunks = [];
  const bcRewardDiffs = [];
  const bcEndgames = [];

  let drops = 0;

  try {
    let snap = engine.getSnapshot();
    while (snap.status === 'playing' && drops < maxDrops) {
      const simFruits = toSimSnapshots(snap.fruits);
      const candidates = generateCandidates(simFruits, snap.currentTier, maxCandidates);
      if (candidates.length === 0) break;

      const stage1Count = candidates.length;
      const qValues = new Float64Array(stage1Count);
      const candFeats = needTraj ? new Array(stage1Count) : null;
      const candRewards = recordBcPairs ? new Float64Array(stage1Count) : null;

      for (let i = 0; i < stage1Count; i++) {
        const dropX = candidates[i];
        if (mode === 'rl' && net) {
          const featBuf = needTraj ? new Float32Array(RL_FEATURE_DIM) : featScratch;
          let rlVal = 0;
          simulator.simulateDrop(
            simFruits,
            snap.currentTier,
            dropX,
            maxSimSteps,
            (resultFruits, mergeScore, _mergeCount, _maxMergedTier, mergedTiers) => {
              extractRlFeatures(resultFruits, snap.nextTier, featBuf);
              const v = net.predict(featBuf);
              rlVal = computeRlMergeReward(mergeScore, mergedTiers) + gamma * v;
              return { boardEval: v, totalScore: rlVal };
            }
          );
          qValues[i] = rlVal;
          if (candFeats) candFeats[i] = featBuf;
        } else if (recordBcPairs) {
          const featBuf = new Float32Array(RL_FEATURE_DIM);
          let heurTotal = 0;
          let rlR = 0;
          simulator.simulateDrop(
            simFruits,
            snap.currentTier,
            dropX,
            maxSimSteps,
            (resultFruits, mergeScore, mergeCount, maxMergedTier, mergedTiers) => {
              const boardEval = evaluateBoard(resultFruits);
              heurTotal =
                boardEval + evaluateMergeReward(mergeScore, mergeCount, maxMergedTier);
              extractRlFeatures(resultFruits, snap.nextTier, featBuf);
              rlR = computeRlMergeReward(mergeScore, mergedTiers);
              return { boardEval, totalScore: heurTotal };
            }
          );
          qValues[i] = heurTotal;
          candFeats[i] = featBuf;
          candRewards[i] = rlR;
        } else {
          const res = simulator.simulateDrop(
            simFruits,
            snap.currentTier,
            dropX,
            maxSimSteps
          );
          qValues[i] = res.totalScore;
        }
      }

      const chosenIdx =
        recordTrajectory && mode === 'rl'
          ? selectSoftmaxAction(qValues, temp, epsilon, rng)
          : argmax(qValues);

      const chosenX = candidates[chosenIdx];
      const chosenFeat = candFeats ? candFeats[chosenIdx] : null;
      const preBoardMass = computeBoardMass(snap.fruits);
      const preIsEndgame = snap.highestTier >= 7 || preBoardMass >= 384 ? 1 : 0;

      if (recordBcPairs && chosenFeat && stage1Count > 1) {
        const bestScore = qValues[chosenIdx];
        const sortedIndices = Array.from({ length: stage1Count }, (_, idx) => idx);
        sortedIndices.sort((a, b) => qValues[b] - qValues[a]);

        const chosenRlReward = candRewards[chosenIdx];
        const badPicks = [];

        // 1. Worst candidate if clearly suboptimal
        const worstIdx = sortedIndices[sortedIndices.length - 1];
        if (worstIdx !== chosenIdx && qValues[worstIdx] < bestScore - BC_SUBOPTIMAL_GAP) {
          badPicks.push(worstIdx);
        }

        // 2. Mid-ranked candidate if clearly suboptimal and distinct
        const midPos = Math.floor(sortedIndices.length / 2);
        const midIdx = sortedIndices[midPos];
        if (
          midIdx !== chosenIdx &&
          midIdx !== worstIdx &&
          qValues[midIdx] < bestScore - BC_SUBOPTIMAL_GAP
        ) {
          badPicks.push(midIdx);
        } else if (badPicks.length < 2) {
          // Try finding any other suboptimal candidate near the middle
          for (let k = sortedIndices.length - 2; k >= 1; k--) {
            const altIdx = sortedIndices[k];
            if (
              altIdx !== chosenIdx &&
              altIdx !== worstIdx &&
              qValues[altIdx] < bestScore - BC_SUBOPTIMAL_GAP
            ) {
              badPicks.push(altIdx);
              break;
            }
          }
        }

        for (let p = 0; p < badPicks.length; p++) {
          const bIdx = badPicks[p];
          bcGoodChunks.push(chosenFeat);
          bcBadChunks.push(candFeats[bIdx]);
          bcRewardDiffs.push(chosenRlReward - candRewards[bIdx]);
          bcEndgames.push(preIsEndgame);
        }
      }

      const scoreBefore = snap.score;
      stepMergedTiers.length = 0;
      engine.setDropperX(chosenX);
      const dropped = engine.drop();
      if (!dropped) {
        engine.step(FIXED_DT);
        snap = engine.getSnapshot();
        continue;
      }
      drops++;

      let ticks = 0;
      while (ticks < MAX_TICKS_PER_DROP) {
        engine.step(FIXED_DT);
        ticks++;
        snap = engine.getSnapshot();
        if (snap.status === 'gameover') break;
        if (snap.canDrop && ticks >= SETTLE_TICKS) break;
      }

      const isTerminal = snap.status === 'gameover' ? 1 : 0;
      const immediateReward =
        computeRlMergeReward(snap.score - scoreBefore, stepMergedTiers) +
        RL_SURVIVAL_BONUS;
      const boardMass = computeBoardMass(snap.fruits);
      const isEndgame = snap.highestTier >= 7 || boardMass >= 384 ? 1 : 0;

      if (needTraj && chosenFeat) {
        featChunks.push(chosenFeat);
        rewards.push(immediateReward);
        terminals.push(isTerminal);
        endgames.push(isEndgame);
      }
    }

    const finalSnap = engine.getSnapshot();
    const steps = rewards.length;
    let featuresFlat = null;
    let rewardsArr = null;
    let terminalsArr = null;
    let endgameArr = null;

    if (needTraj && steps > 0) {
      featuresFlat = new Float32Array(steps * RL_FEATURE_DIM);
      rewardsArr = new Float32Array(steps);
      terminalsArr = new Uint8Array(steps);
      endgameArr = new Uint8Array(steps);
      for (let i = 0; i < steps; i++) {
        featuresFlat.set(featChunks[i], i * RL_FEATURE_DIM);
        rewardsArr[i] = rewards[i];
        terminalsArr[i] = terminals[i];
        endgameArr[i] = endgames[i];
      }
    }

    const bcPairCount = bcRewardDiffs.length;
    let bcGoodFlat = null;
    let bcBadFlat = null;
    let bcRewardDiffsArr = null;
    let bcEndgameArr = null;

    if (recordBcPairs && bcPairCount > 0) {
      bcGoodFlat = new Float32Array(bcPairCount * RL_FEATURE_DIM);
      bcBadFlat = new Float32Array(bcPairCount * RL_FEATURE_DIM);
      bcRewardDiffsArr = new Float32Array(bcPairCount);
      bcEndgameArr = new Uint8Array(bcPairCount);
      for (let i = 0; i < bcPairCount; i++) {
        bcGoodFlat.set(bcGoodChunks[i], i * RL_FEATURE_DIM);
        bcBadFlat.set(bcBadChunks[i], i * RL_FEATURE_DIM);
        bcRewardDiffsArr[i] = bcRewardDiffs[i];
        bcEndgameArr[i] = bcEndgames[i];
      }
    }

    return {
      seed,
      score: finalSnap.score,
      merges: finalSnap.mergeCount,
      highestTier: finalSnap.highestTier,
      highestName: FRUIT_TIERS[Math.min(finalSnap.highestTier, FRUIT_TIERS.length - 1)]?.name ?? '',
      watermelonCount: finalSnap.watermelonCount,
      drops,
      gameover: finalSnap.status === 'gameover',
      steps,
      featuresFlat,
      rewardsArr,
      terminalsArr,
      endgameArr,
      bcPairCount,
      bcGoodFlat,
      bcBadFlat,
      bcRewardDiffsArr,
      bcEndgameArr,
      worldWidth: WORLD_WIDTH,
    };
  } finally {
    engine.destroy();
  }
}

parentPort.on('message', (msg) => {
  try {
    if (msg.type === 'runEpisode') {
      const result = runEpisode(msg);
      const transfer = [];
      if (result.featuresFlat) transfer.push(result.featuresFlat.buffer);
      if (result.rewardsArr) transfer.push(result.rewardsArr.buffer);
      if (result.terminalsArr) transfer.push(result.terminalsArr.buffer);
      if (result.endgameArr) transfer.push(result.endgameArr.buffer);
      if (result.bcGoodFlat) transfer.push(result.bcGoodFlat.buffer);
      if (result.bcBadFlat) transfer.push(result.bcBadFlat.buffer);
      if (result.bcRewardDiffsArr) transfer.push(result.bcRewardDiffsArr.buffer);
      if (result.bcEndgameArr) transfer.push(result.bcEndgameArr.buffer);
      parentPort.postMessage({ id: msg.id, ok: true, result }, transfer);
    } else if (msg.type === 'ping') {
      parentPort.postMessage({ id: msg.id, ok: true, result: 'pong' });
    } else {
      parentPort.postMessage({ id: msg.id, ok: false, error: `Unknown message type: ${msg.type}` });
    }
  } catch (err) {
    parentPort.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.stack || err.message : String(err),
    });
  }
});
