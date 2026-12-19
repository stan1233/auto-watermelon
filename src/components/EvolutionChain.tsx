'use client';

import { useEffect, useState } from 'react';
import { FRUIT_TIERS } from '@/game/constants';
import { renderFruitIconToDataUrl } from '@/game/fruitArt';

export interface EvolutionChainProps {
  highestTier: number;
}

export function EvolutionChain({ highestTier }: EvolutionChainProps) {
  const [icons, setIcons] = useState<string[]>([]);

  useEffect(() => {
    setIcons(FRUIT_TIERS.map((fruit) => renderFruitIconToDataUrl(fruit.tier, 40)));
  }, []);

  const unlockedCount = Math.max(
    1,
    Math.min(FRUIT_TIERS.length, highestTier + 1)
  );

  return (
    <aside
      aria-label="水果合成进化链"
      className="w-full rounded-2xl border border-amber-200/80 bg-[#FFFBF2]/88 p-2 shadow-[0_8px_24px_-14px_rgba(146,64,14,0.28)] backdrop-blur-md lg:flex lg:w-[158px] lg:shrink-0 lg:flex-col lg:p-2.5"
    >
      {/* Header */}
      <div className="mb-1.5 flex items-center justify-between px-1 lg:mb-2">
        <span className="text-[11px] font-extrabold tracking-wide text-amber-900/90">
          进化路线
        </span>
        <span className="rounded-full bg-amber-100/90 px-2 py-0.5 tabular-nums text-[10px] font-bold text-amber-800">
          {unlockedCount}/{FRUIT_TIERS.length}
        </span>
      </div>

      {/* Responsive List: horizontal scroll strip on mobile, sleek vertical sidebar on desktop */}
      <ol className="flex flex-row items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex-1 lg:flex-col lg:items-stretch lg:justify-between lg:gap-0.5 lg:overflow-visible lg:pb-0">
        {FRUIT_TIERS.map((fruit, index) => {
          const unlocked = fruit.tier <= highestTier;
          const isHighest = fruit.tier === highestTier;
          const iconSrc = icons[fruit.tier];
          const isLast = index === FRUIT_TIERS.length - 1;

          return (
            <li
              key={fruit.id}
              className="flex shrink-0 items-center lg:w-full lg:flex-col lg:items-stretch"
            >
              <div
                title={`${fruit.name}${unlocked ? '（已解锁）' : '（未解锁）'}`}
                className={`flex items-center gap-1.5 rounded-xl px-1.5 py-1 transition-all duration-200 lg:px-2 lg:py-[3px] ${
                  isHighest
                    ? 'bg-gradient-to-r from-amber-100 via-yellow-50 to-orange-100/90 ring-1 ring-amber-300/90 shadow-[0_2px_10px_-3px_rgba(245,158,11,0.45)]'
                    : unlocked
                      ? 'bg-white/80 ring-1 ring-amber-200/70'
                      : 'bg-amber-50/40 opacity-45 grayscale-[35%]'
                }`}
              >
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                    isHighest
                      ? 'bg-white shadow-sm ring-1 ring-amber-300'
                      : unlocked
                        ? 'bg-amber-50/90'
                        : 'bg-stone-100/80'
                  }`}
                >
                  {iconSrc ? (
                    <img
                      src={iconSrc}
                      alt={fruit.name}
                      width={26}
                      height={26}
                      draggable={false}
                      className="h-[24px] w-[24px] pointer-events-none select-none object-contain"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="inline-block h-4 w-4 rounded-full"
                      style={{
                        background: `radial-gradient(circle at 32% 30%, ${fruit.secondaryColor}, ${fruit.primaryColor})`,
                      }}
                    />
                  )}
                </div>

                <span
                  className={`whitespace-nowrap text-[11px] font-bold leading-none ${
                    unlocked ? 'text-amber-950' : 'text-amber-900/60'
                  }`}
                >
                  {fruit.name}
                </span>

                {isHighest && (
                  <span className="ml-auto hidden rounded-full bg-amber-400/25 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-800 lg:inline">
                    最高
                  </span>
                )}
              </div>

              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`mx-0.5 select-none text-[10px] font-bold lg:mx-auto lg:-my-[2px] lg:hidden ${
                    fruit.tier < highestTier
                      ? 'text-amber-500'
                      : 'text-amber-300/80'
                  }`}
                >
                  →
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
