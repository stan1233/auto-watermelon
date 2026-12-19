'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WatermelonAIController } from '@/game/ai';
import { WORLD_HEIGHT, WORLD_WIDTH } from '@/game/constants';
import { EffectsManager } from '@/game/effects';
import { WatermelonEngine } from '@/game/physics';
import { renderGameScene } from '@/game/renderer';
import { RL_FEATURE_DIM } from '@/game/rlFeatures';
import { TRAINED_RL_MODEL } from '@/game/rlWeights';
import type {
  AiOverlayState,
  AiPolicyMode,
  GameSnapshot,
  GameStatus,
  MergeEvent,
} from '@/game/types';
import { EvolutionChain } from './EvolutionChain';
import { GameOverModal } from './GameOverModal';
import { HeaderBar } from './HeaderBar';

const BEST_SCORE_STORAGE_KEY = 'watermelon_best_score';
const KEYBOARD_MOVE_SPEED = 270; // logical px per second
const KEYBOARD_TAP_NUDGE = 6; // logical px on initial press
const HAS_RL_MODEL =
  TRAINED_RL_MODEL !== null &&
  Array.isArray(TRAINED_RL_MODEL.dims) &&
  TRAINED_RL_MODEL.dims[0] === RL_FEATURE_DIM;
const DEFAULT_AI_MODE: AiPolicyMode = HAS_RL_MODEL ? 'rl' : 'heuristic';
const RL_META = TRAINED_RL_MODEL?.meta;
const RL_BUTTON_TOOLTIP = HAS_RL_MODEL
  ? RL_META
    ? `RL 价值网络（已训练 ${RL_META.trainedEpisodes} 局 · 均分 ${Math.round(RL_META.valAvgScore)} · 最高 ${Math.round(RL_META.valMaxScore)} · 大西瓜 ${Math.round((RL_META.valWatermelonRate ?? 0) * 100)}%）`
    : 'RL 价值网络模型'
  : '请先运行 npm run train:rl 训练权重';

interface UiState {
  status: GameStatus;
  score: number;
  bestScore: number;
  nextTier: number;
  highestTier: number;
  watermelonCount: number;
  mergeCount: number;
  dangerWarning: boolean;
  isNewRecord: boolean;
}

interface ToastState {
  id: number;
  title: string;
  subtitle: string;
  superBurst: boolean;
}

function readBestScore(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeBestScore(value: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(Math.floor(value)));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const INITIAL_UI_STATE: UiState = {
  status: 'playing',
  score: 0,
  bestScore: 0,
  nextTier: 0,
  highestTier: 0,
  watermelonCount: 0,
  mergeCount: 0,
  dangerWarning: false,
  isNewRecord: false,
};

export function WatermelonGame() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WatermelonEngine | null>(null);
  const effectsRef = useRef<EffectsManager | null>(null);
  const aiRef = useRef<WatermelonAIController | null>(null);
  const aiEnabledRef = useRef<boolean>(false);
  const aiSpeedRef = useRef<1 | 2>(2);
  const aiModeRef = useRef<AiPolicyMode>(DEFAULT_AI_MODE);
  const lastAiStatsPushRef = useRef<number>(0);
  const lastAiStatsRef = useRef<{ dropsPerSec: number; lastSearchMs: number }>({
    dropsPerSec: 0,
    lastSearchMs: 0,
  });
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);
  const dprRef = useRef<number>(1);
  const keysDownRef = useRef<Set<string>>(new Set());
  const activePointerIdRef = useRef<number | null>(null);
  const bestAtStartRef = useRef<number>(0);
  const lastPersistedBestRef = useRef<number>(0);
  const lastUiRef = useRef<UiState>(INITIAL_UI_STATE);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef<number>(0);

  const [uiState, setUiState] = useState<UiState>(INITIAL_UI_STATE);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [aiEnabled, setAiEnabled] = useState<boolean>(false);
  const [aiSpeed, setAiSpeed] = useState<1 | 2>(2);
  const [aiMode, setAiMode] = useState<AiPolicyMode>(DEFAULT_AI_MODE);
  const [aiStats, setAiStats] = useState<{
    dropsPerSec: number;
    lastSearchMs: number;
  }>({ dropsPerSec: 0, lastSearchMs: 0 });

  const resetAiStats = useCallback(() => {
    lastAiStatsPushRef.current = 0;
    const zero = { dropsPerSec: 0, lastSearchMs: 0 };
    lastAiStatsRef.current = zero;
    setAiStats(zero);
  }, []);

  const handleToggleAi = useCallback(() => {
    const next = !aiEnabledRef.current;
    aiEnabledRef.current = next;
    setAiEnabled(next);
    keysDownRef.current.clear();
    activePointerIdRef.current = null;
    if (!next) {
      aiRef.current?.reset();
      resetAiStats();
    } else {
      aiRef.current?.reset();
      lastAiStatsPushRef.current = 0;
    }
  }, [resetAiStats]);

  const handleSpeedChange = useCallback((speed: 1 | 2) => {
    aiSpeedRef.current = speed;
    setAiSpeed(speed);
  }, []);

  const handleModeChange = useCallback(
    (mode: AiPolicyMode) => {
      if (mode === 'rl' && !HAS_RL_MODEL) return;
      if (aiModeRef.current === mode) return;
      aiModeRef.current = mode;
      setAiMode(mode);
      aiRef.current?.setMode(mode);
      resetAiStats();
    },
    [resetAiStats]
  );

  const showToast = useCallback(
    (title: string, subtitle: string, superBurst: boolean) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastIdRef.current += 1;
      setToast({
        id: toastIdRef.current,
        title,
        subtitle,
        superBurst,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 2450);
    },
    []
  );

  const syncUiFromSnapshot = useCallback((snapshot: GameSnapshot) => {
    if (snapshot.bestScore > lastPersistedBestRef.current) {
      lastPersistedBestRef.current = snapshot.bestScore;
      writeBestScore(snapshot.bestScore);
    }

    const isNewRecord =
      snapshot.score > 0 && snapshot.score > bestAtStartRef.current;

    const prev = lastUiRef.current;
    if (
      prev.status === snapshot.status &&
      prev.score === snapshot.score &&
      prev.bestScore === snapshot.bestScore &&
      prev.nextTier === snapshot.nextTier &&
      prev.highestTier === snapshot.highestTier &&
      prev.watermelonCount === snapshot.watermelonCount &&
      prev.mergeCount === snapshot.mergeCount &&
      prev.dangerWarning === snapshot.dangerWarning &&
      prev.isNewRecord === isNewRecord
    ) {
      return;
    }

    const next: UiState = {
      status: snapshot.status,
      score: snapshot.score,
      bestScore: snapshot.bestScore,
      nextTier: snapshot.nextTier,
      highestTier: snapshot.highestTier,
      watermelonCount: snapshot.watermelonCount,
      mergeCount: snapshot.mergeCount,
      dangerWarning: snapshot.dangerWarning,
      isNewRecord,
    };
    lastUiRef.current = next;
    setUiState(next);
  }, []);

  const handleMerge = useCallback(
    (event: MergeEvent) => {
      effectsRef.current?.spawnMergeBurst(event);
      if (event.newTier === 11) {
        showToast(
          '双瓜合璧！超级大西瓜！',
          `+${event.scoreAwarded} 分`,
          true
        );
      } else if (event.isFirstWatermelon) {
        showToast(
          '大西瓜达成！',
          `恭喜合成首个大西瓜 · +${event.scoreAwarded}`,
          false
        );
      } else if (event.newTier === 10) {
        showToast(
          '又一个大西瓜！',
          `太厉害了 · +${event.scoreAwarded}`,
          false
        );
      }
    },
    [showToast]
  );

  const handleRestart = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
    activePointerIdRef.current = null;
    effectsRef.current?.clear();
    aiRef.current?.reset();
    resetAiStats();
    engine.reset();
    const snap = engine.getSnapshot();
    bestAtStartRef.current = snap.bestScore;
    syncUiFromSnapshot(snap);
  }, [resetAiStats, syncUiFromSnapshot]);

  const mapClientXToWorld = useCallback((clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return WORLD_WIDTH / 2;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return WORLD_WIDTH / 2;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(WORLD_WIDTH, ratio * WORLD_WIDTH));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const initialBest = readBestScore();
    bestAtStartRef.current = initialBest;
    lastPersistedBestRef.current = initialBest;

    const effects = new EffectsManager();
    effectsRef.current = effects;

    const ai = new WatermelonAIController(aiModeRef.current);
    aiRef.current = ai;
    if (!ai.hasRlModel() && aiModeRef.current === 'rl') {
      aiModeRef.current = 'heuristic';
      setAiMode('heuristic');
    }

    const engine = new WatermelonEngine(initialBest, {
      onMerge: handleMerge,
      onGameOver: (snapshot) => {
        syncUiFromSnapshot(snapshot);
      },
      onStateChange: (snapshot) => {
        syncUiFromSnapshot(snapshot);
      },
    });
    engineRef.current = engine;

    const resizeCanvas = () => {
      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
      dprRef.current = dpr;
      const targetW = Math.round(WORLD_WIDTH * dpr);
      const targetH = Math.round(WORLD_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    syncUiFromSnapshot(engine.getSnapshot());
    lastTimeRef.current = null;

    const tick = (timeMs: number) => {
      const prevTime = lastTimeRef.current;
      const rawDelta = prevTime === null ? 16.67 : timeMs - prevTime;
      lastTimeRef.current = timeMs;
      const deltaMs = Math.max(0, Math.min(rawDelta, 100));

      // Smooth held keyboard movement (disabled while AI autopilot is active)
      const keys = keysDownRef.current;
      const snapshotBefore = engine.getSnapshot();
      const isPlaying = snapshotBefore.status === 'playing';
      const isAiActive = aiEnabledRef.current && isPlaying;
      if (isPlaying && !aiEnabledRef.current && keys.size > 0) {
        let dir = 0;
        if (keys.has('ArrowLeft') || keys.has('a') || keys.has('A')) dir -= 1;
        if (keys.has('ArrowRight') || keys.has('d') || keys.has('D')) dir += 1;
        if (dir !== 0) {
          engine.moveDropperBy(dir * KEYBOARD_MOVE_SPEED * (deltaMs / 1000));
        }
      }

      const effectiveSpeed = isAiActive ? aiSpeedRef.current : 1;
      const scaledDelta = deltaMs * effectiveSpeed;
      let remaining = scaledDelta;
      while (remaining > 0.001) {
        const chunk = Math.min(remaining, 40);
        engine.step(chunk);
        remaining -= chunk;
        if (engine.getSnapshot().status === 'gameover') {
          break;
        }
      }
      effects.update(scaledDelta);

      let aiOverlay: AiOverlayState | undefined;
      if (aiEnabledRef.current && engine.getSnapshot().status === 'playing') {
        const telemetry = ai.tick(engine, deltaMs, effectiveSpeed, 4.5);
        aiOverlay = {
          active: true,
          targetX: telemetry.targetX,
          searching: telemetry.phase === 'searching',
          mode: aiModeRef.current,
        };

        if (timeMs - lastAiStatsPushRef.current >= 250) {
          lastAiStatsPushRef.current = timeMs;
          const roundedRate = Math.round(telemetry.dropsPerSec * 10) / 10;
          const roundedMs = Math.round(telemetry.lastSearchMs);
          const prevStats = lastAiStatsRef.current;
          if (
            prevStats.dropsPerSec !== roundedRate ||
            prevStats.lastSearchMs !== roundedMs
          ) {
            const nextStats = {
              dropsPerSec: roundedRate,
              lastSearchMs: roundedMs,
            };
            lastAiStatsRef.current = nextStats;
            setAiStats(nextStats);
          }
        }
      }

      const dpr = dprRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderGameScene(ctx, engine.getSnapshot(), effects, timeMs, aiOverlay);

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      window.removeEventListener('resize', resizeCanvas);
      ai.reset();
      aiRef.current = null;
      engine.destroy();
      engineRef.current = null;
      effects.clear();
      effectsRef.current = null;
    };
  }, [handleMerge, syncUiFromSnapshot]);

  // Keyboard controls
  useEffect(() => {
    const isInteractiveTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const isButtonTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(target.closest('button, a, [role="button"]'));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isInteractiveTarget(e.target)) return;
      const engine = engineRef.current;
      if (!engine) return;

      const key = e.key;
      if (key === 'r' || key === 'R') {
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          handleRestart();
        }
        return;
      }

      if (key === 'i' || key === 'I') {
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          handleToggleAi();
        }
        return;
      }

      const isPlaying = lastUiRef.current.status === 'playing';
      if (!isPlaying || aiEnabledRef.current) return;

      if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
        e.preventDefault();
        keysDownRef.current.add(key);
        if (!e.repeat) {
          engine.moveDropperBy(-KEYBOARD_TAP_NUDGE);
        }
        return;
      }

      if (key === 'ArrowRight' || key === 'd' || key === 'D') {
        e.preventDefault();
        keysDownRef.current.add(key);
        if (!e.repeat) {
          engine.moveDropperBy(KEYBOARD_TAP_NUDGE);
        }
        return;
      }

      if (key === ' ' || key === 'ArrowDown' || key === 'Enter') {
        if (isButtonTarget(e.target) && (key === ' ' || key === 'Enter')) {
          return;
        }
        e.preventDefault();
        if (!e.repeat) {
          engine.drop();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysDownRef.current.delete(e.key);
    };

    const onBlur = () => {
      keysDownRef.current.clear();
      activePointerIdRef.current = null;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [handleRestart, handleToggleAi]);

  // Unified pointer handlers (mouse hover + click, touch drag + release)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (!engine || aiEnabledRef.current || lastUiRef.current.status !== 'playing') {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    activePointerIdRef.current = e.pointerId;
    engine.setDropperX(mapClientXToWorld(e.clientX));
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (!engine || aiEnabledRef.current || lastUiRef.current.status !== 'playing') {
      return;
    }
    if (
      activePointerIdRef.current !== null &&
      activePointerIdRef.current !== e.pointerId
    ) {
      return;
    }
    engine.setDropperX(mapClientXToWorld(e.clientX));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (!engine || aiEnabledRef.current || lastUiRef.current.status !== 'playing') {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    engine.setDropperX(mapClientXToWorld(e.clientX));
    engine.drop();
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      activePointerIdRef.current = null;
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
  };

  return (
    <main className="flex min-h-[100dvh] w-full flex-col items-center justify-center px-3 py-2 sm:px-4 sm:py-3">
      <div className="flex w-full max-w-[440px] flex-col items-center gap-2 sm:gap-2.5 lg:max-w-[610px]">
        {/* Header Bar */}
        <HeaderBar
          score={uiState.score}
          bestScore={uiState.bestScore}
          nextTier={uiState.nextTier}
          dangerWarning={uiState.dangerWarning}
          onRestart={handleRestart}
        />

        {/* Game Play Area + Evolution Chain */}
        <div className="flex w-full flex-col items-center justify-center gap-2 lg:flex-row lg:items-stretch lg:gap-3.5">
          {/* Playfield Card */}
          <div className="flex w-full flex-col items-center lg:w-auto">
            <div
              className={`relative aspect-[420/620] w-[min(100%,420px,calc((100dvh-328px)*420/620))] overflow-hidden rounded-[22px] border-[3px] bg-[#FFF9ED] transition-all duration-200 sm:w-[min(100%,420px,calc((100dvh-286px)*420/620))] lg:w-[min(420px,calc((100dvh-204px)*420/620))] ${
                uiState.dangerWarning
                  ? 'border-rose-400 shadow-[0_14px_34px_-12px_rgba(244,63,94,0.42),0_0_0_3px_rgba(251,113,133,0.22)]'
                  : aiEnabled
                    ? aiMode === 'rl'
                      ? 'border-fuchsia-300/90 shadow-[0_16px_38px_-14px_rgba(168,85,247,0.34),0_0_0_2px_rgba(232,121,249,0.2)]'
                      : 'border-indigo-300/90 shadow-[0_16px_38px_-14px_rgba(79,70,229,0.28),0_0_0_2px_rgba(129,140,248,0.18)]'
                    : 'border-amber-300/85 shadow-[0_16px_38px_-14px_rgba(146,64,14,0.32),inset_0_1px_0_rgba(255,255,255,0.8)]'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={WORLD_WIDTH}
                height={WORLD_HEIGHT}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onContextMenu={handleContextMenu}
                aria-label="合成大西瓜游戏画布"
                style={{ touchAction: 'none' }}
                className={`block h-full w-full select-none touch-none ${
                  aiEnabled ? 'cursor-default' : 'cursor-crosshair'
                }`}
              />

              {/* Celebratory Big Watermelon Toast */}
              {toast && (
                <div
                  key={toast.id}
                  role="status"
                  aria-live="polite"
                  className={`animate-toast-float pointer-events-none absolute left-1/2 top-4 z-20 flex w-[84%] max-w-[290px] flex-col items-center rounded-2xl border px-4 py-2 text-center shadow-lg backdrop-blur-md ${
                    toast.superBurst
                      ? 'border-amber-300 bg-gradient-to-r from-rose-500/95 via-amber-400/95 to-emerald-500/95 text-white'
                      : 'border-emerald-300/90 bg-gradient-to-r from-emerald-500/95 to-lime-500/95 text-white'
                  }`}
                >
                  <span className="text-sm font-black tracking-wide drop-shadow-sm">
                    {toast.title}
                  </span>
                  <span className="mt-0.5 text-[11px] font-bold text-white/95">
                    {toast.subtitle}
                  </span>
                </div>
              )}
            </div>

            {/* AI Autopilot Control Bar */}
            <div className="mt-1.5 flex w-full max-w-[420px] flex-col gap-1 rounded-xl border border-amber-200/80 bg-[#FFFBF2]/90 px-2 py-1.5 shadow-[0_4px_14px_-8px_rgba(146,64,14,0.22)] backdrop-blur-md">
              {/* Row 1: Toggle + Policy Mode Switcher */}
              <div className="flex w-full items-center justify-between gap-1.5">
                <button
                  type="button"
                  data-testid="ai-toggle"
                  onClick={handleToggleAi}
                  className={`flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-extrabold transition-all duration-150 active:scale-[0.97] ${
                    aiEnabled
                      ? aiMode === 'rl'
                        ? 'border-purple-600/20 bg-gradient-to-r from-purple-500 via-fuchsia-500 to-pink-500 text-white shadow-[0_2px_10px_-2px_rgba(168,85,247,0.55)] hover:from-purple-400 hover:via-fuchsia-400 hover:to-pink-400'
                        : 'border-indigo-600/20 bg-gradient-to-r from-indigo-500 to-violet-500 text-white shadow-[0_2px_10px_-2px_rgba(99,102,241,0.55)] hover:from-indigo-400 hover:to-violet-400'
                      : aiMode === 'rl'
                        ? 'border-purple-200/90 bg-gradient-to-b from-purple-50 to-fuchsia-100/80 text-purple-800 hover:from-purple-100 hover:to-fuchsia-100'
                        : 'border-indigo-200/90 bg-gradient-to-b from-indigo-50 to-violet-100/80 text-indigo-800 hover:from-indigo-100 hover:to-violet-100'
                  }`}
                >
                  {aiEnabled ? (
                    <span
                      aria-hidden="true"
                      className="inline-block h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(110,231,183,0.9)] animate-pulse"
                    />
                  ) : (
                    <svg
                      viewBox="0 0 16 16"
                      className={`h-3.5 w-3.5 shrink-0 ${
                        aiMode === 'rl' ? 'fill-purple-500' : 'fill-indigo-500'
                      }`}
                      aria-hidden="true"
                    >
                      <path d="M8 1.2l1.25 3.65L12.9 6.1 9.25 7.35 8 11l-1.25-3.65L3.1 6.1l3.65-1.25L8 1.2z" />
                      <path d="M12.6 9.8l.55 1.55 1.55.55-1.55.55-.55 1.55-.55-1.55-1.55-.55 1.55-.55.55-1.55z" />
                    </svg>
                  )}
                  <span>{aiEnabled ? '停止 AI' : 'AI 代打'}</span>
                </button>

                <div
                  role="group"
                  aria-label="AI 策略模式"
                  className="flex h-7 shrink-0 items-center rounded-lg border border-amber-200/80 bg-amber-50/90 p-0.5"
                >
                  <button
                    type="button"
                    data-testid="ai-mode-heuristic"
                    onClick={() => handleModeChange('heuristic')}
                    aria-pressed={aiMode === 'heuristic'}
                    className={`h-full cursor-pointer whitespace-nowrap rounded-md px-2 text-[11px] font-bold transition-all duration-150 ${
                      aiMode === 'heuristic'
                        ? 'bg-gradient-to-r from-indigo-500 to-violet-500 text-white shadow-sm'
                        : 'text-amber-700/80 hover:text-amber-950'
                    }`}
                  >
                    启发式
                  </button>
                  <button
                    type="button"
                    data-testid="ai-mode-rl"
                    disabled={!HAS_RL_MODEL}
                    onClick={() => handleModeChange('rl')}
                    aria-pressed={aiMode === 'rl'}
                    title={RL_BUTTON_TOOLTIP}
                    className={`h-full whitespace-nowrap rounded-md px-2 text-[11px] font-bold transition-all duration-150 ${
                      !HAS_RL_MODEL
                        ? 'cursor-not-allowed text-stone-400 opacity-60'
                        : aiMode === 'rl'
                          ? 'cursor-pointer bg-gradient-to-r from-purple-500 to-pink-500 text-white shadow-sm'
                          : 'cursor-pointer text-amber-700/80 hover:text-purple-900'
                    }`}
                  >
                    RL 模型
                  </button>
                </div>
              </div>

              {/* Row 2: Speed Toggle + Live Telemetry Pill */}
              <div className="flex w-full items-center justify-between gap-1.5">
                <div
                  role="group"
                  aria-label="AI 速度倍率"
                  className="flex h-6 shrink-0 items-center rounded-lg border border-amber-200/80 bg-amber-50/90 p-0.5"
                >
                  <button
                    type="button"
                    data-testid="ai-speed-1"
                    onClick={() => handleSpeedChange(1)}
                    aria-pressed={aiSpeed === 1}
                    className={`h-full cursor-pointer whitespace-nowrap rounded-md px-2 text-[10px] font-bold transition-all duration-150 ${
                      aiSpeed === 1
                        ? 'bg-white text-amber-950 shadow-sm ring-1 ring-amber-200/90'
                        : 'text-amber-700/75 hover:text-amber-900'
                    }`}
                  >
                    1×
                  </button>
                  <button
                    type="button"
                    data-testid="ai-speed-2"
                    onClick={() => handleSpeedChange(2)}
                    aria-pressed={aiSpeed === 2}
                    title="2× 倍速（约 4+ 次/秒，规则不变）"
                    className={`h-full cursor-pointer whitespace-nowrap rounded-md px-2 text-[10px] font-bold transition-all duration-150 ${
                      aiSpeed === 2
                        ? aiMode === 'rl'
                          ? 'bg-gradient-to-r from-purple-500/90 to-fuchsia-500/90 text-white shadow-sm'
                          : 'bg-gradient-to-r from-indigo-500/90 to-violet-500/90 text-white shadow-sm'
                        : 'text-amber-700/75 hover:text-amber-900'
                    }`}
                  >
                    2× 极速
                  </button>
                </div>

                {aiEnabled ? (
                  <span
                    data-testid="ai-rate"
                    className={`inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full border px-2 tabular-nums text-[10px] font-extrabold ${
                      aiMode === 'rl'
                        ? 'border-fuchsia-200/85 bg-fuchsia-50/90 text-purple-800'
                        : 'border-indigo-200/80 bg-indigo-50/90 text-indigo-800'
                    }`}
                  >
                    {aiStats.dropsPerSec > 0
                      ? `${aiStats.dropsPerSec.toFixed(1)} 次/秒 · ${aiStats.lastSearchMs}ms`
                      : '计算中…'}
                  </span>
                ) : (
                  <span className="shrink-0 whitespace-nowrap pr-1 text-[10px] font-semibold text-amber-700/60">
                    {aiMode === 'rl' ? 'RL 价值网络' : '物理前瞻启发式'}
                  </span>
                )}
              </div>
            </div>

            {/* Subtle Control Hint */}
            <p className="mt-1 select-none whitespace-nowrap text-center text-[10px] font-medium tracking-wide text-amber-800/70 sm:text-[11px]">
              {aiEnabled
                ? aiMode === 'rl'
                  ? 'RL 价值网络代打中（规则不变）· I 暂停 · R 重开'
                  : '物理前瞻启发式代打中（规则不变）· I 暂停 · R 重开'
                : '移动瞄准 · 点击/空格投放 · ←/→ 微调 · I 开启AI · R 重开'}
            </p>
          </div>

          {/* Evolution Chain Sidebar / Mobile Strip */}
          <EvolutionChain highestTier={uiState.highestTier} />
        </div>
      </div>

      {/* Game Over Glassmorphic Modal */}
      <GameOverModal
        open={uiState.status === 'gameover'}
        score={uiState.score}
        bestScore={uiState.bestScore}
        isNewRecord={uiState.isNewRecord}
        highestTier={uiState.highestTier}
        watermelonCount={uiState.watermelonCount}
        mergeCount={uiState.mergeCount}
        onRestart={handleRestart}
      />
    </main>
  );
}

export default WatermelonGame;
