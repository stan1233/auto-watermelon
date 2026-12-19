import { FRUIT_TIERS } from './constants';

export interface DrawFruitOptions {
  alpha?: number;
  isDanger?: boolean;
  scale?: number;
}

const iconCache = new Map<string, string>();

/**
 * Draws a single adorable kawaii fruit centered at (x, y) with radius `radius`.
 * Rotates around the center by `angle` (radians).
 */
export function drawFruit(
  ctx: CanvasRenderingContext2D,
  tier: number,
  x: number,
  y: number,
  radius: number,
  angle = 0,
  options?: DrawFruitOptions
): void {
  const scale = options?.scale ?? 1;
  const alpha = options?.alpha ?? 1;
  const isDanger = options?.isDanger ?? false;

  if (radius <= 0 || scale <= 0 || alpha <= 0) return;

  const safeTier = Math.max(0, Math.min(FRUIT_TIERS.length - 1, Math.floor(tier)));
  const r = radius;

  ctx.save();
  ctx.translate(x, y);
  if (angle !== 0) {
    ctx.rotate(angle);
  }
  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  if (alpha !== 1) {
    ctx.globalAlpha *= alpha;
  }

  // Soft warning halo behind fruit when lingering above danger line
  if (isDanger) {
    ctx.save();
    const glow = ctx.createRadialGradient(0, 0, r * 0.78, 0, 0, r * 1.18);
    glow.addColorStop(0, 'rgba(244, 63, 94, 0.36)');
    glow.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  switch (safeTier) {
    case 0:
      drawGrape(ctx, r);
      break;
    case 1:
      drawCherry(ctx, r);
      break;
    case 2:
      drawOrange(ctx, r);
      break;
    case 3:
      drawLemon(ctx, r);
      break;
    case 4:
      drawKiwi(ctx, r);
      break;
    case 5:
      drawTomato(ctx, r);
      break;
    case 6:
      drawPeach(ctx, r);
      break;
    case 7:
      drawPineapple(ctx, r);
      break;
    case 8:
      drawCoconut(ctx, r);
      break;
    case 9:
      drawHalfWatermelon(ctx, r);
      break;
    case 10:
      drawWatermelon(ctx, r);
      break;
  }

  // Draw danger rim stroke if above line
  if (isDanger) {
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
    ctx.lineWidth = Math.max(1.8, r * 0.055);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.99, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Expressive minimal kawaii face
  drawFace(ctx, safeTier, r, isDanger);

  ctx.restore();
}

/**
 * Renders a fruit tier onto an offscreen canvas and returns a cached PNG data URL.
 * SSR-safe: returns '' when `document` is unavailable.
 */
export function renderFruitIconToDataUrl(tier: number, size = 48): string {
  if (typeof document === 'undefined') return '';

  const safeTier = Math.max(0, Math.min(FRUIT_TIERS.length - 1, Math.floor(tier)));
  const safeSize = Math.max(16, Math.round(size));
  const key = `${safeTier}:${safeSize}`;

  const cached = iconCache.get(key);
  if (cached) return cached;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = safeSize * dpr;
  canvas.height = safeSize * dpr;

  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  const center = safeSize / 2;
  // Slight downward shift + generous padding so stems, leaves, and pineapple crown fit cleanly
  const radius = safeSize * 0.37;
  drawFruit(ctx, safeTier, center, center + safeSize * 0.04, radius, 0);

  const dataUrl = canvas.toDataURL('image/png');
  iconCache.set(key, dataUrl);
  return dataUrl;
}

/* -------------------------------------------------------------------------- */
/*                               Helper Shapes                                */
/* -------------------------------------------------------------------------- */

function outlineCircle(
  ctx: CanvasRenderingContext2D,
  r: number,
  color: string,
  widthRatio = 0.045
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.2, r * widthRatio);
  ctx.beginPath();
  ctx.arc(0, 0, r - ctx.lineWidth * 0.35, 0, Math.PI * 2);
  ctx.stroke();
}

function drawGlossArc(
  ctx: CanvasRenderingContext2D,
  r: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  alpha = 0.55
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSmallLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  length: number,
  width: number,
  angle: number,
  fill = '#4ADE80',
  stroke = '#15803D'
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length * 0.45, -width, length, 0);
  ctx.quadraticCurveTo(length * 0.45, width, 0, 0);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, -width, length, width);
  grad.addColorStop(0, '#86EFAC');
  grad.addColorStop(0.5, fill);
  grad.addColorStop(1, stroke);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(0.9, width * 0.22);
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Center vein
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = Math.max(0.7, width * 0.14);
  ctx.beginPath();
  ctx.moveTo(length * 0.12, 0);
  ctx.lineTo(length * 0.78, 0);
  ctx.stroke();

  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*                               11 Fruit Tiers                               */
/* -------------------------------------------------------------------------- */

/** Tier 0: 葡萄 (Grape) */
function drawGrape(ctx: CanvasRenderingContext2D, r: number): void {
  // Mini curled vine stem at top
  ctx.save();
  ctx.strokeStyle = '#6B4423';
  ctx.lineWidth = Math.max(1.3, r * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.72);
  ctx.quadraticCurveTo(r * 0.08, -r * 1.12, r * 0.34, -r * 1.06);
  ctx.stroke();

  // Tiny spiral tendril
  ctx.strokeStyle = '#4D7C0F';
  ctx.lineWidth = Math.max(1, r * 0.075);
  ctx.beginPath();
  ctx.moveTo(-r * 0.02, -r * 0.92);
  ctx.bezierCurveTo(-r * 0.28, -r * 1.18, -r * 0.42, -r * 0.94, -r * 0.22, -r * 0.88);
  ctx.stroke();
  ctx.restore();

  // Glossy deep-purple berry body
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.36, r * 0.08, 0, r * 0.06, r * 1.08);
  grad.addColorStop(0, '#DDD6FE');
  grad.addColorStop(0.28, '#A78BFA');
  grad.addColorStop(0.68, '#7C3AED');
  grad.addColorStop(1, '#4C1D95');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle lower bounce light
  ctx.fillStyle = 'rgba(196, 181, 253, 0.25)';
  ctx.beginPath();
  ctx.ellipse(r * 0.16, r * 0.56, r * 0.42, r * 0.18, -0.25, 0, Math.PI * 2);
  ctx.fill();

  outlineCircle(ctx, r, '#3B0764', 0.06);

  // Specular highlights
  drawGlossArc(ctx, r, -r * 0.33, -r * 0.38, r * 0.28, r * 0.15, -0.6, 0.65);
  drawGlossArc(ctx, r, -r * 0.52, -r * 0.1, r * 0.09, r * 0.07, 0.2, 0.45);
}

/** Tier 1: 樱桃 (Cherry) */
function drawCherry(ctx: CanvasRenderingContext2D, r: number): void {
  // Curved green stem
  ctx.save();
  ctx.strokeStyle = '#3F6212';
  ctx.lineWidth = Math.max(1.6, r * 0.1);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.66);
  ctx.quadraticCurveTo(r * 0.12, -r * 1.15, r * 0.44, -r * 1.12);
  ctx.stroke();

  drawSmallLeaf(ctx, r * 0.12, -r * 0.94, r * 0.48, r * 0.18, -0.32, '#4ADE80', '#166534');
  ctx.restore();

  // Rich crimson body
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.34, r * 0.08, 0, r * 0.1, r * 1.08);
  grad.addColorStop(0, '#FFA4A8');
  grad.addColorStop(0.24, '#F87171');
  grad.addColorStop(0.58, '#DC2626');
  grad.addColorStop(1, '#7F1D1D');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle top dimple where stem meets fruit
  ctx.save();
  ctx.strokeStyle = 'rgba(127, 29, 29, 0.45)';
  ctx.lineWidth = Math.max(1.1, r * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, -r * 0.85, r * 0.22, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();
  ctx.restore();

  outlineCircle(ctx, r, '#7F1D1D', 0.055);

  // Glossy specular shine
  drawGlossArc(ctx, r, -r * 0.36, -r * 0.34, r * 0.27, r * 0.14, -0.68, 0.72);
  drawGlossArc(ctx, r, -r * 0.56, -r * 0.04, r * 0.08, r * 0.065, 0.1, 0.48);
}

/** Tier 2: 橘子 (Orange) */
function drawOrange(ctx: CanvasRenderingContext2D, r: number): void {
  // Bright tangerine radial shading
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, r * 0.08, r * 1.1);
  grad.addColorStop(0, '#FDE68A');
  grad.addColorStop(0.28, '#FBBF24');
  grad.addColorStop(0.62, '#F97316');
  grad.addColorStop(1, '#C2410C');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle peel dimple dots
  ctx.save();
  ctx.fillStyle = 'rgba(154, 52, 18, 0.19)';
  const dimples = [
    [-0.58, 0.12],
    [-0.46, 0.48],
    [-0.18, 0.68],
    [0.24, 0.66],
    [0.54, 0.42],
    [0.64, 0.06],
    [0.48, -0.34],
    [0.28, -0.62],
    [-0.42, -0.42],
    [-0.68, -0.18],
    [0.62, -0.22],
    [0.04, 0.76],
  ];
  for (const [dx, dy] of dimples) {
    ctx.beginPath();
    ctx.arc(dx * r, dy * r, Math.max(0.9, r * 0.032), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  outlineCircle(ctx, r, '#9A3412', 0.05);
  drawGlossArc(ctx, r, -r * 0.34, -r * 0.38, r * 0.28, r * 0.13, -0.62, 0.56);

  // Cute top leaf & calyx dot
  ctx.save();
  drawSmallLeaf(ctx, r * 0.04, -r * 0.88, r * 0.44, r * 0.17, -0.42, '#4ADE80', '#166534');
  ctx.fillStyle = '#15803D';
  ctx.beginPath();
  ctx.arc(0, -r * 0.86, Math.max(1.8, r * 0.09), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Tier 3: 柠檬 (Lemon) */
function drawLemon(ctx: CanvasRenderingContext2D, r: number): void {
  // Sunny yellow radial gradient
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.08, 0, r * 0.08, r * 1.1);
  grad.addColorStop(0, '#FEFCE8');
  grad.addColorStop(0.28, '#FEF08A');
  grad.addColorStop(0.68, '#FACC15');
  grad.addColorStop(1, '#CA8A04');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle citrus rind sheen arc
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.15, r * 0.72, r * 0.58, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.fill();

  // Subtle darker lemon pores
  ctx.fillStyle = 'rgba(161, 98, 7, 0.18)';
  const pores = [
    [-0.6, 0.24],
    [-0.4, 0.58],
    [-0.08, 0.72],
    [0.32, 0.62],
    [0.58, 0.3],
    [0.66, -0.14],
    [-0.56, -0.28],
    [0.42, -0.48],
    [-0.24, -0.64],
  ];
  for (const [px, py] of pores) {
    ctx.beginPath();
    ctx.arc(px * r, py * r, Math.max(0.9, r * 0.028), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Little lemon nub accents on left/right inside edge for instant recognition
  ctx.save();
  ctx.strokeStyle = 'rgba(202, 138, 4, 0.32)';
  ctx.lineWidth = Math.max(1.1, r * 0.045);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-r * 0.86, 0, r * 0.1, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(r * 0.86, 0, r * 0.1, Math.PI * 0.55, Math.PI * 1.45);
  ctx.stroke();
  ctx.restore();

  outlineCircle(ctx, r, '#A16207', 0.048);

  drawGlossArc(ctx, r, -r * 0.34, -r * 0.38, r * 0.3, r * 0.14, -0.58, 0.66);
  drawGlossArc(ctx, r, -r * 0.56, -r * 0.06, r * 0.09, r * 0.06, 0.15, 0.45);

  // Cute leaf perched at top
  drawSmallLeaf(ctx, r * 0.02, -r * 0.88, r * 0.4, r * 0.15, -0.52, '#4ADE80', '#166534');
  drawSmallLeaf(ctx, -r * 0.02, -r * 0.88, r * 0.28, r * 0.11, -2.55, '#86EFAC', '#166534');
}

/** Tier 4: 猕猴桃 (Kiwi) */
function drawKiwi(ctx: CanvasRenderingContext2D, r: number): void {
  // Warm fuzzy brown outer rim
  const rimGrad = ctx.createRadialGradient(0, 0, r * 0.78, 0, 0, r);
  rimGrad.addColorStop(0, '#A16207');
  rimGrad.addColorStop(0.65, '#854D0E');
  rimGrad.addColorStop(1, '#5C3409');

  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle fuzzy brown edge specks
  ctx.save();
  ctx.strokeStyle = '#713F12';
  ctx.lineWidth = Math.max(0.9, r * 0.026);
  ctx.lineCap = 'round';
  const ticks = 22;
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2;
    const inner = r * 0.9;
    const outer = r * 0.99;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a + 0.04) * outer, Math.sin(a + 0.04) * outer);
    ctx.stroke();
  }
  ctx.restore();

  // Bright emerald green flesh
  const fleshR = r * 0.86;
  const fleshGrad = ctx.createRadialGradient(-r * 0.16, -r * 0.2, r * 0.08, 0, 0, fleshR);
  fleshGrad.addColorStop(0, '#D9F99D');
  fleshGrad.addColorStop(0.45, '#84CC16');
  fleshGrad.addColorStop(0.82, '#4D7C0F');
  fleshGrad.addColorStop(1, '#365314');

  ctx.fillStyle = fleshGrad;
  ctx.beginPath();
  ctx.arc(0, 0, fleshR, 0, Math.PI * 2);
  ctx.fill();

  // Radiating pale light-green kiwi fibers
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 252, 203, 0.42)';
  ctx.lineWidth = Math.max(1, r * 0.032);
  const rayCount = 16;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.26, Math.sin(a) * r * 0.26);
    ctx.lineTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68);
    ctx.stroke();
  }
  ctx.restore();

  // Creamy inner core
  const coreGrad = ctx.createRadialGradient(0, 0, r * 0.04, 0, 0, r * 0.36);
  coreGrad.addColorStop(0, '#FEFCE8');
  coreGrad.addColorStop(0.65, '#ECFCCB');
  coreGrad.addColorStop(1, 'rgba(190, 242, 100, 0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.38, r * 0.33, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ring of tiny black kiwi seeds
  ctx.save();
  ctx.fillStyle = '#1F2937';
  const seedCount = 14;
  for (let i = 0; i < seedCount; i++) {
    const a = (i / seedCount) * Math.PI * 2;
    // Slight oval radius so seeds frame the kawaii face cleanly
    const sx = Math.cos(a) * r * 0.56;
    const sy = Math.sin(a) * r * 0.54;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.028, r * 0.056, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  outlineCircle(ctx, r, '#451A03', 0.045);
  drawGlossArc(ctx, r, -r * 0.34, -r * 0.38, r * 0.24, r * 0.1, -0.62, 0.34);
}

/** Tier 5: 番茄 (Tomato) */
function drawTomato(ctx: CanvasRenderingContext2D, r: number): void {
  // Juicy red tomato body
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.36, r * 0.08, 0, r * 0.08, r * 1.12);
  grad.addColorStop(0, '#FFA8A8');
  grad.addColorStop(0.24, '#F87171');
  grad.addColorStop(0.56, '#DC2626');
  grad.addColorStop(1, '#991B1B');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle vertical rib highlight shading
  ctx.save();
  ctx.fillStyle = 'rgba(254, 202, 202, 0.16)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.44, r * 0.02, r * 0.2, r * 0.56, -0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  outlineCircle(ctx, r, '#7F1D1D', 0.045);

  // Bright specular gloss
  drawGlossArc(ctx, r, -r * 0.38, -r * 0.28, r * 0.25, r * 0.13, -0.75, 0.65);
  drawGlossArc(ctx, r, -r * 0.56, r * 0.02, r * 0.08, r * 0.06, 0.2, 0.45);

  // 5-pointed green star calyx draped neatly over top
  ctx.save();
  ctx.translate(0, -r * 0.72);
  ctx.beginPath();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const rad = i % 2 === 0 ? r * 0.42 : r * 0.15;
    // Slightly flatten vertically so it hugs the curved dome
    const px = Math.cos(a) * rad * 1.08;
    const py = Math.sin(a) * rad * 0.52;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();

  const calyxGrad = ctx.createLinearGradient(0, -r * 0.22, 0, r * 0.22);
  calyxGrad.addColorStop(0, '#4ADE80');
  calyxGrad.addColorStop(1, '#15803D');
  ctx.fillStyle = calyxGrad;
  ctx.fill();
  ctx.strokeStyle = '#14532D';
  ctx.lineWidth = Math.max(1.1, r * 0.032);
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Tiny curved stem nub
  ctx.strokeStyle = '#15803D';
  ctx.lineWidth = Math.max(2, r * 0.085);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.02);
  ctx.quadraticCurveTo(r * 0.06, -r * 0.28, r * 0.16, -r * 0.34);
  ctx.stroke();
  ctx.restore();
}

/** Tier 6: 桃子 (Peach) */
function drawPeach(ctx: CanvasRenderingContext2D, r: number): void {
  // Velvety pink-to-apricot gradient
  const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.3, r * 0.1, r * 0.16, r * 0.18, r * 1.15);
  grad.addColorStop(0, '#FFF1F2');
  grad.addColorStop(0.28, '#FECDD3');
  grad.addColorStop(0.58, '#FB7185');
  grad.addColorStop(0.86, '#F43F5E');
  grad.addColorStop(1, '#E11D48');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Warm apricot lower-right wash
  const apricotGrad = ctx.createRadialGradient(r * 0.38, r * 0.38, r * 0.05, r * 0.3, r * 0.34, r * 0.8);
  apricotGrad.addColorStop(0, 'rgba(253, 224, 71, 0.42)');
  apricotGrad.addColorStop(0.55, 'rgba(253, 186, 116, 0.26)');
  apricotGrad.addColorStop(1, 'rgba(253, 186, 116, 0)');
  ctx.fillStyle = apricotGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle top peach cleft curve
  ctx.save();
  ctx.strokeStyle = 'rgba(190, 18, 60, 0.32)';
  ctx.lineWidth = Math.max(1.3, r * 0.036);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.94);
  ctx.quadraticCurveTo(-r * 0.14, -r * 0.72, -r * 0.02, -r * 0.56);
  ctx.stroke();
  ctx.restore();

  outlineCircle(ctx, r, '#BE123C', 0.042);

  // Soft velvety highlight
  drawGlossArc(ctx, r, -r * 0.34, -r * 0.34, r * 0.26, r * 0.14, -0.58, 0.48);

  // Cute leaf perched at top
  drawSmallLeaf(ctx, r * 0.02, -r * 0.88, r * 0.42, r * 0.17, -0.35, '#4ADE80', '#166534');
  drawSmallLeaf(ctx, -r * 0.02, -r * 0.88, r * 0.26, r * 0.11, -2.6, '#86EFAC', '#166534');
}

/** Tier 7: 菠萝 (Pineapple) */
function drawPineapple(ctx: CanvasRenderingContext2D, r: number): void {
  // Golden-amber fruit body
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.32, r * 0.1, 0, r * 0.1, r * 1.12);
  grad.addColorStop(0, '#FEF9C3');
  grad.addColorStop(0.28, '#FDE047');
  grad.addColorStop(0.65, '#F59E0B');
  grad.addColorStop(1, '#B45309');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Diagonal crosshatch diamond texture clipped inside circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
  ctx.clip();

  const step = r * 0.34;
  ctx.strokeStyle = 'rgba(146, 64, 14, 0.25)';
  ctx.lineWidth = Math.max(1.2, r * 0.028);

  for (let i = -r * 2; i <= r * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i - r, -r);
    ctx.lineTo(i + r, r);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + r, -r);
    ctx.lineTo(i - r, r);
    ctx.stroke();
  }

  // Tiny warm dot inside diamonds on outer edge
  ctx.fillStyle = 'rgba(254, 249, 195, 0.42)';
  for (let row = -3; row <= 3; row++) {
    for (let col = -3; col <= 3; col++) {
      const dx = (col + (row % 2 === 0 ? 0 : 0.5)) * step * 0.72;
      const dy = row * step * 0.5;
      const dist = Math.hypot(dx, dy);
      if (dist > r * 0.42 && dist < r * 0.88) {
        ctx.beginPath();
        ctx.arc(dx, dy, r * 0.032, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  outlineCircle(ctx, r, '#92400E', 0.042);
  drawGlossArc(ctx, r, -r * 0.35, -r * 0.34, r * 0.28, r * 0.14, -0.62, 0.46);

  // Spiky green crown tuft neatly perched at the top rim
  ctx.save();
  ctx.translate(0, -r * 0.78);
  const spikes = [
    { angle: -0.68, len: 0.4, w: 0.13, c: '#22C55E' },
    { angle: 0.68, len: 0.4, w: 0.13, c: '#22C55E' },
    { angle: -0.34, len: 0.5, w: 0.14, c: '#16A34A' },
    { angle: 0.34, len: 0.5, w: 0.14, c: '#16A34A' },
    { angle: 0, len: 0.58, w: 0.16, c: '#4ADE80' },
  ];
  for (const s of spikes) {
    ctx.save();
    ctx.rotate(s.angle);
    ctx.beginPath();
    ctx.moveTo(-r * s.w * 0.65, r * 0.04);
    ctx.quadraticCurveTo(-r * s.w * 0.35, -r * s.len * 0.55, 0, -r * s.len);
    ctx.quadraticCurveTo(r * s.w * 0.35, -r * s.len * 0.55, r * s.w * 0.65, r * 0.04);
    ctx.closePath();
    ctx.fillStyle = s.c;
    ctx.fill();
    ctx.strokeStyle = '#14532D';
    ctx.lineWidth = Math.max(1.1, r * 0.025);
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** Tier 8: 椰子 (Coconut) */
function drawCoconut(ctx: CanvasRenderingContext2D, r: number): void {
  // Textured dark cocoa-brown outer shell
  const shellGrad = ctx.createRadialGradient(-r * 0.28, -r * 0.32, r * 0.1, 0, r * 0.08, r * 1.1);
  shellGrad.addColorStop(0, '#B45309');
  shellGrad.addColorStop(0.32, '#78350F');
  shellGrad.addColorStop(0.75, '#451A03');
  shellGrad.addColorStop(1, '#291002');

  ctx.fillStyle = shellGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle fibrous shell grain lines along outer rim
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(254, 243, 199, 0.14)';
  ctx.lineWidth = Math.max(1, r * 0.022);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.85 + (i % 3) * 0.04), a, a + 0.35);
    ctx.stroke();
  }
  ctx.restore();

  // Warm tan bevel + creamy-white inner ring
  const innerR = r * 0.78;
  ctx.fillStyle = '#D6B08A';
  ctx.beginPath();
  ctx.arc(0, 0, innerR + r * 0.03, 0, Math.PI * 2);
  ctx.fill();

  const creamGrad = ctx.createRadialGradient(-r * 0.18, -r * 0.2, r * 0.08, 0, 0, innerR);
  creamGrad.addColorStop(0, '#FFFFFF');
  creamGrad.addColorStop(0.65, '#FFFBEB');
  creamGrad.addColorStop(1, '#FDE68A');
  ctx.fillStyle = creamGrad;
  ctx.beginPath();
  ctx.arc(0, 0, innerR, 0, Math.PI * 2);
  ctx.fill();

  // Soft translucent coconut water center sheen
  const centerGrad = ctx.createRadialGradient(-r * 0.12, -r * 0.14, r * 0.04, 0, 0, r * 0.56);
  centerGrad.addColorStop(0, 'rgba(241, 245, 249, 0.65)');
  centerGrad.addColorStop(1, 'rgba(226, 232, 240, 0.18)');
  ctx.fillStyle = centerGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
  ctx.fill();

  // Subtle rim highlight on brown shell
  outlineCircle(ctx, r, '#291002', 0.04);
  drawGlossArc(ctx, r, -r * 0.38, -r * 0.42, r * 0.24, r * 0.09, -0.68, 0.35);
}

/** Tier 9: 半个西瓜 (Half Watermelon) */
function drawHalfWatermelon(ctx: CanvasRenderingContext2D, r: number): void {
  // Dark green outer rind
  const rindGrad = ctx.createRadialGradient(0, 0, r * 0.84, 0, 0, r);
  rindGrad.addColorStop(0, '#15803D');
  rindGrad.addColorStop(0.7, '#166534');
  rindGrad.addColorStop(1, '#0B3D1F');

  ctx.fillStyle = rindGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Pale-green inner rind
  const pithGrad = ctx.createRadialGradient(0, 0, r * 0.72, 0, 0, r * 0.89);
  pithGrad.addColorStop(0, '#FEFCE8');
  pithGrad.addColorStop(0.55, '#DCFCE7');
  pithGrad.addColorStop(1, '#86EFAC');

  ctx.fillStyle = pithGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
  ctx.fill();

  // Vibrant coral-red flesh
  const fleshGrad = ctx.createRadialGradient(-r * 0.2, -r * 0.24, r * 0.08, 0, r * 0.06, r * 0.8);
  fleshGrad.addColorStop(0, '#FDA4AF');
  fleshGrad.addColorStop(0.32, '#FB7185');
  fleshGrad.addColorStop(0.72, '#F43F5E');
  fleshGrad.addColorStop(1, '#BE123C');

  ctx.fillStyle = fleshGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  ctx.fill();

  // Ring of teardrop black seeds framing the cute face
  ctx.save();
  ctx.fillStyle = '#1F2937';
  const seedRing = [
    { angle: -2.4, dist: 0.56 },
    { angle: -1.85, dist: 0.58 },
    { angle: -1.3, dist: 0.58 },
    { angle: -0.74, dist: 0.56 },
    { angle: -0.16, dist: 0.59 },
    { angle: 0.42, dist: 0.57 },
    { angle: 1.0, dist: 0.58 },
    { angle: 1.57, dist: 0.58 },
    { angle: 2.14, dist: 0.58 },
    { angle: 2.7, dist: 0.57 },
  ];
  for (const s of seedRing) {
    const sx = Math.cos(s.angle) * r * s.dist;
    const sy = Math.sin(s.angle) * r * s.dist;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(s.angle - Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.068);
    ctx.quadraticCurveTo(r * 0.044, r * 0.015, 0, r * 0.056);
    ctx.quadraticCurveTo(-r * 0.044, r * 0.015, 0, -r * 0.068);
    ctx.closePath();
    ctx.fill();

    // Tiny glossy glint on each seed
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(-r * 0.01, -r * 0.01, r * 0.012, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1F2937';
    ctx.restore();
  }
  ctx.restore();

  outlineCircle(ctx, r, '#0B3D1F', 0.036);
  drawGlossArc(ctx, r, -r * 0.3, -r * 0.34, r * 0.24, r * 0.1, -0.58, 0.32);
}

/** Tier 10: 大西瓜 (Big Watermelon) */
function drawWatermelon(ctx: CanvasRenderingContext2D, r: number): void {
  // Lush deep-green radial base
  const baseGrad = ctx.createRadialGradient(-r * 0.3, -r * 0.34, r * 0.1, 0, r * 0.08, r * 1.12);
  baseGrad.addColorStop(0, '#86EFAC');
  baseGrad.addColorStop(0.28, '#22C55E');
  baseGrad.addColorStop(0.68, '#15803D');
  baseGrad.addColorStop(1, '#0B3D1F');

  ctx.fillStyle = baseGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Bold wavy dark-green tiger stripes clipped to circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
  ctx.clip();

  const stripeOffsets = [-0.68, -0.34, 0, 0.34, 0.68];
  for (let idx = 0; idx < stripeOffsets.length; idx++) {
    const offset = stripeOffsets[idx] * r;
    const isCenter = idx === 2;
    const baseW = isCenter ? r * 0.075 : r * 0.068;

    ctx.beginPath();
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const py = -r * 1.05 + t * r * 2.1;
      const arch = Math.sin(t * Math.PI);
      const curveX = offset * (0.28 + 0.85 * arch);
      const wave = Math.sin(t * Math.PI * 5 + idx * 1.1) * r * 0.032;
      const w = baseW * (0.45 + 0.72 * arch);
      if (i === 0) ctx.moveTo(curveX + wave - w, py);
      else ctx.lineTo(curveX + wave - w, py);
    }
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      const py = -r * 1.05 + t * r * 2.1;
      const arch = Math.sin(t * Math.PI);
      const curveX = offset * (0.28 + 0.85 * arch);
      const wave = Math.sin(t * Math.PI * 5 + idx * 1.1) * r * 0.032;
      const w = baseW * (0.45 + 0.72 * arch);
      ctx.lineTo(curveX + wave + w, py);
    }
    ctx.closePath();

    ctx.fillStyle = 'rgba(11, 56, 28, 0.78)';
    ctx.fill();
  }

  // Subtle sunlit warm crown sheen
  const sheenGrad = ctx.createRadialGradient(-r * 0.32, -r * 0.38, r * 0.04, -r * 0.2, -r * 0.25, r * 0.72);
  sheenGrad.addColorStop(0, 'rgba(254, 249, 195, 0.42)');
  sheenGrad.addColorStop(0.55, 'rgba(134, 239, 172, 0.14)');
  sheenGrad.addColorStop(1, 'rgba(134, 239, 172, 0)');
  ctx.fillStyle = sheenGrad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  outlineCircle(ctx, r, '#052E16', 0.038);

  // Glossy sunlit highlight arcs
  drawGlossArc(ctx, r, -r * 0.35, -r * 0.36, r * 0.3, r * 0.13, -0.64, 0.56);
  drawGlossArc(ctx, r, -r * 0.56, -r * 0.08, r * 0.09, r * 0.055, 0.18, 0.4);

  // Tiny cute curly vine stem at the very top
  ctx.save();
  ctx.strokeStyle = '#3F6212';
  ctx.lineWidth = Math.max(2, r * 0.042);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.9);
  ctx.quadraticCurveTo(r * 0.08, -r * 1.09, r * 0.22, -r * 1.02);
  ctx.stroke();
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*                                Kawaii Face                                 */
/* -------------------------------------------------------------------------- */

function drawFace(
  ctx: CanvasRenderingContext2D,
  tier: number,
  r: number,
  isDanger: boolean
): void {
  // Subtle per-tier scale/vertical placement so faces sit cleanly inside cores/flesh
  const eyeOffsetX = tier === 4 ? r * 0.22 : tier === 8 ? r * 0.25 : tier === 10 ? r * 0.26 : r * 0.27;
  const eyeY = tier === 4 ? -r * 0.03 : tier === 10 ? -r * 0.04 : r * 0.02;
  const eyeR = Math.max(1.4, r * (tier === 0 ? 0.11 : tier >= 9 ? 0.082 : 0.095));
  const cheekX = eyeOffsetX + r * 0.14;
  const cheekY = eyeY + r * 0.14;
  const cheekRx = Math.max(1.8, r * 0.115);
  const cheekRy = Math.max(1.1, r * 0.068);
  const mouthY = eyeY + r * 0.13;

  // Color contrast tuned for dark-green watermelon
  const ink = tier === 10 ? '#052E16' : '#3B2314';
  const cheekColor = tier === 6 || tier === 9 || tier === 1 || tier === 5
    ? 'rgba(255, 228, 230, 0.5)'
    : tier === 10
      ? 'rgba(251, 113, 133, 0.68)'
      : 'rgba(251, 113, 133, 0.45)';

  ctx.save();

  // Rosy cheeks
  ctx.fillStyle = cheekColor;
  ctx.beginPath();
  ctx.ellipse(-cheekX, cheekY, cheekRx, cheekRy, 0, 0, Math.PI * 2);
  ctx.ellipse(cheekX, cheekY, cheekRx, cheekRy, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isDanger) {
    // Worried eyebrows
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1.1, r * 0.038);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-eyeOffsetX - eyeR * 1.1, eyeY - eyeR * 1.25);
    ctx.lineTo(-eyeOffsetX + eyeR * 0.7, eyeY - eyeR * 1.75);
    ctx.moveTo(eyeOffsetX + eyeR * 1.1, eyeY - eyeR * 1.25);
    ctx.lineTo(eyeOffsetX - eyeR * 0.7, eyeY - eyeR * 1.75);
    ctx.stroke();

    // Alarmed slightly wider eyes
    for (const dir of [-1, 1]) {
      const ex = dir * eyeOffsetX;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex, eyeY, eyeR * 1.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(0.9, r * 0.03);
      ctx.stroke();

      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(ex, eyeY, eyeR * 0.68, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex - eyeR * 0.22, eyeY - eyeR * 0.25, eyeR * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }

    // Nervous wavy mouth
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1.1, r * 0.042);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, mouthY + r * 0.04);
    ctx.quadraticCurveTo(-r * 0.07, mouthY - r * 0.05, 0, mouthY + r * 0.04);
    ctx.quadraticCurveTo(r * 0.07, mouthY + r * 0.11, r * 0.14, mouthY + r * 0.02);
    ctx.stroke();

    // Translucent blue sweat drop on upper-right forehead
    const sx = eyeOffsetX + r * 0.2;
    const sy = eyeY - r * 0.26;
    const sd = Math.max(2.4, r * 0.12);
    ctx.fillStyle = '#60A5FA';
    ctx.beginPath();
    ctx.moveTo(sx, sy - sd * 0.9);
    ctx.quadraticCurveTo(sx + sd * 0.72, sy + sd * 0.2, sx, sy + sd * 0.65);
    ctx.quadraticCurveTo(sx - sd * 0.72, sy + sd * 0.2, sx, sy - sd * 0.9);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    ctx.arc(sx - sd * 0.18, sy + sd * 0.05, sd * 0.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    return;
  }

  // Tier 10: Proud joyful happy face!
  if (tier === 10) {
    // Sparkling happy eyes (soft outer halo so they pop crisply on dark stripes)
    for (const dir of [-1, 1]) {
      const ex = dir * eyeOffsetX;
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(ex, eyeY, eyeR * 1.38, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#14532D';
      ctx.beginPath();
      ctx.arc(ex, eyeY, eyeR * 1.05, 0, Math.PI * 2);
      ctx.fill();

      // Big upper-left sparkle + tiny lower glint
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex - eyeR * 0.34, eyeY - eyeR * 0.34, eyeR * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + eyeR * 0.32, eyeY + eyeR * 0.28, eyeR * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Proud open smiling mouth with bright pink tongue
    const mw = r * 0.2;
    const mh = r * 0.16;
    const my = mouthY - r * 0.02;

    ctx.fillStyle = '#7F1D1D';
    ctx.beginPath();
    ctx.moveTo(-mw, my);
    ctx.lineTo(mw, my);
    ctx.quadraticCurveTo(mw * 0.85, my + mh * 1.35, 0, my + mh * 1.35);
    ctx.quadraticCurveTo(-mw * 0.85, my + mh * 1.35, -mw, my);
    ctx.closePath();
    ctx.fill();

    // Tongue
    ctx.fillStyle = '#FB7185';
    ctx.beginPath();
    ctx.ellipse(0, my + mh * 0.94, mw * 0.56, mh * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#FFFDF5';
    ctx.lineWidth = Math.max(1.8, r * 0.028);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-mw, my);
    ctx.lineTo(mw, my);
    ctx.quadraticCurveTo(mw * 0.85, my + mh * 1.35, 0, my + mh * 1.35);
    ctx.quadraticCurveTo(-mw * 0.85, my + mh * 1.35, -mw, my);
    ctx.closePath();
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Standard adorable glossy kawaii eyes
  for (const dir of [-1, 1]) {
    const ex = dir * eyeOffsetX;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(ex, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();

    // Top-left specular catchlight
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(ex - eyeR * 0.3, eyeY - eyeR * 0.32, Math.max(0.65, eyeR * 0.36), 0, Math.PI * 2);
    ctx.fill();

    // Tiny lower-right glint for larger fruits
    if (r >= 32) {
      ctx.beginPath();
      ctx.arc(ex + eyeR * 0.3, eyeY + eyeR * 0.28, Math.max(0.6, eyeR * 0.16), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Cute curved smile
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.1, r * 0.042);
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (tier === 0 || tier === 1) {
    // Tiny shy smile
    ctx.arc(0, mouthY - r * 0.04, r * 0.11, Math.PI * 0.2, Math.PI * 0.8);
  } else {
    // Cute cat/happy w-smile or wide sweet smile
    ctx.arc(0, mouthY - r * 0.06, r * 0.135, Math.PI * 0.18, Math.PI * 0.82);
  }
  ctx.stroke();

  ctx.restore();
}
