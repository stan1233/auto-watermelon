import type { FruitTier } from './types';

export const WORLD_WIDTH = 420;
export const WORLD_HEIGHT = 620;
export const WALL_THICKNESS = 14;
export const DROPPER_Y = 52;
export const DANGER_LINE_Y = 108;
export const DANGER_DURATION_MS = 2500;
export const DROP_COOLDOWN_MS = 420;
export const DROP_MAX_TIER = 4;

export const FRUIT_TIERS: readonly FruitTier[] = [
  {
    tier: 0,
    id: 'grape',
    name: '葡萄',
    radius: 16,
    score: 1,
    primaryColor: '#8B5CF6',
    secondaryColor: '#C4B5FD',
  },
  {
    tier: 1,
    id: 'cherry',
    name: '樱桃',
    radius: 22,
    score: 3,
    primaryColor: '#EF4444',
    secondaryColor: '#FCA5A5',
  },
  {
    tier: 2,
    id: 'orange',
    name: '橘子',
    radius: 29,
    score: 6,
    primaryColor: '#F97316',
    secondaryColor: '#FDBA74',
  },
  {
    tier: 3,
    id: 'lemon',
    name: '柠檬',
    radius: 36,
    score: 10,
    primaryColor: '#FACC15',
    secondaryColor: '#FEF08A',
  },
  {
    tier: 4,
    id: 'kiwi',
    name: '猕猴桃',
    radius: 44,
    score: 15,
    primaryColor: '#84CC16',
    secondaryColor: '#A16207',
  },
  {
    tier: 5,
    id: 'tomato',
    name: '番茄',
    radius: 52,
    score: 21,
    primaryColor: '#DC2626',
    secondaryColor: '#22C55E',
  },
  {
    tier: 6,
    id: 'peach',
    name: '桃子',
    radius: 61,
    score: 28,
    primaryColor: '#FB7185',
    secondaryColor: '#FDE68A',
  },
  {
    tier: 7,
    id: 'pineapple',
    name: '菠萝',
    radius: 71,
    score: 36,
    primaryColor: '#EAB308',
    secondaryColor: '#16A34A',
  },
  {
    tier: 8,
    id: 'coconut',
    name: '椰子',
    radius: 82,
    score: 45,
    primaryColor: '#78350F',
    secondaryColor: '#FEF3C7',
  },
  {
    tier: 9,
    id: 'half-watermelon',
    name: '半个西瓜',
    radius: 94,
    score: 55,
    primaryColor: '#F43F5E',
    secondaryColor: '#15803D',
  },
  {
    tier: 10,
    id: 'watermelon',
    name: '大西瓜',
    radius: 108,
    score: 100,
    primaryColor: '#16A34A',
    secondaryColor: '#14532D',
  },
] as const;
