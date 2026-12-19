import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import esbuild from 'esbuild';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cacheDir = path.join(rootDir, '.rl-cache');
const coreBundlePath = path.join(cacheDir, 'rl-core.cjs');
const workerPath = path.join(__dirname, 'rl-worker.mjs');
const dashboardPath = path.join(__dirname, 'rl-dashboard.html');
const rlDir = path.join(rootDir, 'rl');
const checkpointsDir = path.join(rlDir, 'checkpoints');
const logPath = path.join(rlDir, 'training-log.json');
const reportPath = path.join(rlDir, 'report.html');
const bestJsonPath = path.join(checkpointsDir, 'best.json');
const weightsTsPath = path.join(rootDir, 'src', 'game', 'rlWeights.ts');

const TD_TARGET_MIN = -6;
const TD_TARGET_MAX = 80;
const GENERAL_BUFFER_SIZE = 80000;
const ENDGAME_BUFFER_SIZE = 30000;
const ANCHOR_BUFFER_SIZE = 60000;
const MAX_BC_PAIRS = 30000;
const BATCH_SIZE = 256;
const RL_EPOCHS_PER_ITER = 4;
const BC_MAX_CANDIDATES = 16;
const BC_MAX_SIM_STEPS = 48;
const TRAIN_MAX_CANDIDATES = 14;
const TRAIN_MAX_SIM_STEPS = 46;
const VAL_MAX_CANDIDATES = 20;
const VAL_MAX_SIM_STEPS = 52;
const WM_PROMOTION_BONUS = 2500;

function parseArgs(argv) {
  const defaultWorkers = Math.min(9, Math.max(2, os.cpus().length - 1));
  const opts = {
    bcEpisodes: 54,
    bcEpochs: 18,
    bcLr: 0.0018,
    rlLr: 0.0006,
    endgameRatio: 0.15,
    anchorRatio: 0.10,
    skipBc: false,
    iterations: 20,
    episodesPerIter: 9,
    workers: defaultWorkers,
    evalEvery: 4,
    evalSeeds: 12,
    gamma: 0.99,
    lambda: 0.85,
    port: 4173,
    noServer: false,
    noBuild: false,
    resume: false,
    seed: 20261219,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    switch (arg) {
      case '--bc-episodes':
        opts.bcEpisodes = Math.max(0, parseInt(next(), 10));
        break;
      case '--bc-epochs':
        opts.bcEpochs = Math.max(1, parseInt(next(), 10));
        break;
      case '--bc-lr':
        opts.bcLr = parseFloat(next());
        break;
      case '--rl-lr':
      case '--lr':
        opts.rlLr = parseFloat(next());
        break;
      case '--endgame-ratio':
        opts.endgameRatio = Math.max(0, Math.min(0.6, parseFloat(next())));
        break;
      case '--anchor-ratio':
        opts.anchorRatio = Math.max(0, Math.min(0.6, parseFloat(next())));
        break;
      case '--skip-bc':
        opts.skipBc = true;
        break;
      case '--iterations':
        opts.iterations = Math.max(0, parseInt(next(), 10));
        break;
      case '--episodes-per-iter':
        opts.episodesPerIter = Math.max(1, parseInt(next(), 10));
        break;
      case '--workers':
        opts.workers = Math.max(1, parseInt(next(), 10));
        break;
      case '--eval-every':
        opts.evalEvery = Math.max(1, parseInt(next(), 10));
        break;
      case '--eval-seeds':
        opts.evalSeeds = Math.max(1, parseInt(next(), 10));
        break;
      case '--gamma':
        opts.gamma = parseFloat(next());
        break;
      case '--lambda':
        opts.lambda = parseFloat(next());
        break;
      case '--port':
        opts.port = parseInt(next(), 10);
        break;
      case '--seed':
        opts.seed = parseInt(next(), 10);
        break;
      case '--no-server':
        opts.noServer = true;
        break;
      case '--no-build':
        opts.noBuild = true;
        break;
      case '--resume':
        opts.resume = true;
        break;
      default:
        throw new Error(`Unknown CLI flag: ${arg}`);
    }
  }
  return opts;
}

async function atomicWrite(targetPath, content) {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, targetPath);
}

async function bundleCore() {
  await fs.mkdir(cacheDir, { recursive: true });
  const virtualSource = `
    export {
      WORLD_WIDTH,
      WORLD_HEIGHT,
      WALL_THICKNESS,
      DROPPER_Y,
      DANGER_LINE_Y,
      DROP_COOLDOWN_MS,
      FRUIT_TIERS,
    } from './src/game/constants.ts';
    export { WatermelonEngine } from './src/game/physics.ts';
    export {
      RL_FEATURE_DIM,
      RL_GAMMA,
      RL_REWARD_SCALE,
      RL_TERMINAL_PENALTY,
      RL_SURVIVAL_BONUS,
      RL_MILESTONE_BONUS,
      computeRlMergeReward,
      extractRlFeatures,
    } from './src/game/rlFeatures.ts';
    export { RlValueNetwork } from './src/game/rlModel.ts';
    export {
      HeadlessSimulator,
      generateCandidates,
      evaluateBoard,
      evaluateMergeReward,
      clampDropX,
      toSimSnapshots,
    } from './src/game/ai.ts';
    export { TRAINED_RL_MODEL } from './src/game/rlWeights.ts';
  `;

  await esbuild.build({
    stdin: {
      contents: virtualSource,
      resolveDir: rootDir,
      loader: 'ts',
      sourcefile: 'rl-core-entry.ts',
    },
    bundle: true,
    minify: false,
    platform: 'node',
    format: 'cjs',
    tsconfig: path.join(rootDir, 'tsconfig.json'),
    outfile: coreBundlePath,
    logLevel: 'silent',
  });

  try {
    delete require.cache[require.resolve(coreBundlePath)];
  } catch {
    // ignore
  }
  return require(coreBundlePath);
}

class WorkerPool {
  constructor(size, workerScript, workerData) {
    this.size = size;
    this.workerScript = workerScript;
    this.workerData = workerData;
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;

    for (let i = 0; i < size; i++) {
      this._spawn(i);
    }
  }

  _spawn(slot) {
    const w = new Worker(this.workerScript, { workerData: this.workerData });
    const entry = { slot, worker: w, busy: false };

    w.on('message', (msg) => {
      const task = this.pending.get(msg.id);
      if (task) {
        this.pending.delete(msg.id);
        if (msg.ok) task.resolve(msg.result);
        else task.reject(new Error(msg.error));
      }
      entry.busy = false;
      this.idle.push(entry);
      this._drain();
    });

    w.on('error', (err) => {
      for (const [id, task] of this.pending.entries()) {
        if (task.slot === slot) {
          this.pending.delete(id);
          task.reject(err);
        }
      }
      if (!this.closed) {
        this._spawn(slot);
      }
    });

    this.workers[slot] = entry;
    this.idle.push(entry);
  }

  run(payload) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('Worker pool closed'));
        return;
      }
      this.queue.push({ payload, resolve, reject });
      this._drain();
    });
  }

  _drain() {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const entry = this.idle.pop();
      const job = this.queue.shift();
      const id = this.nextId++;
      entry.busy = true;
      this.pending.set(id, { slot: entry.slot, resolve: job.resolve, reject: job.reject });
      entry.worker.postMessage({ ...job.payload, id });
    }
  }

  async close() {
    this.closed = true;
    await Promise.all(this.workers.map((e) => e.worker.terminate()));
  }
}

class ReplayBuffer {
  constructor(maxSize, featureDim) {
    this.maxSize = maxSize;
    this.featureDim = featureDim;
    this.features = new Float32Array(maxSize * featureDim);
    this.targets = new Float32Array(maxSize);
    this.cursor = 0;
    this.size = 0;
  }

  push(featureVec, target) {
    const offset = this.cursor * this.featureDim;
    this.features.set(featureVec, offset);
    this.targets[this.cursor] = target;
    this.cursor = (this.cursor + 1) % this.maxSize;
    if (this.size < this.maxSize) this.size++;
  }

  sampleInto(outFeats, outTargets, startIdx, count, rng) {
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(rng() * this.size);
      const start = idx * this.featureDim;
      outFeats[startIdx + i].set(this.features.subarray(start, start + this.featureDim));
      outTargets[startIdx + i] = this.targets[idx];
    }
  }
}

class PairBuffer {
  constructor(maxSize, featureDim) {
    this.maxSize = maxSize;
    this.featureDim = featureDim;
    this.good = new Float32Array(maxSize * featureDim);
    this.bad = new Float32Array(maxSize * featureDim);
    this.rewardDiff = new Float32Array(maxSize);
    this.cursor = 0;
    this.size = 0;
  }

  push(goodVec, badVec, rDiff) {
    const offset = this.cursor * this.featureDim;
    this.good.set(goodVec, offset);
    this.bad.set(badVec, offset);
    this.rewardDiff[this.cursor] = rDiff;
    this.cursor = (this.cursor + 1) % this.maxSize;
    if (this.size < this.maxSize) this.size++;
  }

  sampleInto(outGood, outBad, outDiffs, count, rng) {
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(rng() * this.size);
      const start = idx * this.featureDim;
      outGood[i].set(this.good.subarray(start, start + this.featureDim));
      outBad[i].set(this.bad.subarray(start, start + this.featureDim));
      outDiffs[i] = this.rewardDiff[idx];
    }
  }
}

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

function summarizeResults(results) {
  const n = results.length;
  if (n === 0) {
    return {
      avgScore: 0,
      maxScore: 0,
      minScore: 0,
      avgMerges: 0,
      avgDrops: 0,
      avgHighestTier: 0,
      maxHighestTier: 0,
      watermelonHits: 0,
      watermelonRate: 0,
      totalDrops: 0,
    };
  }

  let sumScore = 0;
  let maxScore = -Infinity;
  let minScore = Infinity;
  let sumMerges = 0;
  let sumDrops = 0;
  let sumTier = 0;
  let maxTier = 0;
  let wmHits = 0;

  for (const r of results) {
    sumScore += r.score;
    if (r.score > maxScore) maxScore = r.score;
    if (r.score < minScore) minScore = r.score;
    sumMerges += r.merges;
    sumDrops += r.drops;
    sumTier += r.highestTier;
    if (r.highestTier > maxTier) maxTier = r.highestTier;
    if (r.watermelonCount > 0 || r.highestTier >= 10) wmHits++;
  }

  return {
    avgScore: sumScore / n,
    maxScore,
    minScore,
    avgMerges: sumMerges / n,
    avgDrops: sumDrops / n,
    avgHighestTier: sumTier / n,
    maxHighestTier: maxTier,
    watermelonHits: wmHits,
    watermelonRate: wmHits / n,
    totalDrops: sumDrops,
  };
}

function formatRlWeightsTs(serialized) {
  return `import type { SerializedRlModel } from './rlModel';

export const TRAINED_RL_MODEL: SerializedRlModel | null = ${JSON.stringify(serialized, null, 2)};
`;
}

async function writeStaticReport(logData) {
  const template = await fs.readFile(dashboardPath, 'utf8');
  const safeJson = JSON.stringify(logData).replace(/<\/script/gi, '<\\/script');
  const injection = `<script>window.__STATIC_RL_LOG__ = ${safeJson};</script>\n`;
  const html = template.includes('</head>')
    ? template.replace('</head>', `${injection}</head>`)
    : injection + template;
  await atomicWrite(reportPath, html);
}

function startDashboardServer(preferredPort, getLogJson) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/api/metrics') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(getLogJson());
        return;
      }
      if (urlPath === '/' || urlPath === '/index.html') {
        try {
          const html = await fs.readFile(dashboardPath, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(html);
        } catch (err) {
          res.writeHead(500);
          res.end(String(err));
        }
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    const tryListen = (port, attemptsLeft) => {
      const onError = (err) => {
        if (err && err.code === 'EADDRINUSE' && attemptsLeft > 0) {
          tryListen(port + 1, attemptsLeft - 1);
        } else {
          resolve({ server: null, port: null });
        }
      };
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve({ server, port });
      });
    };

    tryListen(preferredPort, 20);
  });
}

function computeMonteCarloReturns(
  featuresFlat,
  rewardsArr,
  terminalsArr,
  steps,
  featureDim,
  targetNet,
  gamma,
  terminalPenalty
) {
  const returns = new Float32Array(steps);
  if (steps === 0) return returns;

  const vec = new Float32Array(featureDim);
  const last = steps - 1;

  if (terminalsArr[last] === 1) {
    returns[last] = terminalPenalty;
  } else {
    vec.set(featuresFlat.subarray(last * featureDim, (last + 1) * featureDim));
    returns[last] = Math.max(TD_TARGET_MIN, Math.min(TD_TARGET_MAX, targetNet.predict(vec)));
  }

  for (let t = last - 1; t >= 0; t--) {
    const rNext = rewardsArr[t + 1];
    let g;
    if (t + 1 === last && terminalsArr[last] === 1) {
      g = rNext + terminalPenalty;
    } else {
      g = rNext + gamma * returns[t + 1];
    }
    returns[t] = Math.max(TD_TARGET_MIN, Math.min(TD_TARGET_MAX, g));
  }
  return returns;
}

function computeTdLambdaTargets(
  featuresFlat,
  rewardsArr,
  terminalsArr,
  steps,
  featureDim,
  targetNet,
  gamma,
  lambda,
  terminalPenalty
) {
  const targets = new Float32Array(steps);
  if (steps === 0) return targets;

  const vec = new Float32Array(featureDim);
  const last = steps - 1;

  if (terminalsArr[last] === 1) {
    targets[last] = terminalPenalty;
  } else {
    vec.set(featuresFlat.subarray(last * featureDim, (last + 1) * featureDim));
    const vLast = targetNet.predict(vec);
    targets[last] = Math.max(TD_TARGET_MIN, Math.min(TD_TARGET_MAX, vLast));
  }

  for (let t = last - 1; t >= 0; t--) {
    const rNext = rewardsArr[t + 1];
    let nextBootstrap;
    if (t + 1 === last && terminalsArr[last] === 1) {
      nextBootstrap = rNext + terminalPenalty;
    } else {
      vec.set(featuresFlat.subarray((t + 1) * featureDim, (t + 2) * featureDim));
      const vNext = targetNet.predict(vec);
      nextBootstrap = rNext + gamma * vNext;
    }
    const gReturn = rNext + gamma * targets[t + 1];
    const targetVal = (1 - lambda) * nextBootstrap + lambda * gReturn;
    targets[t] = Math.max(TD_TARGET_MIN, Math.min(TD_TARGET_MAX, targetVal));
  }

  return targets;
}

async function runEvalBatch(pool, seeds, mode, modelJson, gamma, maxCandidates, maxSimSteps) {
  const tasks = seeds.map((seed) =>
    pool.run({
      type: 'runEpisode',
      seed,
      mode,
      modelJson,
      gamma,
      temp: 0.05,
      epsilon: 0,
      maxCandidates,
      maxSimSteps,
      recordTrajectory: false,
      recordBcPairs: false,
    })
  );
  const results = await Promise.all(tasks);
  return { results, summary: summarizeResults(results) };
}

function makeModelPayload(net, tag) {
  const json = net.toJSON(undefined, 6);
  json._cacheKey = tag;
  return json;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const startedAt = new Date().toISOString();

  await fs.mkdir(checkpointsDir, { recursive: true });
  await fs.mkdir(rlDir, { recursive: true });

  console.log(
    `[RL v3 Trainer] Bundling shared game core -> .rl-cache/rl-core.cjs ...`
  );
  const core = await bundleCore();
  const {
    RL_FEATURE_DIM,
    RL_TERMINAL_PENALTY,
    RlValueNetwork,
    TRAINED_RL_MODEL,
    FRUIT_TIERS,
  } = core;

  const evalSeeds = Array.from({ length: opts.evalSeeds }, (_, i) => 1001 + i);
  const rng = mulberry32(opts.seed);
  const runBc = !opts.skipBc && !opts.resume && opts.bcEpisodes > 0;

  let policyNet;
  if (opts.resume && TRAINED_RL_MODEL) {
    if (
      Array.isArray(TRAINED_RL_MODEL.dims) &&
      TRAINED_RL_MODEL.dims[0] === RL_FEATURE_DIM
    ) {
      console.log(
        `[RL v3 Trainer] Resuming from src/game/rlWeights.ts (dims: ${TRAINED_RL_MODEL.dims.join('x')}, prior episodes: ${TRAINED_RL_MODEL.meta?.trainedEpisodes ?? 0})`
      );
      policyNet = RlValueNetwork.fromJSON(TRAINED_RL_MODEL);
    } else {
      console.log(
        `[RL v3 Trainer] Saved model dims (${TRAINED_RL_MODEL.dims?.join('x')}) do not match RL_FEATURE_DIM=${RL_FEATURE_DIM}; starting fresh.`
      );
      policyNet = new RlValueNetwork(opts.seed);
    }
  } else {
    policyNet = new RlValueNetwork(opts.seed);
  }
  const targetNet = policyNet.clone();

  const paramCount =
    policyNet.dims[0] * policyNet.dims[1] +
    policyNet.dims[1] +
    policyNet.dims[1] * policyNet.dims[2] +
    policyNet.dims[2] +
    policyNet.dims[2] * policyNet.dims[3] +
    policyNet.dims[3];

  const logData = {
    status: 'initializing',
    version: 3,
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    config: {
      bcEpisodes: runBc ? opts.bcEpisodes : 0,
      bcEpochs: runBc ? opts.bcEpochs : 0,
      bcLr: opts.bcLr,
      rlLrStart: opts.rlLr,
      rlLrEnd: Math.min(0.0001, opts.rlLr * 0.2),
      endgameRatio: opts.endgameRatio,
      anchorRatio: opts.anchorRatio,
      iterations: opts.iterations,
      episodesPerIter: opts.episodesPerIter,
      workers: opts.workers,
      evalEvery: opts.evalEvery,
      evalSeeds: opts.evalSeeds,
      gamma: opts.gamma,
      lambda: opts.lambda,
      dims: policyNet.dims,
      paramCount,
      targetScore: 3000,
      trainMaxCandidates: TRAIN_MAX_CANDIDATES,
      trainMaxSimSteps: TRAIN_MAX_SIM_STEPS,
      valMaxCandidates: VAL_MAX_CANDIDATES,
      valMaxSimSteps: VAL_MAX_SIM_STEPS,
      generalBufferMax: GENERAL_BUFFER_SIZE,
      endgameBufferMax: ENDGAME_BUFFER_SIZE,
      anchorBufferMax: ANCHOR_BUFFER_SIZE,
      bcPairsMax: MAX_BC_PAIRS,
      tdTargetClamp: [TD_TARGET_MIN, TD_TARGET_MAX],
    },
    baseline: null,
    bcSummary: null,
    best: {
      iteration: -1,
      trainedEpisodes: 0,
      selectionScore: -Infinity,
      valAvgScore: -Infinity,
      valMaxScore: 0,
      valWatermelonRate: 0,
      valWatermelonHits: 0,
      valAvgHighestTier: 0,
      valMaxHighestTier: 0,
    },
    totals: {
      episodes: 0,
      steps: 0,
      trainWatermelonHits: 0,
      endgameReplaySize: 0,
      generalReplaySize: 0,
      anchorReplaySize: 0,
      bcPairsSize: 0,
      elapsedSec: 0,
    },
    history: [],
  };

  let cachedLogJson = JSON.stringify(logData);
  const syncLog = async () => {
    logData.updatedAt = new Date().toISOString();
    cachedLogJson = JSON.stringify(logData);
    await atomicWrite(logPath, cachedLogJson);
  };

  let dashboardServer = null;
  let dashboardPort = null;
  if (!opts.noServer) {
    const started = await startDashboardServer(opts.port, () => cachedLogJson);
    dashboardServer = started.server;
    dashboardPort = started.port;
    if (dashboardPort) {
      console.log(
        `[RL Dashboard] Live dashboard running at http://127.0.0.1:${dashboardPort}/`
      );
    }
  }

  const pool = new WorkerPool(opts.workers, workerPath, { coreBundlePath });
  const generalBuffer = new ReplayBuffer(GENERAL_BUFFER_SIZE, RL_FEATURE_DIM);
  const endgameBuffer = new ReplayBuffer(ENDGAME_BUFFER_SIZE, RL_FEATURE_DIM);
  const anchorBuffer = new ReplayBuffer(ANCHOR_BUFFER_SIZE, RL_FEATURE_DIM);
  const bcPairs = new PairBuffer(MAX_BC_PAIRS, RL_FEATURE_DIM);
  const trainStartMs = Date.now();

  let bestModelSnapshot = null;

  const batchFeatures = Array.from({ length: BATCH_SIZE }, () => new Float32Array(RL_FEATURE_DIM));
  const batchTargets = new Float32Array(BATCH_SIZE);
  const batchGood = Array.from({ length: BATCH_SIZE }, () => new Float32Array(RL_FEATURE_DIM));
  const batchBad = Array.from({ length: BATCH_SIZE }, () => new Float32Array(RL_FEATURE_DIM));
  const batchDiffs = new Float32Array(BATCH_SIZE);

  async function maybePromoteBest(iter, evalSummary, baselineSummary) {
    const selectionScore =
      evalSummary.avgScore + evalSummary.watermelonRate * WM_PROMOTION_BONUS;
    if (selectionScore > logData.best.selectionScore) {
      logData.best = {
        iteration: iter,
        trainedEpisodes: logData.totals.episodes,
        selectionScore,
        valAvgScore: evalSummary.avgScore,
        valMaxScore: evalSummary.maxScore,
        valWatermelonRate: evalSummary.watermelonRate,
        valWatermelonHits: evalSummary.watermelonHits,
        valAvgHighestTier: evalSummary.avgHighestTier,
        valMaxHighestTier: evalSummary.maxHighestTier,
      };
      const meta = {
        trainedEpisodes: logData.totals.episodes,
        trainedSteps: logData.totals.steps,
        iterations: Math.max(0, iter),
        valAvgScore: Math.round(evalSummary.avgScore * 10) / 10,
        valMaxScore: Math.round(evalSummary.maxScore),
        valWatermelonRate: Math.round(evalSummary.watermelonRate * 1000) / 1000,
        heuristicValAvgScore: Math.round(baselineSummary.avgScore * 10) / 10,
        heuristicValMaxScore: Math.round(baselineSummary.maxScore),
        trainedAt: new Date().toISOString(),
      };
      const serialized = policyNet.toJSON(meta, 5);
      bestModelSnapshot = serialized;
      await atomicWrite(bestJsonPath, JSON.stringify(serialized, null, 2));
      await atomicWrite(weightsTsPath, formatRlWeightsTs(serialized));
      return true;
    }
    return false;
  }

  try {
    // Step A: Single-Corner Heuristic Baseline (20 x 52 1-step)
    logData.status = 'baseline';
    await syncLog();
    console.log(
      `[Step A] Evaluating Single-Corner Heuristic baseline across ${opts.evalSeeds} seeds (${evalSeeds[0]}..${evalSeeds[evalSeeds.length - 1]}, 20x52 1-step) on ${opts.workers} workers...`
    );
    const tBase = Date.now();
    const baselineEval = await runEvalBatch(
      pool,
      evalSeeds,
      'heuristic',
      null,
      opts.gamma,
      VAL_MAX_CANDIDATES,
      VAL_MAX_SIM_STEPS
    );
    const baseSec = (Date.now() - tBase) / 1000;
    logData.baseline = {
      ...baselineEval.summary,
      elapsedSec: baseSec,
    };
    console.log(
      `[Baseline] Avg: ${baselineEval.summary.avgScore.toFixed(1)} | Max: ${baselineEval.summary.maxScore} | WM%: ${(baselineEval.summary.watermelonRate * 100).toFixed(1)}% (${baselineEval.summary.watermelonHits}/${opts.evalSeeds}) | MaxTier: ${baselineEval.summary.maxHighestTier} (${FRUIT_TIERS[baselineEval.summary.maxHighestTier]?.name ?? ''}) | ${baseSec.toFixed(1)}s`
    );
    await syncLog();

    // Step B: Phase A — Expert BC Warm-Start (Value Regression + Margin Ranking)
    if (runBc) {
      logData.status = 'bc_collecting';
      await syncLog();
      console.log(
        `[Phase A] Collecting ${opts.bcEpisodes} expert Single-Corner Heuristic demos (${BC_MAX_CANDIDATES}x${BC_MAX_SIM_STEPS}, seeds 5001..${5000 + opts.bcEpisodes})...`
      );
      const tBc = Date.now();
      const bcTasks = [];
      for (let e = 0; e < opts.bcEpisodes; e++) {
        bcTasks.push(
          pool.run({
            type: 'runEpisode',
            seed: 5001 + e,
            mode: 'heuristic',
            modelJson: null,
            gamma: opts.gamma,
            maxCandidates: BC_MAX_CANDIDATES,
            maxSimSteps: BC_MAX_SIM_STEPS,
            recordTrajectory: true,
            recordBcPairs: true,
          })
        );
      }
      const bcResults = await Promise.all(bcTasks);
      const bcDemoSummary = summarizeResults(bcResults);
      let bcTotalSteps = 0;
      let bcTotalPairsRaw = 0;

      // Sort non-high-tier first so T9/T10 episodes & endgame pairs are retained last (never evicted)
      const orderedEpisodes = bcResults.slice().sort((a, b) => a.highestTier - b.highestTier);
      const deferredEndgamePairs = [];

      for (const r of orderedEpisodes) {
        if (r.steps > 0 && r.featuresFlat && r.rewardsArr && r.terminalsArr) {
          const mcReturns = computeMonteCarloReturns(
            r.featuresFlat,
            r.rewardsArr,
            r.terminalsArr,
            r.steps,
            RL_FEATURE_DIM,
            targetNet,
            opts.gamma,
            RL_TERMINAL_PENALTY
          );
          for (let s = 0; s < r.steps; s++) {
            const vec = r.featuresFlat.subarray(
              s * RL_FEATURE_DIM,
              (s + 1) * RL_FEATURE_DIM
            );
            anchorBuffer.push(vec, mcReturns[s]);
            generalBuffer.push(vec, mcReturns[s]);
            if (r.highestTier >= 8 || (r.endgameArr && r.endgameArr[s] === 1)) {
              endgameBuffer.push(vec, mcReturns[s]);
            }
          }
          bcTotalSteps += r.steps;
        }

        if (r.bcPairCount > 0 && r.bcGoodFlat && r.bcBadFlat && r.bcRewardDiffsArr) {
          bcTotalPairsRaw += r.bcPairCount;
          for (let p = 0; p < r.bcPairCount; p++) {
            const gVec = r.bcGoodFlat.subarray(p * RL_FEATURE_DIM, (p + 1) * RL_FEATURE_DIM);
            const bVec = r.bcBadFlat.subarray(p * RL_FEATURE_DIM, (p + 1) * RL_FEATURE_DIM);
            const rDiff = r.bcRewardDiffsArr[p];
            if (r.bcEndgameArr && r.bcEndgameArr[p] === 1) {
              deferredEndgamePairs.push([gVec, bVec, rDiff]);
            } else {
              bcPairs.push(gVec, bVec, rDiff);
            }
          }
        }
      }

      // Push endgame ranking pairs last so they dominate retention in the capped pool
      for (const [gVec, bVec, rDiff] of deferredEndgamePairs) {
        bcPairs.push(gVec, bVec, rDiff);
      }

      logData.totals.episodes += opts.bcEpisodes;
      logData.totals.steps += bcTotalSteps;
      logData.totals.anchorReplaySize = anchorBuffer.size;
      logData.totals.generalReplaySize = generalBuffer.size;
      logData.totals.endgameReplaySize = endgameBuffer.size;
      logData.totals.bcPairsSize = bcPairs.size;

      console.log(
        `[Phase A Demos] Avg: ${bcDemoSummary.avgScore.toFixed(1)} | Max: ${bcDemoSummary.maxScore} | WM%: ${(bcDemoSummary.watermelonRate * 100).toFixed(1)}% (${bcDemoSummary.watermelonHits}/${opts.bcEpisodes}) | Steps: ${bcTotalSteps} | Pairs: ${bcPairs.size}/${bcTotalPairsRaw} (eg=${deferredEndgamePairs.length})`
      );

      // Train BC epochs alternating Huber Value Regression + Softplus Margin Ranking
      logData.status = 'bc_training';
      await syncLog();

      const batchesPerEpoch = Math.min(
        48,
        Math.max(8, Math.ceil(anchorBuffer.size / BATCH_SIZE))
      );
      let lastValLoss = 0;
      let lastRankLoss = 0;

      for (let ep = 1; ep <= opts.bcEpochs; ep++) {
        const epProg = opts.bcEpochs > 1 ? (ep - 1) / (opts.bcEpochs - 1) : 1;
        const lrMin = opts.bcLr * 0.2;
        const curLr =
          lrMin + 0.5 * (opts.bcLr - lrMin) * (1 + Math.cos(Math.PI * epProg));

        let vLossSum = 0;
        let rLossSum = 0;
        let rCount = 0;

        for (let b = 0; b < batchesPerEpoch; b++) {
          const curBatch = Math.min(BATCH_SIZE, anchorBuffer.size);
          const feats = curBatch === BATCH_SIZE ? batchFeatures : batchFeatures.slice(0, curBatch);
          const targs = curBatch === BATCH_SIZE ? batchTargets : batchTargets.subarray(0, curBatch);
          anchorBuffer.sampleInto(feats, targs, 0, curBatch, rng);
          vLossSum += policyNet.trainBatch(feats, targs, {
            lr: curLr,
            weightDecay: 1e-4,
            huberDelta: 2.0,
            maxGradNorm: 1.0,
          });

          if (bcPairs.size > 0) {
            const pBatch = Math.min(BATCH_SIZE, bcPairs.size);
            const gB = pBatch === BATCH_SIZE ? batchGood : batchGood.slice(0, pBatch);
            const bB = pBatch === BATCH_SIZE ? batchBad : batchBad.slice(0, pBatch);
            const dB = pBatch === BATCH_SIZE ? batchDiffs : batchDiffs.subarray(0, pBatch);
            bcPairs.sampleInto(gB, bB, dB, pBatch, rng);
            rLossSum += policyNet.trainRankingBatch(gB, bB, dB, {
              gamma: opts.gamma,
              margin: 0.4,
              beta: 3.0,
              lr: curLr * 0.8,
              weightDecay: 1e-4,
              maxGradNorm: 1.0,
            });
            rCount++;
          }
        }

        lastValLoss = vLossSum / batchesPerEpoch;
        lastRankLoss = rCount > 0 ? rLossSum / rCount : 0;

        if (ep === 1 || ep === opts.bcEpochs || ep % 4 === 0) {
          console.log(
            `[Phase A BC ${String(ep).padStart(2)}/${opts.bcEpochs}] lr=${curLr.toFixed(5)} valLoss=${lastValLoss.toFixed(4)} rankLoss=${lastRankLoss.toFixed(4)}`
          );
        }
      }

      // Sync targetNet with BC policyNet and run Iter 0 (BC) Validation
      targetNet.copyWeightsFrom(policyNet);
      const bcModel = makeModelPayload(policyNet, 'eval-bc-0');
      const bcVal = await runEvalBatch(
        pool,
        evalSeeds,
        'rl',
        bcModel,
        opts.gamma,
        VAL_MAX_CANDIDATES,
        VAL_MAX_SIM_STEPS
      );
      const bcElapsedSec = (Date.now() - tBc) / 1000;
      const isBcBest = await maybePromoteBest(0, bcVal.summary, baselineEval.summary);

      logData.bcSummary = {
        episodes: opts.bcEpisodes,
        epochs: opts.bcEpochs,
        avgScore: bcDemoSummary.avgScore,
        maxScore: bcDemoSummary.maxScore,
        watermelonRate: bcDemoSummary.watermelonRate,
        watermelonHits: bcDemoSummary.watermelonHits,
        maxHighestTier: bcDemoSummary.maxHighestTier,
        totalPairs: bcPairs.size,
        totalSteps: bcTotalSteps,
        finalValLoss: lastValLoss,
        finalRankLoss: lastRankLoss,
        elapsedSec: bcElapsedSec,
        iter0Val: bcVal.summary,
      };

      logData.history.push({
        iter: 0,
        phase: 'bc',
        episodes: logData.totals.episodes,
        steps: logData.totals.steps,
        iterSteps: bcTotalSteps,
        replaySize: generalBuffer.size,
        endgameReplaySize: endgameBuffer.size,
        anchorReplaySize: anchorBuffer.size,
        lr: opts.bcLr,
        temp: 0.0,
        epsilon: 0.0,
        loss: lastValLoss,
        rankLoss: lastRankLoss,
        iterSec: bcElapsedSec,
        epPerSec: opts.bcEpisodes / Math.max(0.001, bcElapsedSec),
        trainAvgScore: bcDemoSummary.avgScore,
        trainMaxScore: bcDemoSummary.maxScore,
        trainAvgMerges: bcDemoSummary.avgMerges,
        trainAvgDrops: bcDemoSummary.avgDrops,
        trainAvgHighestTier: bcDemoSummary.avgHighestTier,
        trainMaxHighestTier: bcDemoSummary.maxHighestTier,
        trainWatermelonHits: bcDemoSummary.watermelonHits,
        trainWatermelonRate: bcDemoSummary.watermelonRate,
        valAvgScore: bcVal.summary.avgScore,
        valMaxScore: bcVal.summary.maxScore,
        valAvgMerges: bcVal.summary.avgMerges,
        valAvgHighestTier: bcVal.summary.avgHighestTier,
        valMaxHighestTier: bcVal.summary.maxHighestTier,
        valWatermelonHits: bcVal.summary.watermelonHits,
        valWatermelonRate: bcVal.summary.watermelonRate,
        bestValAvgScore: logData.best.valAvgScore,
        bestValMaxScore: logData.best.valMaxScore,
      });
      await syncLog();

      console.log(
        `[Iter 0 (BC)] VAL(20x52) avg=${bcVal.summary.avgScore.toFixed(1)} max=${bcVal.summary.maxScore} WM=${(bcVal.summary.watermelonRate * 100).toFixed(1)}% (${bcVal.summary.watermelonHits}/${opts.evalSeeds}) tier=${bcVal.summary.maxHighestTier} (${FRUIT_TIERS[bcVal.summary.maxHighestTier]?.name ?? ''})${isBcBest ? ' *BEST*' : ''} | ${bcElapsedSec.toFixed(1)}s`
      );
    }

    // Step C: Phase B — Low-Variance Anchored TD(λ) Fine-Tuning
    logData.status = 'training';
    await syncLog();

    const rlLrStart = opts.rlLr;
    const rlLrEnd = Math.min(0.0001, opts.rlLr * 0.2);

    for (let iter = 1; iter <= opts.iterations; iter++) {
      const iterStartMs = Date.now();
      const progress =
        opts.iterations > 1 ? (iter - 1) / (opts.iterations - 1) : 1;

      const lr =
        rlLrEnd + 0.5 * (rlLrStart - rlLrEnd) * (1 + Math.cos(Math.PI * progress));
      const temp = 0.65 * Math.pow(0.08 / 0.65, progress);
      const epsilon = 0.05 + (0.005 - 0.05) * progress;

      const workerModel = makeModelPayload(policyNet, `iter-${iter}`);
      const epTasks = [];
      for (let e = 0; e < opts.episodesPerIter; e++) {
        const epSeed = (opts.seed + iter * 1009 + e * 37) >>> 0;
        epTasks.push(
          pool.run({
            type: 'runEpisode',
            seed: epSeed,
            mode: 'rl',
            modelJson: workerModel,
            gamma: opts.gamma,
            temp,
            epsilon,
            maxCandidates: TRAIN_MAX_CANDIDATES,
            maxSimSteps: TRAIN_MAX_SIM_STEPS,
            recordTrajectory: true,
            recordBcPairs: false,
          })
        );
      }

      const epResults = await Promise.all(epTasks);
      const trainSummary = summarizeResults(epResults);
      let iterSteps = 0;

      for (const r of epResults) {
        if (r.steps > 0 && r.featuresFlat && r.rewardsArr && r.terminalsArr) {
          const targets = computeTdLambdaTargets(
            r.featuresFlat,
            r.rewardsArr,
            r.terminalsArr,
            r.steps,
            RL_FEATURE_DIM,
            targetNet,
            opts.gamma,
            opts.lambda,
            RL_TERMINAL_PENALTY
          );
          const epReachedTier8 = r.highestTier >= 8;
          for (let s = 0; s < r.steps; s++) {
            const vec = r.featuresFlat.subarray(
              s * RL_FEATURE_DIM,
              (s + 1) * RL_FEATURE_DIM
            );
            generalBuffer.push(vec, targets[s]);
            if (epReachedTier8 || (r.endgameArr && r.endgameArr[s] === 1)) {
              endgameBuffer.push(vec, targets[s]);
            }
          }
          iterSteps += r.steps;
        }
      }

      logData.totals.episodes += opts.episodesPerIter;
      logData.totals.steps += iterSteps;
      logData.totals.trainWatermelonHits += trainSummary.watermelonHits;
      logData.totals.generalReplaySize = generalBuffer.size;
      logData.totals.endgameReplaySize = endgameBuffer.size;
      logData.totals.anchorReplaySize = anchorBuffer.size;

      // 4 mini-batch AdamW epochs: 75% general + 15% endgame + 10% anchor
      let lossSum = 0;
      let lossCount = 0;
      if (generalBuffer.size > 0) {
        const effectiveSamples = Math.min(
          generalBuffer.size,
          Math.max(BATCH_SIZE * 2, iterSteps * 2, 1024),
          6144
        );
        const batchesPerEpoch = Math.max(
          1,
          Math.ceil(effectiveSamples / BATCH_SIZE)
        );
        const canEndgame = endgameBuffer.size >= BATCH_SIZE;
        const canAnchor = anchorBuffer.size >= BATCH_SIZE;

        for (let ep = 0; ep < RL_EPOCHS_PER_ITER; ep++) {
          for (let b = 0; b < batchesPerEpoch; b++) {
            const curBatch = Math.min(BATCH_SIZE, generalBuffer.size);
            const feats =
              curBatch === BATCH_SIZE ? batchFeatures : batchFeatures.slice(0, curBatch);
            const targs =
              curBatch === BATCH_SIZE ? batchTargets : batchTargets.subarray(0, curBatch);

            const endCount = canEndgame ? Math.round(curBatch * opts.endgameRatio) : 0;
            const ancCount = canAnchor ? Math.round(curBatch * opts.anchorRatio) : 0;
            const genCount = curBatch - endCount - ancCount;

            let offset = 0;
            if (genCount > 0) {
              generalBuffer.sampleInto(feats, targs, offset, genCount, rng);
              offset += genCount;
            }
            if (endCount > 0) {
              endgameBuffer.sampleInto(feats, targs, offset, endCount, rng);
              offset += endCount;
            }
            if (ancCount > 0) {
              anchorBuffer.sampleInto(feats, targs, offset, ancCount, rng);
            }

            const loss = policyNet.trainBatch(feats, targs, {
              lr,
              weightDecay: 1e-4,
              huberDelta: 2.0,
              maxGradNorm: 1.0,
            });
            lossSum += loss;
            lossCount++;
          }
        }
      }

      // 1 light ranking anchor step per iter from expert BC pairs
      let rankLoss = 0;
      if (bcPairs.size > 0) {
        const pBatch = Math.min(BATCH_SIZE, bcPairs.size);
        const gB = pBatch === BATCH_SIZE ? batchGood : batchGood.slice(0, pBatch);
        const bB = pBatch === BATCH_SIZE ? batchBad : batchBad.slice(0, pBatch);
        const dB = pBatch === BATCH_SIZE ? batchDiffs : batchDiffs.subarray(0, pBatch);
        bcPairs.sampleInto(gB, bB, dB, pBatch, rng);
        rankLoss = policyNet.trainRankingBatch(gB, bB, dB, {
          gamma: opts.gamma,
          margin: 0.4,
          beta: 3.0,
          lr: lr * 0.25,
          weightDecay: 1e-4,
          maxGradNorm: 1.0,
        });
      }

      // Slow Polyak soft update for rock-solid TD stability
      targetNet.softUpdateFrom(policyNet, 0.05);

      const meanLoss = lossCount > 0 ? lossSum / lossCount : 0;
      const iterSec = (Date.now() - iterStartMs) / 1000;
      const episodesPerSec = opts.episodesPerIter / Math.max(0.001, iterSec);
      logData.totals.elapsedSec = (Date.now() - trainStartMs) / 1000;

      const shouldEval =
        iter === 1 || iter === opts.iterations || iter % opts.evalEvery === 0;
      let evalEntry = null;
      let isNewBest = false;

      if (shouldEval) {
        const evalModel = makeModelPayload(policyNet, `eval-${iter}`);
        const val = await runEvalBatch(
          pool,
          evalSeeds,
          'rl',
          evalModel,
          opts.gamma,
          VAL_MAX_CANDIDATES,
          VAL_MAX_SIM_STEPS
        );
        evalEntry = val.summary;
        isNewBest = await maybePromoteBest(iter, val.summary, baselineEval.summary);
      }

      logData.history.push({
        iter,
        phase: 'rl',
        episodes: logData.totals.episodes,
        steps: logData.totals.steps,
        iterSteps,
        replaySize: generalBuffer.size,
        endgameReplaySize: endgameBuffer.size,
        anchorReplaySize: anchorBuffer.size,
        lr,
        temp,
        epsilon,
        loss: meanLoss,
        rankLoss,
        iterSec,
        epPerSec: episodesPerSec,
        trainAvgScore: trainSummary.avgScore,
        trainMaxScore: trainSummary.maxScore,
        trainAvgMerges: trainSummary.avgMerges,
        trainAvgDrops: trainSummary.avgDrops,
        trainAvgHighestTier: trainSummary.avgHighestTier,
        trainMaxHighestTier: trainSummary.maxHighestTier,
        trainWatermelonHits: trainSummary.watermelonHits,
        trainWatermelonRate: trainSummary.watermelonRate,
        valAvgScore: evalEntry ? evalEntry.avgScore : null,
        valMaxScore: evalEntry ? evalEntry.maxScore : null,
        valAvgMerges: evalEntry ? evalEntry.avgMerges : null,
        valAvgHighestTier: evalEntry ? evalEntry.avgHighestTier : null,
        valMaxHighestTier: evalEntry ? evalEntry.maxHighestTier : null,
        valWatermelonHits: evalEntry ? evalEntry.watermelonHits : null,
        valWatermelonRate: evalEntry ? evalEntry.watermelonRate : null,
        bestValAvgScore:
          Number.isFinite(logData.best.valAvgScore) ? logData.best.valAvgScore : null,
        bestValMaxScore: logData.best.valMaxScore,
      });
      await syncLog();

      const valTag = evalEntry
        ? ` | VAL(20x52) avg=${evalEntry.avgScore.toFixed(1)} max=${evalEntry.maxScore} WM=${(evalEntry.watermelonRate * 100).toFixed(1)}% tier=${evalEntry.maxHighestTier}${isNewBest ? ' *BEST*' : ''}`
        : '';
      console.log(
        `[Iter ${String(iter).padStart(3)}/${opts.iterations}] ep=${logData.totals.episodes} loss=${meanLoss.toFixed(4)} rLoss=${rankLoss.toFixed(4)} lr=${lr.toFixed(5)} temp=${temp.toFixed(2)} eps=${epsilon.toFixed(3)} train=${trainSummary.avgScore.toFixed(1)} (max ${trainSummary.maxScore}, wm=${trainSummary.watermelonHits}) ${episodesPerSec.toFixed(1)} ep/s${valTag}`
      );
    }

    logData.status = 'completed';
    logData.finishedAt = new Date().toISOString();
    logData.totals.elapsedSec = (Date.now() - trainStartMs) / 1000;
    await syncLog();
    await writeStaticReport(logData);
    console.log(`[RL v3 Trainer] Saved report -> ${reportPath}`);
    console.log(`[RL v3 Trainer] Saved log    -> ${logPath}`);
    if (bestModelSnapshot) {
      console.log(`[RL v3 Trainer] Saved best   -> ${weightsTsPath}`);
    }

    if (!opts.noBuild) {
      console.log(`[RL v3 Trainer] Running npm run build:html ...`);
      const { stdout, stderr } = await execFileAsync('npm', ['run', 'build:html'], {
        cwd: rootDir,
      });
      if (stdout.trim()) console.log(stdout.trim());
      if (stderr.trim()) console.error(stderr.trim());
    }

    console.log(
      `[RL v3 Trainer] Done in ${logData.totals.elapsedSec.toFixed(1)}s | Best Iter ${logData.best.iteration}: Avg ${logData.best.valAvgScore.toFixed(1)} (Max ${logData.best.valMaxScore}, WM ${(logData.best.valWatermelonRate * 100).toFixed(1)}%, Tier ${logData.best.valMaxHighestTier}) vs Heuristic Avg ${baselineEval.summary.avgScore.toFixed(1)} (Max ${baselineEval.summary.maxScore}, WM ${(baselineEval.summary.watermelonRate * 100).toFixed(1)}%)`
    );
  } finally {
    await pool.close();
  }

  if (dashboardServer && dashboardPort) {
    console.log(
      `[RL Dashboard] Training complete. Serving http://127.0.0.1:${dashboardPort}/ (Press Ctrl+C to stop).`
    );
    await new Promise((resolve) => {
      const shutdown = () => {
        dashboardServer.close(() => resolve());
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    });
  }
}

main().catch((err) => {
  console.error('[RL v3 Trainer] Fatal error:', err);
  process.exit(1);
});
