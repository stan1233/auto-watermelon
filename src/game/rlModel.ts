import { RL_FEATURE_DIM } from './rlFeatures';

export interface RlModelMetadata {
  trainedEpisodes: number;
  trainedSteps: number;
  iterations: number;
  valAvgScore: number;
  valMaxScore: number;
  valWatermelonRate: number;
  heuristicValAvgScore: number;
  heuristicValMaxScore: number;
  trainedAt: string;
}

export interface SerializedRlModel {
  version: 1;
  dims: [number, number, number, number];
  w1: number[];
  b1: number[];
  w2: number[];
  b2: number[];
  w3: number[];
  b3: number[];
  meta?: RlModelMetadata;
}

export interface TrainBatchOptions {
  lr?: number;
  weightDecay?: number;
  huberDelta?: number;
  maxGradNorm?: number;
}

export interface TrainRankingBatchOptions {
  gamma?: number;
  margin?: number;
  beta?: number;
  lr?: number;
  weightDecay?: number;
  maxGradNorm?: number;
}

const DEFAULT_DIMS: [number, number, number, number] = [
  RL_FEATURE_DIM,
  80,
  40,
  1,
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fillXavierUniform(
  arr: Float32Array,
  fanIn: number,
  fanOut: number,
  rng: () => number,
): void {
  const limit = Math.sqrt(6 / (fanIn + fanOut));
  for (let i = 0; i < arr.length; i += 1) {
    arr[i] = (rng() * 2 - 1) * limit;
  }
}

function roundArray(arr: Float32Array, precision: number): number[] {
  const scale = 10 ** precision;
  const out = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    out[i] = Math.round(arr[i] * scale) / scale;
  }
  return out;
}

/**
 * Pure TypeScript zero-dependency Float32 MLP (52 -> 80 -> 40 -> 1, tanh hidden, linear output)
 * with zero-allocation inference and AdamW + Huber loss + global gradient norm clipping.
 */
export class RlValueNetwork {
  public readonly dims: [number, number, number, number];
  public readonly w1: Float32Array;
  public readonly b1: Float32Array;
  public readonly w2: Float32Array;
  public readonly b2: Float32Array;
  public readonly w3: Float32Array;
  public readonly b3: Float32Array;

  // Zero-allocation inference scratch buffers.
  private readonly h1Buf: Float32Array;
  private readonly h2Buf: Float32Array;

  // Lazy-allocated training buffers (grads + AdamW moments).
  private gw1: Float32Array | null = null;
  private gb1: Float32Array | null = null;
  private gw2: Float32Array | null = null;
  private gb2: Float32Array | null = null;
  private gw3: Float32Array | null = null;
  private gb3: Float32Array | null = null;

  private mW1: Float32Array | null = null;
  private vW1: Float32Array | null = null;
  private mB1: Float32Array | null = null;
  private vB1: Float32Array | null = null;
  private mW2: Float32Array | null = null;
  private vW2: Float32Array | null = null;
  private mB2: Float32Array | null = null;
  private vB2: Float32Array | null = null;
  private mW3: Float32Array | null = null;
  private vW3: Float32Array | null = null;
  private mB3: Float32Array | null = null;
  private vB3: Float32Array | null = null;

  private dh1Buf: Float32Array | null = null;
  private dh2Buf: Float32Array | null = null;
  private h1GoodBuf: Float32Array | null = null;
  private h2GoodBuf: Float32Array | null = null;
  private adamStep = 0;

  constructor(seed = 1337, dims: [number, number, number, number] = DEFAULT_DIMS) {
    this.dims = [dims[0], dims[1], dims[2], dims[3]];
    const [d0, d1, d2, d3] = this.dims;

    this.w1 = new Float32Array(d1 * d0);
    this.b1 = new Float32Array(d1);
    this.w2 = new Float32Array(d2 * d1);
    this.b2 = new Float32Array(d2);
    this.w3 = new Float32Array(d3 * d2);
    this.b3 = new Float32Array(d3);

    this.h1Buf = new Float32Array(d1);
    this.h2Buf = new Float32Array(d2);

    const rng = mulberry32(seed);
    fillXavierUniform(this.w1, d0, d1, rng);
    fillXavierUniform(this.w2, d1, d2, rng);
    fillXavierUniform(this.w3, d2, d3, rng);
  }

  public static fromJSON(data: SerializedRlModel): RlValueNetwork {
    const [d0, d1, d2, d3] = data.dims;
    if (
      data.w1.length !== d1 * d0 ||
      data.b1.length !== d1 ||
      data.w2.length !== d2 * d1 ||
      data.b2.length !== d2 ||
      data.w3.length !== d3 * d2 ||
      data.b3.length !== d3
    ) {
      throw new Error('SerializedRlModel weight dimensions do not match dims');
    }

    const net = new RlValueNetwork(0, data.dims);
    net.w1.set(data.w1);
    net.b1.set(data.b1);
    net.w2.set(data.w2);
    net.b2.set(data.b2);
    net.w3.set(data.w3);
    net.b3.set(data.b3);
    return net;
  }

  public toJSON(meta?: RlModelMetadata, precision = 5): SerializedRlModel {
    const payload: SerializedRlModel = {
      version: 1,
      dims: [this.dims[0], this.dims[1], this.dims[2], this.dims[3]],
      w1: roundArray(this.w1, precision),
      b1: roundArray(this.b1, precision),
      w2: roundArray(this.w2, precision),
      b2: roundArray(this.b2, precision),
      w3: roundArray(this.w3, precision),
      b3: roundArray(this.b3, precision),
    };
    if (meta) payload.meta = meta;
    return payload;
  }

  public clone(): RlValueNetwork {
    const copy = new RlValueNetwork(0, this.dims);
    copy.copyWeightsFrom(this);
    return copy;
  }

  public copyWeightsFrom(other: RlValueNetwork): void {
    this.w1.set(other.w1);
    this.b1.set(other.b1);
    this.w2.set(other.w2);
    this.b2.set(other.b2);
    this.w3.set(other.w3);
    this.b3.set(other.b3);
  }

  public softUpdateFrom(source: RlValueNetwork, tau: number): void {
    const keep = 1 - tau;
    const blend = (dst: Float32Array, src: Float32Array) => {
      for (let i = 0; i < dst.length; i += 1) {
        dst[i] = keep * dst[i] + tau * src[i];
      }
    };
    blend(this.w1, source.w1);
    blend(this.b1, source.b1);
    blend(this.w2, source.w2);
    blend(this.b2, source.b2);
    blend(this.w3, source.w3);
    blend(this.b3, source.b3);
  }

  public predict(features: Float32Array): number {
    const [d0, d1, d2] = this.dims;
    const w1 = this.w1;
    const b1 = this.b1;
    const w2 = this.w2;
    const b2 = this.b2;
    const w3 = this.w3;
    const h1 = this.h1Buf;
    const h2 = this.h2Buf;

    for (let j = 0; j < d1; j += 1) {
      let sum = b1[j];
      const row = j * d0;
      for (let i = 0; i < d0; i += 1) {
        sum += w1[row + i] * features[i];
      }
      h1[j] = Math.tanh(sum);
    }

    for (let k = 0; k < d2; k += 1) {
      let sum = b2[k];
      const row = k * d1;
      for (let j = 0; j < d1; j += 1) {
        sum += w2[row + j] * h1[j];
      }
      h2[k] = Math.tanh(sum);
    }

    let out = this.b3[0];
    for (let k = 0; k < d2; k += 1) {
      out += w3[k] * h2[k];
    }
    return out;
  }

  public trainBatch(
    featuresBatch: Float32Array[],
    targets: Float32Array,
    opts: TrainBatchOptions = {},
  ): number {
    const batchSize = featuresBatch.length;
    if (batchSize === 0) return 0;

    this.ensureTrainBuffers();
    const gw1 = this.gw1!;
    const gb1 = this.gb1!;
    const gw2 = this.gw2!;
    const gb2 = this.gb2!;
    const gw3 = this.gw3!;
    const gb3 = this.gb3!;
    const dh1 = this.dh1Buf!;
    const dh2 = this.dh2Buf!;

    gw1.fill(0);
    gb1.fill(0);
    gw2.fill(0);
    gb2.fill(0);
    gw3.fill(0);
    gb3.fill(0);

    const lr = opts.lr ?? 0.002;
    const weightDecay = opts.weightDecay ?? 1e-4;
    const huberDelta = opts.huberDelta ?? 2.0;
    const maxGradNorm = opts.maxGradNorm ?? 1.0;

    const [d0, d1, d2] = this.dims;
    const w1 = this.w1;
    const b1 = this.b1;
    const w2 = this.w2;
    const b2 = this.b2;
    const w3 = this.w3;
    const b3 = this.b3;
    const h1 = this.h1Buf;
    const h2 = this.h2Buf;

    const invBatch = 1 / batchSize;
    let totalLoss = 0;

    for (let n = 0; n < batchSize; n += 1) {
      const x = featuresBatch[n];

      // Forward pass.
      for (let j = 0; j < d1; j += 1) {
        let sum = b1[j];
        const row = j * d0;
        for (let i = 0; i < d0; i += 1) {
          sum += w1[row + i] * x[i];
        }
        h1[j] = Math.tanh(sum);
      }

      for (let k = 0; k < d2; k += 1) {
        let sum = b2[k];
        const row = k * d1;
        for (let j = 0; j < d1; j += 1) {
          sum += w2[row + j] * h1[j];
        }
        h2[k] = Math.tanh(sum);
      }

      let pred = b3[0];
      for (let k = 0; k < d2; k += 1) {
        pred += w3[k] * h2[k];
      }

      // Huber loss & gradient w.r.t. pred.
      const err = pred - targets[n];
      const absErr = Math.abs(err);
      let dOut: number;
      if (absErr <= huberDelta) {
        totalLoss += 0.5 * err * err;
        dOut = err * invBatch;
      } else {
        totalLoss += huberDelta * (absErr - 0.5 * huberDelta);
        dOut = (err > 0 ? huberDelta : -huberDelta) * invBatch;
      }

      // Layer 3 backward.
      gb3[0] += dOut;
      for (let k = 0; k < d2; k += 1) {
        gw3[k] += dOut * h2[k];
        const h2Val = h2[k];
        dh2[k] = dOut * w3[k] * (1 - h2Val * h2Val);
      }

      // Layer 2 backward.
      dh1.fill(0);
      for (let k = 0; k < d2; k += 1) {
        const dz2 = dh2[k];
        gb2[k] += dz2;
        const row = k * d1;
        for (let j = 0; j < d1; j += 1) {
          gw2[row + j] += dz2 * h1[j];
          dh1[j] += dz2 * w2[row + j];
        }
      }

      // Layer 1 backward.
      for (let j = 0; j < d1; j += 1) {
        const h1Val = h1[j];
        const dz1 = dh1[j] * (1 - h1Val * h1Val);
        gb1[j] += dz1;
        const row = j * d0;
        for (let i = 0; i < d0; i += 1) {
          gw1[row + i] += dz1 * x[i];
        }
      }
    }

    // Global gradient norm clipping.
    let normSq = 0;
    const accNormSq = (g: Float32Array) => {
      for (let i = 0; i < g.length; i += 1) {
        normSq += g[i] * g[i];
      }
    };
    accNormSq(gw1);
    accNormSq(gb1);
    accNormSq(gw2);
    accNormSq(gb2);
    accNormSq(gw3);
    accNormSq(gb3);

    const norm = Math.sqrt(normSq);
    const clipScale =
      maxGradNorm > 0 && norm > maxGradNorm ? maxGradNorm / norm : 1;

    // AdamW update.
    this.adamStep += 1;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const bc1 = 1 - beta1 ** this.adamStep;
    const bc2 = 1 - beta2 ** this.adamStep;
    const lrT = (lr * Math.sqrt(bc2)) / bc1;
    const wdScale = lr * weightDecay;

    const applyAdamW = (
      p: Float32Array,
      g: Float32Array,
      m: Float32Array,
      v: Float32Array,
      decay: boolean,
    ) => {
      for (let i = 0; i < p.length; i += 1) {
        const gi = g[i] * clipScale;
        const mi = beta1 * m[i] + (1 - beta1) * gi;
        const vi = beta2 * v[i] + (1 - beta2) * gi * gi;
        m[i] = mi;
        v[i] = vi;
        if (decay && wdScale > 0) {
          p[i] -= wdScale * p[i];
        }
        p[i] -= (lrT * mi) / (Math.sqrt(vi) + eps);
      }
    };

    applyAdamW(w1, gw1, this.mW1!, this.vW1!, true);
    applyAdamW(b1, gb1, this.mB1!, this.vB1!, false);
    applyAdamW(w2, gw2, this.mW2!, this.vW2!, true);
    applyAdamW(b2, gb2, this.mB2!, this.vB2!, false);
    applyAdamW(w3, gw3, this.mW3!, this.vW3!, true);
    applyAdamW(b3, gb3, this.mB3!, this.vB3!, false);

    return totalLoss * invBatch;
  }

  public trainRankingBatch(
    goodFeaturesBatch: Float32Array[],
    badFeaturesBatch: Float32Array[],
    rewardDiffs: Float32Array,
    opts: TrainRankingBatchOptions = {},
  ): number {
    const batchSize = Math.min(
      goodFeaturesBatch.length,
      badFeaturesBatch.length,
      rewardDiffs.length,
    );
    if (batchSize === 0) return 0;

    this.ensureTrainBuffers();
    const gw1 = this.gw1!;
    const gb1 = this.gb1!;
    const gw2 = this.gw2!;
    const gb2 = this.gb2!;
    const gw3 = this.gw3!;
    const gb3 = this.gb3!;
    const dh1 = this.dh1Buf!;
    const dh2 = this.dh2Buf!;
    const h1Good = this.h1GoodBuf!;
    const h2Good = this.h2GoodBuf!;

    gw1.fill(0);
    gb1.fill(0);
    gw2.fill(0);
    gb2.fill(0);
    gw3.fill(0);
    gb3.fill(0);

    const gamma = opts.gamma ?? 0.99;
    const margin = opts.margin ?? 0.4;
    const beta = opts.beta ?? 3.0;
    const lr = opts.lr ?? 0.0015;
    const weightDecay = opts.weightDecay ?? 1e-4;
    const maxGradNorm = opts.maxGradNorm ?? 1.0;

    const [d0, d1, d2] = this.dims;
    const w1 = this.w1;
    const b1 = this.b1;
    const w2 = this.w2;
    const b2 = this.b2;
    const w3 = this.w3;
    const b3 = this.b3;
    const h1 = this.h1Buf;
    const h2 = this.h2Buf;

    const forwardInto = (
      x: Float32Array,
      outH1: Float32Array,
      outH2: Float32Array,
    ): number => {
      for (let j = 0; j < d1; j += 1) {
        let sum = b1[j];
        const row = j * d0;
        for (let i = 0; i < d0; i += 1) {
          sum += w1[row + i] * x[i];
        }
        outH1[j] = Math.tanh(sum);
      }
      for (let k = 0; k < d2; k += 1) {
        let sum = b2[k];
        const row = k * d1;
        for (let j = 0; j < d1; j += 1) {
          sum += w2[row + j] * outH1[j];
        }
        outH2[k] = Math.tanh(sum);
      }
      let pred = b3[0];
      for (let k = 0; k < d2; k += 1) {
        pred += w3[k] * outH2[k];
      }
      return pred;
    };

    const backwardFrom = (
      x: Float32Array,
      actH1: Float32Array,
      actH2: Float32Array,
      dOut: number,
    ): void => {
      gb3[0] += dOut;
      for (let k = 0; k < d2; k += 1) {
        gw3[k] += dOut * actH2[k];
        const h2Val = actH2[k];
        dh2[k] = dOut * w3[k] * (1 - h2Val * h2Val);
      }

      dh1.fill(0);
      for (let k = 0; k < d2; k += 1) {
        const dz2 = dh2[k];
        gb2[k] += dz2;
        const row = k * d1;
        for (let j = 0; j < d1; j += 1) {
          gw2[row + j] += dz2 * actH1[j];
          dh1[j] += dz2 * w2[row + j];
        }
      }

      for (let j = 0; j < d1; j += 1) {
        const h1Val = actH1[j];
        const dz1 = dh1[j] * (1 - h1Val * h1Val);
        gb1[j] += dz1;
        const row = j * d0;
        for (let i = 0; i < d0; i += 1) {
          gw1[row + i] += dz1 * x[i];
        }
      }
    };

    const invBatch = 1 / batchSize;
    let totalLoss = 0;

    for (let n = 0; n < batchSize; n += 1) {
      const xGood = goodFeaturesBatch[n];
      const xBad = badFeaturesBatch[n];

      const vGood = forwardInto(xGood, h1Good, h2Good);
      const vBad = forwardInto(xBad, h1, h2);

      const qDiff = rewardDiffs[n] + gamma * (vGood - vBad);
      const z = beta * (margin - qDiff);

      let lossI: number;
      if (z > 20) {
        lossI = z / beta;
      } else if (z < -20) {
        lossI = Math.exp(z) / beta;
      } else {
        lossI = Math.log1p(Math.exp(z)) / beta;
      }
      totalLoss += lossI;

      let sig: number;
      if (z >= 0) {
        sig = 1 / (1 + Math.exp(-z));
      } else {
        const ez = Math.exp(z);
        sig = ez / (1 + ez);
      }

      const dGood = -gamma * sig * invBatch;
      const dBad = gamma * sig * invBatch;

      backwardFrom(xGood, h1Good, h2Good, dGood);
      backwardFrom(xBad, h1, h2, dBad);
    }

    // Global gradient norm clipping.
    let normSq = 0;
    const accNormSq = (g: Float32Array) => {
      for (let i = 0; i < g.length; i += 1) {
        normSq += g[i] * g[i];
      }
    };
    accNormSq(gw1);
    accNormSq(gb1);
    accNormSq(gw2);
    accNormSq(gb2);
    accNormSq(gw3);
    accNormSq(gb3);

    const norm = Math.sqrt(normSq);
    const clipScale =
      maxGradNorm > 0 && norm > maxGradNorm ? maxGradNorm / norm : 1;

    // AdamW update.
    this.adamStep += 1;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const bc1 = 1 - beta1 ** this.adamStep;
    const bc2 = 1 - beta2 ** this.adamStep;
    const lrT = (lr * Math.sqrt(bc2)) / bc1;
    const wdScale = lr * weightDecay;

    const applyAdamW = (
      p: Float32Array,
      g: Float32Array,
      m: Float32Array,
      v: Float32Array,
      decay: boolean,
    ) => {
      for (let i = 0; i < p.length; i += 1) {
        const gi = g[i] * clipScale;
        const mi = beta1 * m[i] + (1 - beta1) * gi;
        const vi = beta2 * v[i] + (1 - beta2) * gi * gi;
        m[i] = mi;
        v[i] = vi;
        if (decay && wdScale > 0) {
          p[i] -= wdScale * p[i];
        }
        p[i] -= (lrT * mi) / (Math.sqrt(vi) + eps);
      }
    };

    applyAdamW(w1, gw1, this.mW1!, this.vW1!, true);
    applyAdamW(b1, gb1, this.mB1!, this.vB1!, false);
    applyAdamW(w2, gw2, this.mW2!, this.vW2!, true);
    applyAdamW(b2, gb2, this.mB2!, this.vB2!, false);
    applyAdamW(w3, gw3, this.mW3!, this.vW3!, true);
    applyAdamW(b3, gb3, this.mB3!, this.vB3!, false);

    return totalLoss * invBatch;
  }

  private ensureTrainBuffers(): void {
    if (this.gw1 !== null) return;
    const [, d1, d2] = this.dims;

    this.gw1 = new Float32Array(this.w1.length);
    this.gb1 = new Float32Array(this.b1.length);
    this.gw2 = new Float32Array(this.w2.length);
    this.gb2 = new Float32Array(this.b2.length);
    this.gw3 = new Float32Array(this.w3.length);
    this.gb3 = new Float32Array(this.b3.length);

    this.mW1 = new Float32Array(this.w1.length);
    this.vW1 = new Float32Array(this.w1.length);
    this.mB1 = new Float32Array(this.b1.length);
    this.vB1 = new Float32Array(this.b1.length);
    this.mW2 = new Float32Array(this.w2.length);
    this.vW2 = new Float32Array(this.w2.length);
    this.mB2 = new Float32Array(this.b2.length);
    this.vB2 = new Float32Array(this.b2.length);
    this.mW3 = new Float32Array(this.w3.length);
    this.vW3 = new Float32Array(this.w3.length);
    this.mB3 = new Float32Array(this.b3.length);
    this.vB3 = new Float32Array(this.b3.length);

    this.dh1Buf = new Float32Array(d1);
    this.dh2Buf = new Float32Array(d2);
    this.h1GoodBuf = new Float32Array(d1);
    this.h2GoodBuf = new Float32Array(d2);
  }
}
