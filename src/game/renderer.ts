import {
  DANGER_LINE_Y,
  DROPPER_Y,
  FRUIT_TIERS,
  WALL_THICKNESS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './constants';
import { EffectsManager } from './effects';
import { drawFruit } from './fruitArt';
import type { AiOverlayState, GameSnapshot } from './types';

/**
 * Renders the complete 420x620 Watermelon Merge scene onto `ctx`.
 */
export function renderGameScene(
  ctx: CanvasRenderingContext2D,
  snapshot: GameSnapshot,
  effects: EffectsManager,
  timeMs: number,
  aiOverlay?: AiOverlayState
): void {
  ctx.save();
  ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // 1. Warm sunlit cream-wood orchard jar interior
  drawJarInterior(ctx);

  // 2. Danger line & warning pulse / countdown gauge
  drawDangerLine(ctx, snapshot, timeMs);

  // 3. Aim guide line + dropper marker + held fruit while playing
  if (snapshot.status === 'playing') {
    drawDropperAndGuide(ctx, snapshot, timeMs, aiOverlay);
  }

  // 4. Soft grounded contact shadows beneath stacked fruits
  drawFruitShadows(ctx, snapshot);

  // 5. All physics fruits
  for (const fruit of snapshot.fruits) {
    drawFruit(ctx, fruit.tier, fruit.x, fruit.y, fruit.radius, fruit.angle, {
      scale: fruit.spawnScale,
      isDanger: fruit.isDanger,
    });
  }

  // 6. Juice particles, shockwaves, and score popups
  effects.render(ctx);

  // 7. Tactile wooden & glass side walls and floor on top edge
  drawJarFrame(ctx);

  ctx.restore();
}

function drawJarInterior(ctx: CanvasRenderingContext2D): void {
  const innerX = WALL_THICKNESS;
  const innerW = WORLD_WIDTH - WALL_THICKNESS * 2;
  const innerH = WORLD_HEIGHT - WALL_THICKNESS;

  // Base cream gradient (#FFF9ED -> #FEF3DC)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, innerH);
  bgGrad.addColorStop(0, '#FFFDF7');
  bgGrad.addColorStop(0.26, '#FFF9ED');
  bgGrad.addColorStop(0.75, '#FEF3DC');
  bgGrad.addColorStop(1, '#FBE6BE');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(innerX, 0, innerW, innerH);

  // Soft sunlit window rays drifting gently across the top-left interior
  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX, 0, innerW, innerH);
  ctx.clip();

  const rayGrad = ctx.createLinearGradient(innerX, 0, WORLD_WIDTH * 0.78, innerH * 0.7);
  rayGrad.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  rayGrad.addColorStop(0.45, 'rgba(254, 243, 199, 0.2)');
  rayGrad.addColorStop(1, 'rgba(254, 243, 199, 0)');
  ctx.fillStyle = rayGrad;
  ctx.beginPath();
  ctx.moveTo(innerX, 0);
  ctx.lineTo(innerX + 190, 0);
  ctx.lineTo(innerX + 340, innerH);
  ctx.lineTo(innerX + 70, innerH);
  ctx.closePath();
  ctx.fill();

  // Subtle decorative orchard dot texture in the warm cream background
  ctx.fillStyle = 'rgba(217, 160, 88, 0.08)';
  const spacing = 36;
  for (let row = 0; row * spacing < innerH; row++) {
    for (let col = 0; col * spacing < innerW; col++) {
      const px = innerX + col * spacing + (row % 2 === 0 ? 14 : 32);
      const py = row * spacing + 22;
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle vertical glass sheen along inner left & right walls
  const leftSheen = ctx.createLinearGradient(innerX, 0, innerX + 24, 0);
  leftSheen.addColorStop(0, 'rgba(180, 120, 50, 0.14)');
  leftSheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.28)');
  leftSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = leftSheen;
  ctx.fillRect(innerX, 0, 24, innerH);

  const rightSheen = ctx.createLinearGradient(WORLD_WIDTH - WALL_THICKNESS, 0, WORLD_WIDTH - WALL_THICKNESS - 22, 0);
  rightSheen.addColorStop(0, 'rgba(180, 120, 50, 0.14)');
  rightSheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.2)');
  rightSheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rightSheen;
  ctx.fillRect(WORLD_WIDTH - WALL_THICKNESS - 22, 0, 22, innerH);

  // Soft warm ambient shadow right along the jar floor
  const floorShadow = ctx.createLinearGradient(0, innerH - 28, 0, innerH);
  floorShadow.addColorStop(0, 'rgba(154, 98, 42, 0)');
  floorShadow.addColorStop(1, 'rgba(154, 98, 42, 0.16)');
  ctx.fillStyle = floorShadow;
  ctx.fillRect(innerX, innerH - 28, innerW, 28);

  // Subtle wood-top rim shade along y=0
  const topShade = ctx.createLinearGradient(0, 0, 0, 18);
  topShade.addColorStop(0, 'rgba(180, 128, 66, 0.08)');
  topShade.addColorStop(1, 'rgba(180, 128, 66, 0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(innerX, 0, innerW, 18);

  ctx.restore();
}

function drawDangerLine(
  ctx: CanvasRenderingContext2D,
  snapshot: GameSnapshot,
  timeMs: number
): void {
  const innerX = WALL_THICKNESS;
  const rightX = WORLD_WIDTH - WALL_THICKNESS;
  const innerW = rightX - innerX;

  const isActive = snapshot.dangerWarning || snapshot.dangerRatio > 0;
  const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.01);

  ctx.save();

  if (isActive) {
    // Pulsing warning gradient band
    const bandAlpha = 0.08 + pulse * 0.14 + snapshot.dangerRatio * 0.12;
    const bandGrad = ctx.createLinearGradient(0, DANGER_LINE_Y - 18, 0, DANGER_LINE_Y + 20);
    bandGrad.addColorStop(0, 'rgba(244, 63, 94, 0)');
    bandGrad.addColorStop(0.5, `rgba(244, 63, 94, ${bandAlpha.toFixed(3)})`);
    bandGrad.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = bandGrad;
    ctx.fillRect(innerX, DANGER_LINE_Y - 18, innerW, 38);

    // Bright pulsing coral-red dashed line
    ctx.strokeStyle = `rgba(244, 63, 94, ${(0.58 + pulse * 0.42).toFixed(3)})`;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -(timeMs * 0.025);
    ctx.beginPath();
    ctx.moveTo(innerX + 2, DANGER_LINE_Y);
    ctx.lineTo(rightX - 2, DANGER_LINE_Y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Active countdown progress bar + circular countdown arc badge
    if (snapshot.dangerRatio > 0) {
      const ratio = Math.max(0, Math.min(1, snapshot.dangerRatio));
      const barW = innerW - 76;
      const barH = 5;
      const barX = innerX + 18;
      const barY = DANGER_LINE_Y - 12;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      roundRect(ctx, barX, barY, barW, barH, 3);
      ctx.fill();

      const fillGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      fillGrad.addColorStop(0, '#FB7185');
      fillGrad.addColorStop(1, '#E11D48');
      ctx.fillStyle = fillGrad;
      roundRect(ctx, barX, barY, Math.max(6, barW * ratio), barH, 3);
      ctx.fill();

      // Circular countdown ring on the right side
      const cx = rightX - 28;
      const cy = DANGER_LINE_Y - 9;
      const cr = 10;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.beginPath();
      ctx.arc(cx, cy, cr + 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(244, 63, 94, 0.25)';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(cx, cy, cr - 1, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#E11D48';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        cr - 1,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (1 - ratio),
        false
      );
      ctx.stroke();

      // Exclamation mark inside warning badge
      ctx.fillStyle = '#E11D48';
      ctx.font = '900 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', cx, cy + 0.5);
    }
  } else {
    // Subtle calm dashed danger line
    ctx.strokeStyle = 'rgba(194, 120, 56, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(innerX + 4, DANGER_LINE_Y);
    ctx.lineTo(rightX - 4, DANGER_LINE_Y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Tiny edge notch markers on inner walls
  ctx.fillStyle = isActive ? '#F43F5E' : 'rgba(194, 120, 56, 0.38)';
  ctx.beginPath();
  ctx.moveTo(innerX, DANGER_LINE_Y - 4);
  ctx.lineTo(innerX + 6, DANGER_LINE_Y);
  ctx.lineTo(innerX, DANGER_LINE_Y + 4);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(rightX, DANGER_LINE_Y - 4);
  ctx.lineTo(rightX - 6, DANGER_LINE_Y);
  ctx.lineTo(rightX, DANGER_LINE_Y + 4);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawDropperAndGuide(
  ctx: CanvasRenderingContext2D,
  snapshot: GameSnapshot,
  timeMs: number,
  aiOverlay?: AiOverlayState
): void {
  const aiActive = Boolean(aiOverlay?.active);
  const aiIsRl = aiActive && aiOverlay?.mode === 'rl';
  const aiSearching = Boolean(aiActive && aiOverlay?.searching);
  const aiTargetX = aiActive && aiOverlay?.targetX !== null && aiOverlay?.targetX !== undefined
    ? aiOverlay.targetX
    : null;

  // Palette keeps heuristic mode 100% unchanged and switches RL mode to violet-magenta
  const railTint = aiIsRl ? 'rgba(168, 85, 247, 0.24)' : 'rgba(99, 102, 241, 0.2)';
  const accentPrimary = aiIsRl ? '#A855F7' : '#6366F1';
  const accentBright = aiIsRl ? '#EC4899' : '#06B6D4';
  const accentSparkSearch = aiIsRl ? '#F472B6' : '#22D3EE';
  const cloudFill = aiIsRl ? '#FDF4FF' : '#F5F7FF';
  const primaryRgb = aiIsRl ? '168, 85, 247' : '99, 102, 241';
  const brightRgb = aiIsRl ? '236, 72, 153' : '6, 182, 212';

  const tierMeta = FRUIT_TIERS[Math.max(0, Math.min(FRUIT_TIERS.length - 1, snapshot.currentTier))];
  const r = tierMeta.radius;
  const x = snapshot.dropperX;
  const bob = snapshot.canDrop ? Math.sin(timeMs * 0.005) * 1.4 : 0;
  const fruitY = DROPPER_Y + bob;

  // Estimate vertical contact Y for a super crisp aim guide stop point
  const floorY = WORLD_HEIGHT - WALL_THICKNESS - r;
  let landingY = floorY;
  for (const fruit of snapshot.fruits) {
    const dx = Math.abs(fruit.x - x);
    const minDist = fruit.radius + r;
    if (dx < minDist) {
      const contactY = fruit.y - Math.sqrt(minDist * minDist - dx * dx);
      if (contactY < landingY && contactY > DROPPER_Y) {
        landingY = contactY;
      }
    }
  }

  // Vertical dashed aim guide line
  const guideStartY = fruitY + r + 4;
  const guideEndY = Math.min(WORLD_HEIGHT - WALL_THICKNESS - 2, landingY + r * 0.92);
  if (guideEndY > guideStartY) {
    ctx.save();
    const guideGrad = ctx.createLinearGradient(0, guideStartY, 0, guideEndY);
    guideGrad.addColorStop(0, snapshot.canDrop ? 'rgba(180, 120, 50, 0.42)' : 'rgba(180, 120, 50, 0.16)');
    guideGrad.addColorStop(1, 'rgba(180, 120, 50, 0.08)');
    ctx.strokeStyle = guideGrad;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(x, guideStartY);
    ctx.lineTo(x, guideEndY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small faint landing preview ring right where the center will land
    if (snapshot.canDrop) {
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.2)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(x, landingY, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Cute orchard cloud/claw dropper rail at top
  ctx.save();
  const trackY = 12;
  ctx.fillStyle = aiActive ? railTint : 'rgba(180, 130, 74, 0.18)';
  roundRect(ctx, WALL_THICKNESS + 10, trackY - 2, WORLD_WIDTH - WALL_THICKNESS * 2 - 20, 4, 2);
  ctx.fill();

  // AI target lock-on marker + faint vertical preview tick on the top rail
  if (aiTargetX !== null) {
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.012);
    const clampedTargetX = Math.max(
      WALL_THICKNESS + 12,
      Math.min(WORLD_WIDTH - WALL_THICKNESS - 12, aiTargetX)
    );

    // Faint translucent vertical preview tick down from the rail
    const tickGrad = ctx.createLinearGradient(0, trackY + 6, 0, DANGER_LINE_Y - 4);
    tickGrad.addColorStop(0, `rgba(${brightRgb}, ${(0.34 + pulse * 0.18).toFixed(3)})`);
    tickGrad.addColorStop(0.55, `rgba(${primaryRgb}, 0.14)`);
    tickGrad.addColorStop(1, `rgba(${primaryRgb}, 0)`);
    ctx.strokeStyle = tickGrad;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(clampedTargetX, trackY + 7);
    ctx.lineTo(clampedTargetX, DANGER_LINE_Y - 4);
    ctx.stroke();
    ctx.setLineDash([]);

    // Soft halo behind lock-on diamond
    const targetGlow = ctx.createRadialGradient(
      clampedTargetX,
      trackY,
      1,
      clampedTargetX,
      trackY,
      11
    );
    targetGlow.addColorStop(0, `rgba(${brightRgb}, ${(0.45 + pulse * 0.25).toFixed(3)})`);
    targetGlow.addColorStop(1, `rgba(${primaryRgb}, 0)`);
    ctx.fillStyle = targetGlow;
    ctx.beginPath();
    ctx.arc(clampedTargetX, trackY, 11, 0, Math.PI * 2);
    ctx.fill();

    // Small glowing diamond chevron at aiOverlay.targetX
    ctx.fillStyle = accentBright;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(clampedTargetX, trackY - 5.5);
    ctx.lineTo(clampedTargetX + 5.2, trackY);
    ctx.lineTo(clampedTargetX, trackY + 6.5);
    ctx.lineTo(clampedTargetX - 5.2, trackY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Gentle claw pincer curves descending toward held fruit
  const cloudY = 12;
  ctx.strokeStyle = aiActive ? accentPrimary : '#9E622B';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 10, cloudY + 6);
  ctx.quadraticCurveTo(x - 18, DROPPER_Y - r * 0.45, x - (snapshot.canDrop ? 11 : 17), DROPPER_Y - r * 0.15);
  ctx.moveTo(x + 10, cloudY + 6);
  ctx.quadraticCurveTo(x + 18, DROPPER_Y - r * 0.45, x + (snapshot.canDrop ? 11 : 17), DROPPER_Y - r * 0.15);
  ctx.stroke();

  // Cute fluffy cream cloud cap marker
  if (aiActive) {
    const haloPulse = aiSearching ? 0.5 + 0.5 * Math.sin(timeMs * 0.016) : 0.35;
    const cloudHalo = ctx.createRadialGradient(x, cloudY + 1, 6, x, cloudY + 1, 28 + haloPulse * 5);
    cloudHalo.addColorStop(0, `rgba(${primaryRgb}, ${(0.28 + haloPulse * 0.22).toFixed(3)})`);
    cloudHalo.addColorStop(0.55, `rgba(${brightRgb}, ${(0.16 + haloPulse * 0.14).toFixed(3)})`);
    cloudHalo.addColorStop(1, `rgba(${brightRgb}, 0)`);
    ctx.fillStyle = cloudHalo;
    ctx.beginPath();
    ctx.arc(x, cloudY + 1, 28 + haloPulse * 5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(154, 98, 42, 0.15)';
  ctx.beginPath();
  ctx.ellipse(x, cloudY + 7, 22, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = aiActive ? cloudFill : '#FFFDF7';
  ctx.strokeStyle = aiActive ? accentPrimary : '#D9A76A';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(x - 10, cloudY + 3, 7, Math.PI * 0.5, Math.PI * 1.65);
  ctx.arc(x, cloudY - 1, 9, Math.PI * 1.05, Math.PI * 1.95);
  ctx.arc(x + 10, cloudY + 3, 7, Math.PI * 1.35, Math.PI * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Cute tiny glowing AI gem/antenna spark perched cleanly on the cloud (no top-edge clipping)
  if (aiActive) {
    const sparkPulse = aiSearching ? 0.5 + 0.5 * Math.sin(timeMs * 0.02) : 0.65;
    const dotY = cloudY + 1;

    const orbGlow = ctx.createRadialGradient(x, dotY, 0.5, x, dotY, 6 + sparkPulse * 2.5);
    orbGlow.addColorStop(0, '#FFFFFF');
    orbGlow.addColorStop(
      0.45,
      aiSearching ? `rgba(${brightRgb}, 0.92)` : `rgba(${primaryRgb}, 0.85)`
    );
    orbGlow.addColorStop(1, `rgba(${primaryRgb}, 0)`);
    ctx.fillStyle = orbGlow;
    ctx.beginPath();
    ctx.arc(x, dotY, 6 + sparkPulse * 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Crisp diamond spark core inside cloud center
    ctx.fillStyle = aiSearching ? accentSparkSearch : accentPrimary;
    ctx.beginPath();
    ctx.moveTo(x, dotY - 3.6);
    ctx.lineTo(x + 3.2, dotY);
    ctx.lineTo(x, dotY + 3.6);
    ctx.lineTo(x - 3.2, dotY);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, dotY, 1.15, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Held fruit soft shadow + fruit illustration
  const scale = snapshot.canDrop ? 1 : 0.84;
  const alpha = snapshot.canDrop ? 1 : 0.52;

  ctx.save();
  ctx.fillStyle = `rgba(120, 62, 18, ${(snapshot.canDrop ? 0.14 : 0.06).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(x, fruitY + r * 0.92 * scale, r * 0.62 * scale, r * 0.14 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  drawFruit(ctx, snapshot.currentTier, x, fruitY, r, 0, {
    scale,
    alpha,
  });
}

function drawFruitShadows(
  ctx: CanvasRenderingContext2D,
  snapshot: GameSnapshot
): void {
  ctx.save();
  const floorY = WORLD_HEIGHT - WALL_THICKNESS;

  for (const fruit of snapshot.fruits) {
    // Contact shadow offset down-right slightly for warm sunlit depth
    const sr = fruit.radius * fruit.spawnScale;
    ctx.fillStyle = 'rgba(120, 62, 18, 0.11)';
    ctx.beginPath();
    ctx.arc(fruit.x + 2, fruit.y + 4, sr * 0.96, 0, Math.PI * 2);
    ctx.fill();

    // Extra grounded ellipse when sitting near the floor
    const gap = floorY - (fruit.y + sr);
    if (gap < 18) {
      const k = Math.max(0, 1 - Math.max(0, gap) / 18);
      ctx.fillStyle = `rgba(92, 48, 12, ${(0.22 * k).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(fruit.x, floorY - 1, sr * 0.72 * k, 4.5 * k, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawJarFrame(ctx: CanvasRenderingContext2D): void {
  const w = WORLD_WIDTH;
  const h = WORLD_HEIGHT;
  const t = WALL_THICKNESS;

  // Left wooden wall
  const leftGrad = ctx.createLinearGradient(0, 0, t, 0);
  leftGrad.addColorStop(0, '#8A5220');
  leftGrad.addColorStop(0.35, '#C88D51');
  leftGrad.addColorStop(0.75, '#B07237');
  leftGrad.addColorStop(1, '#7A461B');
  ctx.fillStyle = leftGrad;
  ctx.fillRect(0, 0, t, h);

  // Right wooden wall
  const rightGrad = ctx.createLinearGradient(w - t, 0, w, 0);
  rightGrad.addColorStop(0, '#7A461B');
  rightGrad.addColorStop(0.25, '#C88D51');
  rightGrad.addColorStop(0.65, '#B07237');
  rightGrad.addColorStop(1, '#8A5220');
  ctx.fillStyle = rightGrad;
  ctx.fillRect(w - t, 0, t, h);

  // Floor beam
  const floorGrad = ctx.createLinearGradient(0, h - t, 0, h);
  floorGrad.addColorStop(0, '#7A461B');
  floorGrad.addColorStop(0.24, '#D3985B');
  floorGrad.addColorStop(0.72, '#B07237');
  floorGrad.addColorStop(1, '#6E3E16');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, h - t, w, t);

  // Crisp sunlit inner bevel highlights along the wood rim
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 244, 214, 0.42)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(t - 2, 2);
  ctx.lineTo(t - 2, h - t + 1);
  ctx.moveTo(w - t + 2, 2);
  ctx.lineTo(w - t + 2, h - t + 1);
  ctx.moveTo(t - 1, h - t + 2);
  ctx.lineTo(w - t + 1, h - t + 2);
  ctx.stroke();

  // Delicate wood grain dashes
  ctx.strokeStyle = 'rgba(92, 46, 12, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let y = 24; y < h - t; y += 72) {
    ctx.moveTo(4.5, y);
    ctx.lineTo(4.5, y + 34);
    ctx.moveTo(w - 5.5, y + 18);
    ctx.lineTo(w - 5.5, y + 50);
  }
  for (let x = 28; x < w - 36; x += 84) {
    ctx.moveTo(x, h - 5.5);
    ctx.lineTo(x + 42, h - 5.5);
  }
  ctx.stroke();

  // Cute rounded top cap highlights on left & right rims
  ctx.fillStyle = '#D99E62';
  roundRect(ctx, -1, 0, t + 2, 10, 4);
  ctx.fill();
  roundRect(ctx, w - t - 1, 0, t + 2, 10, 4);
  ctx.fill();

  ctx.strokeStyle = '#6E3E16';
  ctx.lineWidth = 1.5;
  roundRect(ctx, -0.5, 0.5, t + 1, 10, 4);
  ctx.stroke();
  roundRect(ctx, w - t - 0.5, 0.5, t + 1, 10, 4);
  ctx.stroke();
  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
