'use client';

import { useEffect, useState } from 'react';
import { FRUIT_TIERS } from '@/game/constants';
import { renderFruitIconToDataUrl } from '@/game/fruitArt';

export interface GameOverModalProps {
  open: boolean;
  score: number;
  bestScore: number;
  isNewRecord: boolean;
  highestTier: number;
  watermelonCount: number;
  mergeCount: number;
  onRestart: () => void;
}

export function GameOverModal({
  open,
  score,
  bestScore,
  isNewRecord,
  highestTier,
  watermelonCount,
  mergeCount,
  onRestart,
}: GameOverModalProps) {
  const safeTier = Math.max(
    0,
    Math.min(FRUIT_TIERS.length - 1, highestTier)
  );
  const highestFruit = FRUIT_TIERS[safeTier];
  const [fruitIcon, setFruitIcon] = useState<string>('');
  const showNewRecord = score > 0 && score >= bestScore && isNewRecord;

  useEffect(() => {
    if (!open) return;
    setFruitIcon(renderFruitIconToDataUrl(safeTier, 72));
  }, [open, safeTier]);

  if (!open) return null;

  const subtitle = showNewRecord
    ? '太棒了，刷新了最高纪录！'
    : watermelonCount > 0
      ? `收获了 ${watermelonCount} 个大西瓜！`
      : '再接再厉，大西瓜就在眼前！';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gameover-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-amber-950/35 p-4 backdrop-blur-sm"
    >
      <div className="animate-modal-pop relative w-full max-w-[340px] overflow-hidden rounded-3xl border border-amber-200/90 bg-[#FFFDF8]/95 p-6 text-center shadow-[0_24px_64px_-16px_rgba(120,53,15,0.42)]">
        {/* Soft decorative pastel glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 left-1/2 h-36 w-56 -translate-x-1/2 rounded-full bg-gradient-to-b from-rose-200/45 via-amber-200/35 to-transparent blur-2xl"
        />

        <div className="relative">
          {/* Highest Fruit Emblem */}
          <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full border-2 border-amber-200/90 bg-gradient-to-br from-amber-50 via-white to-lime-50 shadow-inner">
            {fruitIcon ? (
              <img
                src={fruitIcon}
                alt={highestFruit.name}
                width={64}
                height={64}
                draggable={false}
                className="h-16 w-16 pointer-events-none select-none object-contain drop-shadow-sm"
              />
            ) : (
              <span
                aria-hidden="true"
                className="inline-block h-12 w-12 rounded-full"
                style={{
                  background: `radial-gradient(circle at 32% 30%, ${highestFruit.secondaryColor}, ${highestFruit.primaryColor})`,
                }}
              />
            )}
          </div>

          <h2
            id="gameover-title"
            className="text-2xl font-black tracking-tight text-amber-950"
          >
            游戏结束
          </h2>
          <p className="mt-1 text-xs font-medium text-amber-800/80">
            {subtitle}
          </p>

          {/* Primary Score Showcase */}
          <div className="mt-4 rounded-2xl border border-amber-200/80 bg-gradient-to-b from-amber-50/90 to-orange-50/60 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-800/80">
                最终得分
              </span>
              {showNewRecord && (
                <span className="animate-pulse rounded-full bg-gradient-to-r from-rose-500 to-orange-400 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                  新纪录!
                </span>
              )}
            </div>
            <div className="mt-0.5 text-left tabular-nums text-4xl font-black tracking-tight text-amber-950">
              {score}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-amber-200/70 pt-2 text-xs">
              <span className="font-medium text-amber-800/75">最高纪录</span>
              <span className="tabular-nums font-extrabold text-orange-800">
                {bestScore}
              </span>
            </div>
          </div>

          {/* Detail Stats */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-amber-200/70 bg-white/85 px-2 py-2">
              <div className="text-[10px] font-semibold text-amber-700/80">
                最高水果
              </div>
              <div className="mt-0.5 truncate text-xs font-extrabold text-amber-950">
                {highestFruit.name}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-2 py-2">
              <div className="text-[10px] font-semibold text-emerald-800/80">
                大西瓜
              </div>
              <div className="mt-0.5 tabular-nums text-sm font-black text-emerald-900">
                {watermelonCount}
              </div>
            </div>

            <div className="rounded-xl border border-rose-200/70 bg-rose-50/60 px-2 py-2">
              <div className="text-[10px] font-semibold text-rose-800/80">
                合成次数
              </div>
              <div className="mt-0.5 tabular-nums text-sm font-black text-rose-900">
                {mergeCount}
              </div>
            </div>
          </div>

          {/* Restart CTA */}
          <button
            type="button"
            onClick={onRestart}
            className="mt-5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-600/20 bg-gradient-to-b from-emerald-500 to-emerald-600 px-5 py-3 text-base font-extrabold text-white shadow-[0_4px_0_#047857,0_10px_20px_-6px_rgba(5,150,105,0.5)] transition-all duration-150 hover:from-emerald-400 hover:to-emerald-500 active:translate-y-[2px] active:scale-[0.985] active:shadow-[0_2px_0_#047857]"
          >
            <svg
              viewBox="0 0 20 20"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7.3" />
              <path d="M16.5 3.5v3.8h-3.8" />
            </svg>
            再来一局
          </button>
        </div>
      </div>
    </div>
  );
}
