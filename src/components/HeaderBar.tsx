'use client';

import { useEffect, useState } from 'react';
import { FRUIT_TIERS } from '@/game/constants';
import { renderFruitIconToDataUrl } from '@/game/fruitArt';

export interface HeaderBarProps {
  score: number;
  bestScore: number;
  nextTier: number;
  dangerWarning?: boolean;
  onRestart: () => void;
}

function MiniFruitBadge({
  tier,
  size,
  className = '',
}: {
  tier: number;
  size: number;
  className?: string;
}) {
  const [src, setSrc] = useState<string>('');
  const info = FRUIT_TIERS[Math.max(0, Math.min(FRUIT_TIERS.length - 1, tier))];

  useEffect(() => {
    setSrc(renderFruitIconToDataUrl(info.tier, size));
  }, [info.tier, size]);

  if (src) {
    return (
      <img
        src={src}
        alt={info.name}
        width={size}
        height={size}
        draggable={false}
        className={`pointer-events-none select-none object-contain ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded-full border border-white/80 shadow-inner ${className}`}
      style={{
        width: size * 0.72,
        height: size * 0.72,
        background: `radial-gradient(circle at 32% 30%, ${info.secondaryColor}, ${info.primaryColor})`,
      }}
    />
  );
}

export function HeaderBar({
  score,
  bestScore,
  nextTier,
  dangerWarning = false,
  onRestart,
}: HeaderBarProps) {
  const [scorePopKey, setScorePopKey] = useState(0);
  const nextInfo =
    FRUIT_TIERS[Math.max(0, Math.min(FRUIT_TIERS.length - 1, nextTier))];

  useEffect(() => {
    if (score > 0) {
      setScorePopKey((k) => k + 1);
    }
  }, [score]);

  return (
    <header
      className={`flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-2xl border bg-[#FFFBF2]/90 px-3 py-2 shadow-[0_8px_24px_-12px_rgba(146,64,14,0.28)] backdrop-blur-md transition-colors duration-200 sm:flex-nowrap sm:gap-3 sm:px-4 sm:py-2.5 ${
        dangerWarning
          ? 'border-rose-300/90 shadow-[0_8px_24px_-10px_rgba(244,63,94,0.28)]'
          : 'border-amber-200/80'
      }`}
    >
      {/* Title Badge */}
      <div className="order-1 flex min-w-0 shrink-0 items-center gap-2">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200/80 bg-gradient-to-br from-emerald-100 via-lime-50 to-amber-50 shadow-inner sm:h-11 sm:w-11 sm:rounded-2xl">
          <MiniFruitBadge tier={10} size={36} className="h-7 w-7 sm:h-9 sm:w-9" />
        </div>
        <div className="flex flex-col leading-tight">
          <h1 className="whitespace-nowrap text-[14px] font-extrabold tracking-tight text-amber-950 sm:text-base">
            全自动合成大西瓜
          </h1>
          <span className="hidden whitespace-nowrap text-[11px] font-medium text-amber-700/80 sm:block">
            休闲水果合成
          </span>
        </div>
      </div>

      {/* Score Cards & Next Fruit */}
      <div className="order-3 flex w-full min-w-0 items-center justify-between gap-1.5 sm:order-2 sm:w-auto sm:flex-1 sm:justify-center sm:gap-2.5">
        <div className="flex flex-1 flex-col items-center rounded-xl border border-amber-200/80 bg-gradient-to-b from-white to-amber-50/90 px-2.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] sm:min-w-[82px] sm:flex-none sm:px-3.5">
          <span className="text-[10px] font-semibold tracking-wider text-amber-700/80">
            得分
          </span>
          <span
            key={scorePopKey}
            className={`inline-block tabular-nums text-base font-black leading-tight text-amber-950 sm:text-xl ${
              scorePopKey > 0 ? 'animate-score-pop' : ''
            }`}
          >
            {score}
          </span>
        </div>

        <div className="flex flex-1 flex-col items-center rounded-xl border border-orange-200/80 bg-gradient-to-b from-white to-orange-50/90 px-2.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] sm:min-w-[82px] sm:flex-none sm:px-3.5">
          <span className="flex items-center gap-0.5 text-[10px] font-semibold tracking-wider text-orange-700/85">
            <svg
              viewBox="0 0 16 16"
              className="h-3 w-3 fill-amber-400 stroke-amber-600/60"
              strokeWidth="0.9"
              aria-hidden="true"
            >
              <path d="M8 1.5l1.95 3.95 4.35.63-3.15 3.07.74 4.34L8 11.44l-3.89 2.05.74-4.34L1.7 6.08l4.35-.63L8 1.5z" />
            </svg>
            最高
          </span>
          <span className="tabular-nums text-base font-black leading-tight text-orange-900 sm:text-xl">
            {bestScore}
          </span>
        </div>

        <div
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-lime-200/90 bg-gradient-to-b from-white to-lime-50/90 px-2 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] sm:hidden"
          title={`下一个：${nextInfo.name}`}
        >
          <span className="text-[10px] font-semibold text-emerald-800/80">
            下一个
          </span>
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-50/90 ring-1 ring-amber-200/70">
            <MiniFruitBadge tier={nextInfo.tier} size={32} className="h-7 w-7" />
          </div>
        </div>
      </div>

      {/* Desktop Next Fruit + Restart */}
      <div className="order-2 flex shrink-0 items-center gap-2 sm:order-3 sm:gap-2.5">
        <div
          className="hidden items-center gap-1.5 rounded-xl border border-lime-200/90 bg-gradient-to-b from-white to-lime-50/90 px-2.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] sm:flex"
          title={`下一个：${nextInfo.name}`}
        >
          <span className="text-[10px] font-semibold text-emerald-800/80">
            下一个
          </span>
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-50/90 ring-1 ring-amber-200/70">
            <MiniFruitBadge tier={nextInfo.tier} size={34} className="h-8 w-8" />
          </div>
        </div>

        <button
          type="button"
          onClick={onRestart}
          className="group flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-600/20 bg-gradient-to-b from-emerald-500 to-emerald-600 px-3 text-xs font-bold text-white shadow-[0_3px_0_#047857,0_6px_14px_-4px_rgba(5,150,105,0.45)] transition-all duration-150 hover:from-emerald-400 hover:to-emerald-500 active:translate-y-[2px] active:scale-[0.98] active:shadow-[0_1px_0_#047857] sm:h-10 sm:px-3.5 sm:text-sm"
          aria-label="重新开始"
        >
          <svg
            viewBox="0 0 20 20"
            className="h-4 w-4 shrink-0 transition-transform duration-300 group-hover:rotate-90"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7.3" />
            <path d="M16.5 3.5v3.8h-3.8" />
          </svg>
          <span className="whitespace-nowrap">重新开始</span>
        </button>
      </div>
    </header>
  );
}
