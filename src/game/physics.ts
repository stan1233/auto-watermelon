import Matter from 'matter-js';
import {
  DANGER_DURATION_MS,
  DANGER_LINE_Y,
  DROP_COOLDOWN_MS,
  DROP_MAX_TIER,
  DROPPER_Y,
  FRUIT_TIERS,
  WALL_THICKNESS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './constants';
import type {
  FruitBodyState,
  GameSnapshot,
  GameStatus,
  MergeEvent,
} from './types';

export interface EngineCallbacks {
  onMerge?: (event: MergeEvent) => void;
  onGameOver?: (snapshot: GameSnapshot) => void;
  onStateChange?: (snapshot: GameSnapshot) => void;
  rng?: () => number;
}

const FIXED_DT = 1000 / 60;
const MAX_SUBSTEPS = 3;
const COMBO_WINDOW_MS = 900;
const DROP_GRACE_MS = 1800;
const MERGE_GRACE_MS = 900;
const SETTLED_HOLD_MS = 350;
const SETTLED_SPEED_THRESHOLD = 0.65;
const SETTLED_ANGULAR_THRESHOLD = 0.08;
const DANGER_DECAY_RATE = 1.8;
const DANGER_WARNING_MARGIN = 40;
const SPAWN_SCALE_START = 0.58;
const SPAWN_SCALE_DURATION_MS = 160;
const SUPER_MERGE_BASE_SCORE = 200;
const MAX_FRUIT_TIER = FRUIT_TIERS.length - 1; // 10
const OUTER_WALL_PAD = 40;
const WALL_TOP_EXTENSION = 220;
const DROP_WEIGHTS = [28, 26, 22, 15, 9] as const; // tiers 0..4
const DROP_WEIGHT_SUM = DROP_WEIGHTS.reduce((sum, w) => sum + w, 0);

const WALL_LABEL = 'wall';
const FLOOR_LABEL = 'floor';
const FRUIT_LABEL = 'fruit';

interface FruitRecord {
  id: number;
  tier: number;
  body: Matter.Body;
  ageMs: number;
  graceMs: number;
  hasLanded: boolean;
  settledMs: number;
  spawnAnimMs: number;
  spawnScale: number;
  isDanger: boolean;
}

interface PendingMergePair {
  idA: number;
  idB: number;
}

export class WatermelonEngine {
  private readonly engine: Matter.Engine;
  private readonly world: Matter.World;
  private readonly callbacks: EngineCallbacks;
  private readonly rng: () => number;
  private readonly walls: Matter.Body[];
  private readonly fruits = new Map<number, FruitRecord>();
  private readonly pendingMerges: PendingMergePair[] = [];
  private readonly collisionStartHandler: (
    event: Matter.IEventCollision<Matter.Engine>,
  ) => void;
  private readonly collisionActiveHandler: (
    event: Matter.IEventCollision<Matter.Engine>,
  ) => void;

  private status: GameStatus = 'playing';
  private score = 0;
  private bestScore = 0;
  private currentTier = 0;
  private nextTier = 0;
  private dropperX = WORLD_WIDTH / 2;
  private cooldownRemainingMs = 0;
  private accumulatorMs = 0;
  private dangerElapsedMs = 0;
  private dangerWarning = false;
  private highestTier = 0;
  private watermelonCount = 0;
  private mergeCount = 0;
  private comboCount = 0;
  private comboTimerMs = 0;
  private generatedCount = 0;
  private destroyed = false;

  constructor(initialBestScore = 0, callbacks: EngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.rng = callbacks.rng ?? Math.random;
    this.bestScore =
      Number.isFinite(initialBestScore) && initialBestScore > 0
        ? Math.floor(initialBestScore)
        : 0;

    this.engine = Matter.Engine.create({
      positionIterations: 10,
      velocityIterations: 8,
      gravity: { x: 0, y: 1.45, scale: 0.001 },
    });
    this.world = this.engine.world;

    this.walls = this.createWalls();
    Matter.Composite.add(this.world, this.walls);

    this.collisionStartHandler = (event) => {
      this.onCollision(event, true);
    };
    this.collisionActiveHandler = (event) => {
      this.onCollision(event, false);
    };

    Matter.Events.on(
      this.engine,
      'collisionStart',
      this.collisionStartHandler,
    );
    Matter.Events.on(
      this.engine,
      'collisionActive',
      this.collisionActiveHandler,
    );

    this.currentTier = this.pickNextTier();
    this.nextTier = this.pickNextTier();
    this.dropperX = this.clampDropperX(WORLD_WIDTH / 2, this.currentTier);
  }

  public setDropperX(x: number): void {
    if (this.destroyed || !Number.isFinite(x)) return;
    this.dropperX = this.clampDropperX(x, this.currentTier);
  }

  public moveDropperBy(dx: number): void {
    if (this.destroyed || !Number.isFinite(dx)) return;
    this.dropperX = this.clampDropperX(this.dropperX + dx, this.currentTier);
  }

  public drop(): boolean {
    if (
      this.destroyed ||
      this.status !== 'playing' ||
      this.cooldownRemainingMs > 0
    ) {
      return false;
    }

    const tier = this.currentTier;
    const spawnX = this.clampDropperX(this.dropperX, tier);
    this.spawnFruit(tier, spawnX, DROPPER_Y, false);
    if (tier > this.highestTier) {
      this.highestTier = tier;
    }

    this.currentTier = this.nextTier;
    this.nextTier = this.pickNextTier();
    this.dropperX = this.clampDropperX(this.dropperX, this.currentTier);
    this.cooldownRemainingMs = DROP_COOLDOWN_MS;

    this.emitStateChange();
    return true;
  }

  public step(deltaMs: number): void {
    if (this.destroyed || !Number.isFinite(deltaMs) || deltaMs <= 0) return;

    const maxAccum = FIXED_DT * MAX_SUBSTEPS;
    this.accumulatorMs = Math.min(this.accumulatorMs + deltaMs, maxAccum);

    let substeps = 0;
    while (this.accumulatorMs >= FIXED_DT && substeps < MAX_SUBSTEPS) {
      this.accumulatorMs -= FIXED_DT;
      substeps += 1;
      this.fixedUpdate(FIXED_DT);
      if (this.destroyed) return;
    }
  }

  public getSnapshot(): GameSnapshot {
    const fruits: FruitBodyState[] = [];
    for (const record of this.fruits.values()) {
      fruits.push({
        id: record.id,
        tier: record.tier,
        x: record.body.position.x,
        y: record.body.position.y,
        radius: FRUIT_TIERS[record.tier].radius,
        angle: record.body.angle,
        spawnScale: record.spawnScale,
        isDanger: record.isDanger,
        vx: record.body.velocity.x,
        vy: record.body.velocity.y,
      });
    }

    return {
      status: this.status,
      score: this.score,
      bestScore: this.bestScore,
      currentTier: this.currentTier,
      nextTier: this.nextTier,
      dropperX: this.dropperX,
      canDrop: this.status === 'playing' && this.cooldownRemainingMs <= 0,
      fruits,
      dangerRatio: Math.min(
        1,
        Math.max(0, this.dangerElapsedMs / DANGER_DURATION_MS),
      ),
      dangerWarning: this.dangerWarning,
      highestTier: this.highestTier,
      watermelonCount: this.watermelonCount,
      mergeCount: this.mergeCount,
    };
  }

  public reset(): void {
    if (this.destroyed) return;

    const bodiesToRemove: Matter.Body[] = [];
    for (const record of this.fruits.values()) {
      bodiesToRemove.push(record.body);
    }
    if (bodiesToRemove.length > 0) {
      Matter.Composite.remove(this.world, bodiesToRemove);
    }

    this.fruits.clear();
    this.pendingMerges.length = 0;

    this.status = 'playing';
    this.score = 0;
    this.cooldownRemainingMs = 0;
    this.accumulatorMs = 0;
    this.dangerElapsedMs = 0;
    this.dangerWarning = false;
    this.highestTier = 0;
    this.watermelonCount = 0;
    this.mergeCount = 0;
    this.comboCount = 0;
    this.comboTimerMs = 0;
    this.generatedCount = 0;

    this.currentTier = this.pickNextTier();
    this.nextTier = this.pickNextTier();
    this.dropperX = this.clampDropperX(WORLD_WIDTH / 2, this.currentTier);

    this.emitStateChange();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    Matter.Events.off(
      this.engine,
      'collisionStart',
      this.collisionStartHandler,
    );
    Matter.Events.off(
      this.engine,
      'collisionActive',
      this.collisionActiveHandler,
    );

    this.fruits.clear();
    this.pendingMerges.length = 0;

    Matter.World.clear(this.world, false);
    Matter.Engine.clear(this.engine);
  }

  private createWalls(): Matter.Body[] {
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

    return [leftWall, rightWall, floor];
  }

  private clampDropperX(x: number, tier: number): number {
    const radius = FRUIT_TIERS[tier].radius;
    const minX = WALL_THICKNESS + radius;
    const maxX = WORLD_WIDTH - WALL_THICKNESS - radius;
    return Math.min(maxX, Math.max(minX, x));
  }

  private pickNextTier(): number {
    const idx = this.generatedCount;
    this.generatedCount += 1;

    // First 2 drops are always tiers 0 or 1 for a welcoming start.
    if (idx < 2) {
      return this.rng() < 0.55 ? 0 : 1;
    }

    let roll = this.rng() * DROP_WEIGHT_SUM;
    for (let tier = 0; tier <= DROP_MAX_TIER; tier += 1) {
      roll -= DROP_WEIGHTS[tier];
      if (roll < 0) return tier;
    }
    return DROP_MAX_TIER;
  }

  private spawnFruit(
    tier: number,
    x: number,
    y: number,
    fromMerge: boolean,
  ): FruitRecord {
    const info = FRUIT_TIERS[tier];
    const density = 0.001 + tier * 0.00018;

    const body = Matter.Bodies.circle(x, y, info.radius, {
      label: FRUIT_LABEL,
      restitution: 0.22,
      friction: 0.35,
      frictionStatic: 0.5,
      frictionAir: 0.008,
      density,
      slop: 0.05,
    });

    Matter.Composite.add(this.world, body);

    const record: FruitRecord = {
      id: body.id,
      tier,
      body,
      ageMs: 0,
      graceMs: fromMerge ? MERGE_GRACE_MS : DROP_GRACE_MS,
      hasLanded: fromMerge,
      settledMs: 0,
      spawnAnimMs: fromMerge ? 0 : SPAWN_SCALE_DURATION_MS,
      spawnScale: fromMerge ? SPAWN_SCALE_START : 1,
      isDanger: false,
    };

    this.fruits.set(body.id, record);
    return record;
  }

  private onCollision(
    event: Matter.IEventCollision<Matter.Engine>,
    isStart: boolean,
  ): void {
    if (this.status !== 'playing' || this.destroyed) return;

    for (let i = 0; i < event.pairs.length; i += 1) {
      const pair = event.pairs[i];
      const { bodyA, bodyB } = pair;
      const fruitA = this.fruits.get(bodyA.id);
      const fruitB = this.fruits.get(bodyB.id);

      if (isStart) {
        if (fruitA && (fruitB || bodyB.label === FLOOR_LABEL)) {
          fruitA.hasLanded = true;
        }
        if (fruitB && (fruitA || bodyA.label === FLOOR_LABEL)) {
          fruitB.hasLanded = true;
        }
      }

      if (fruitA && fruitB && fruitA.tier === fruitB.tier) {
        this.pendingMerges.push({ idA: fruitA.id, idB: fruitB.id });
      }
    }
  }

  private fixedUpdate(dt: number): void {
    let stateDirty = false;

    if (this.cooldownRemainingMs > 0) {
      const wasCooling = this.cooldownRemainingMs > 0;
      this.cooldownRemainingMs = Math.max(0, this.cooldownRemainingMs - dt);
      if (wasCooling && this.cooldownRemainingMs === 0) {
        stateDirty = true;
      }
    }

    if (this.comboTimerMs > 0) {
      this.comboTimerMs = Math.max(0, this.comboTimerMs - dt);
      if (this.comboTimerMs === 0) {
        this.comboCount = 0;
      }
    }

    if (this.status === 'playing') {
      Matter.Engine.update(this.engine, dt);
      const mergedCount = this.processPendingMerges();
      if (this.destroyed) return;
      if (mergedCount > 0) {
        stateDirty = false; // processPendingMerges already emitted state changes
      }
    }

    const prevDangerWarning = this.dangerWarning;
    const prevStatus = this.status;
    this.updateFruitsAndDanger(dt);

    if (this.status === 'gameover' && prevStatus !== 'gameover') {
      const snapshot = this.getSnapshot();
      this.callbacks.onGameOver?.(snapshot);
      this.callbacks.onStateChange?.(snapshot);
      return;
    }

    if (stateDirty || this.dangerWarning !== prevDangerWarning) {
      this.emitStateChange();
    }
  }

  private processPendingMerges(): number {
    if (this.pendingMerges.length === 0) return 0;

    const consumedIds = new Set<number>();
    const pairs = this.pendingMerges.splice(0, this.pendingMerges.length);
    let mergedCount = 0;

    for (let i = 0; i < pairs.length; i += 1) {
      const { idA, idB } = pairs[i];
      if (idA === idB || consumedIds.has(idA) || consumedIds.has(idB)) {
        continue;
      }

      const fruitA = this.fruits.get(idA);
      const fruitB = this.fruits.get(idB);
      if (!fruitA || !fruitB || fruitA.tier !== fruitB.tier) {
        continue;
      }

      consumedIds.add(idA);
      consumedIds.add(idB);

      const tier = fruitA.tier;
      const midX = (fruitA.body.position.x + fruitB.body.position.x) * 0.5;
      const midY = (fruitA.body.position.y + fruitB.body.position.y) * 0.5;

      Matter.Composite.remove(this.world, [fruitA.body, fruitB.body]);
      this.fruits.delete(idA);
      this.fruits.delete(idB);

      if (this.comboTimerMs > 0) {
        this.comboCount += 1;
      } else {
        this.comboCount = 1;
      }
      this.comboTimerMs = COMBO_WINDOW_MS;

      const isSuperMerge = tier >= MAX_FRUIT_TIER;
      const newTier = isSuperMerge ? MAX_FRUIT_TIER + 1 : tier + 1;
      const baseScore = isSuperMerge
        ? SUPER_MERGE_BASE_SCORE
        : FRUIT_TIERS[newTier].score;
      const comboBonus =
        this.comboCount > 1
          ? Math.round(baseScore * 0.25 * (this.comboCount - 1))
          : 0;
      const scoreAwarded = baseScore + comboBonus;

      this.score += scoreAwarded;
      if (this.score > this.bestScore) {
        this.bestScore = this.score;
      }
      this.mergeCount += 1;

      let spawnX = midX;
      let spawnY = midY;
      let isFirstWatermelon = false;

      if (!isSuperMerge) {
        const newRadius = FRUIT_TIERS[newTier].radius;
        spawnX = Math.min(
          WORLD_WIDTH - WALL_THICKNESS - newRadius,
          Math.max(WALL_THICKNESS + newRadius, midX),
        );
        spawnY = Math.min(WORLD_HEIGHT - WALL_THICKNESS - newRadius, midY);

        const spawned = this.spawnFruit(newTier, spawnX, spawnY, true);
        if (newTier > this.highestTier) {
          this.highestTier = newTier;
        }
        if (newTier === MAX_FRUIT_TIER) {
          this.watermelonCount += 1;
          isFirstWatermelon = this.watermelonCount === 1;
        }

        this.applyRadialNudge(
          spawnX,
          spawnY,
          newRadius * 2.4,
          2.6,
          spawned.id,
        );
      } else {
        spawnX = Math.min(
          WORLD_WIDTH - WALL_THICKNESS,
          Math.max(WALL_THICKNESS, midX),
        );
        spawnY = Math.min(WORLD_HEIGHT - WALL_THICKNESS, midY);
        this.applyRadialNudge(spawnX, spawnY, 280, 5.2, -1);
      }

      const mergeEvent: MergeEvent = {
        x: spawnX,
        y: spawnY,
        newTier,
        scoreAwarded,
        comboCount: this.comboCount,
        isFirstWatermelon,
      };

      mergedCount += 1;
      this.callbacks.onMerge?.(mergeEvent);
      this.emitStateChange();
      if (this.destroyed || this.status !== 'playing') {
        break;
      }
    }

    return mergedCount;
  }

  private applyRadialNudge(
    cx: number,
    cy: number,
    effectRadius: number,
    maxSpeed: number,
    excludeId: number,
  ): void {
    const maxFruitSpeed = 12;

    for (const record of this.fruits.values()) {
      if (record.id === excludeId) continue;

      const dx = record.body.position.x - cx;
      const dy = record.body.position.y - cy;
      const dist = Math.hypot(dx, dy);
      const otherRadius = FRUIT_TIERS[record.tier].radius;
      const threshold = effectRadius + otherRadius;

      if (dist >= threshold) continue;

      const falloff = 1 - dist / threshold;
      const speedAdd = maxSpeed * falloff;

      let nx = 0;
      let ny = -1;
      if (dist > 1e-3) {
        nx = dx / dist;
        ny = dy / dist;
      } else {
        const angle = this.rng() * Math.PI * 2;
        nx = Math.cos(angle);
        ny = Math.sin(angle);
      }

      const vx = record.body.velocity.x + nx * speedAdd;
      const vy = record.body.velocity.y + ny * speedAdd;
      const speed = Math.hypot(vx, vy);
      if (speed > maxFruitSpeed) {
        const scale = maxFruitSpeed / speed;
        Matter.Body.setVelocity(record.body, {
          x: vx * scale,
          y: vy * scale,
        });
      } else {
        Matter.Body.setVelocity(record.body, { x: vx, y: vy });
      }
    }
  }

  private updateFruitsAndDanger(dt: number): void {
    let anyDanger = false;
    let anyWarning = false;

    for (const record of this.fruits.values()) {
      record.ageMs += dt;

      if (record.spawnAnimMs < SPAWN_SCALE_DURATION_MS) {
        record.spawnAnimMs = Math.min(
          SPAWN_SCALE_DURATION_MS,
          record.spawnAnimMs + dt,
        );
        const progress = record.spawnAnimMs / SPAWN_SCALE_DURATION_MS;
        const eased = 1 - (1 - progress) ** 3;
        record.spawnScale = SPAWN_SCALE_START + (1 - SPAWN_SCALE_START) * eased;
      } else {
        record.spawnScale = 1;
      }

      if (this.status !== 'playing') {
        continue;
      }

      const speed = Math.hypot(
        record.body.velocity.x,
        record.body.velocity.y,
      );
      if (
        record.hasLanded &&
        speed < SETTLED_SPEED_THRESHOLD &&
        Math.abs(record.body.angularVelocity) < SETTLED_ANGULAR_THRESHOLD
      ) {
        record.settledMs += dt;
      } else {
        record.settledMs = 0;
      }

      const pastGrace =
        record.ageMs >= record.graceMs ||
        (record.hasLanded && record.settledMs >= SETTLED_HOLD_MS);

      const topY = record.body.position.y - FRUIT_TIERS[record.tier].radius;

      if (pastGrace && topY < DANGER_LINE_Y) {
        record.isDanger = true;
        anyDanger = true;
        anyWarning = true;
      } else {
        record.isDanger = false;
        if (pastGrace && topY < DANGER_LINE_Y + DANGER_WARNING_MARGIN) {
          anyWarning = true;
        }
      }
    }

    this.dangerWarning = anyWarning;

    if (this.status !== 'playing') return;

    if (anyDanger) {
      this.dangerElapsedMs = Math.min(
        DANGER_DURATION_MS,
        this.dangerElapsedMs + dt,
      );
      if (this.dangerElapsedMs >= DANGER_DURATION_MS) {
        this.status = 'gameover';
      }
    } else if (this.dangerElapsedMs > 0) {
      this.dangerElapsedMs = Math.max(
        0,
        this.dangerElapsedMs - dt * DANGER_DECAY_RATE,
      );
    }
  }

  private emitStateChange(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }
}
