import { FRUIT_TIERS } from './constants';
import type { MergeEvent } from './types';

type ParticleShape = 'droplet' | 'circle' | 'star' | 'confetti';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  rotation: number;
  spin: number;
  shape: ParticleShape;
}

interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  lineWidth: number;
  color: string;
  life: number;
  maxLife: number;
}

interface ScorePopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  strokeColor: string;
  life: number;
  maxLife: number;
  scale: number;
}

const MAX_PARTICLES = 240;
const MAX_RINGS = 16;
const MAX_POPUPS = 18;

const RAINBOW_COLORS = [
  '#F43F5E',
  '#FB923C',
  '#FACC15',
  '#4ADE80',
  '#38BDF8',
  '#A78BFA',
  '#F472B6',
];

export class EffectsManager {
  private particles: Particle[] = [];
  private rings: ShockwaveRing[] = [];
  private popups: ScorePopup[] = [];

  spawnMergeBurst(event: MergeEvent): void {
    const isSuper = event.newTier >= 11;
    const isBigWatermelon = event.newTier === 10 || isSuper;
    const tierIndex = Math.max(0, Math.min(FRUIT_TIERS.length - 1, event.newTier));
    const tierMeta = FRUIT_TIERS[tierIndex];

    const primary = tierMeta.primaryColor;
    const secondary = tierMeta.secondaryColor;
    const baseRadius = tierMeta.radius;

    // 1. Expanding translucent shockwave ring(s)
    this.pushRing({
      x: event.x,
      y: event.y,
      radius: baseRadius * 0.42,
      maxRadius: baseRadius * (isSuper ? 2.4 : isBigWatermelon ? 2.0 : 1.75),
      lineWidth: isBigWatermelon ? 7 : 4.5,
      color: isSuper ? '#FACC15' : primary,
      life: 0,
      maxLife: isSuper ? 0.65 : isBigWatermelon ? 0.52 : 0.38,
    });

    if (isBigWatermelon || event.comboCount >= 2) {
      this.pushRing({
        x: event.x,
        y: event.y,
        radius: baseRadius * 0.25,
        maxRadius: baseRadius * (isSuper ? 1.8 : 1.45),
        lineWidth: 3,
        color: '#FFFBEB',
        life: 0,
        maxLife: 0.32,
      });
    }

    // 2. Juice droplet / sparkle / confetti particles
    const dropletCount = isSuper ? 26 : isBigWatermelon ? 22 : Math.min(20, 14 + Math.floor(tierIndex * 0.6));
    for (let i = 0; i < dropletCount; i++) {
      const angle = (Math.PI * 2 * i) / dropletCount + (Math.random() - 0.5) * 0.35;
      const speed = (105 + Math.random() * 190) * (isSuper ? 1.25 : isBigWatermelon ? 1.12 : 0.92);
      const color = isSuper
        ? RAINBOW_COLORS[i % RAINBOW_COLORS.length]
        : i % 3 === 0
          ? secondary
          : i % 5 === 0
            ? '#FFFFFF'
            : primary;

      const shape: ParticleShape = isSuper
        ? i % 3 === 0
          ? 'confetti'
          : i % 3 === 1
            ? 'star'
            : 'droplet'
        : isBigWatermelon && i % 4 === 0
          ? 'star'
          : i % 4 === 0
            ? 'circle'
            : 'droplet';

      this.pushParticle({
        x: event.x + Math.cos(angle) * baseRadius * 0.22,
        y: event.y + Math.sin(angle) * baseRadius * 0.22,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (isSuper ? 95 : 55),
        size: (shape === 'confetti' ? 6.5 : 4.2) + Math.random() * (isBigWatermelon ? 4.8 : 3.4),
        color,
        alpha: 1,
        life: 0,
        maxLife: (isSuper ? 0.92 : 0.58) + Math.random() * 0.32,
        gravity: shape === 'confetti' ? 240 : 480,
        drag: shape === 'confetti' ? 0.94 : 0.965,
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 10,
        shape,
      });
    }

    // Extra twinkling star burst for tier 10+ or combo >= 2
    const starCount = isSuper ? 14 : isBigWatermelon ? 10 : event.comboCount >= 2 ? 5 : 0;
    for (let i = 0; i < starCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 75 + Math.random() * 165;
      this.pushParticle({
        x: event.x,
        y: event.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 65,
        size: 5 + Math.random() * 4.5,
        color: isSuper ? RAINBOW_COLORS[i % RAINBOW_COLORS.length] : i % 2 === 0 ? '#FDE047' : '#FFFFFF',
        alpha: 1,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.28,
        gravity: 160,
        drag: 0.95,
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 7,
        shape: 'star',
      });
    }

    // 3. Floating score popup
    let text = `+${event.scoreAwarded}`;
    let subtext: string | undefined;
    let popupColor = '#FFFFFF';
    let strokeColor = '#9A3412';

    if (event.isFirstWatermelon) {
      text = `大西瓜达成! +${event.scoreAwarded}`;
      subtext = event.comboCount >= 2 ? `${event.comboCount}x 连击!` : undefined;
      popupColor = '#FEF08A';
      strokeColor = '#14532D';
    } else if (isSuper) {
      text = `双瓜大爆炸! +${event.scoreAwarded}`;
      subtext = event.comboCount >= 2 ? `${event.comboCount}x 连击!` : undefined;
      popupColor = '#FEF08A';
      strokeColor = '#BE123C';
    } else if (event.comboCount >= 2) {
      subtext = `${event.comboCount}x 连击!`;
      popupColor = '#FEF08A';
      strokeColor = '#B45309';
    }

    this.pushPopup({
      x: Math.max(72, Math.min(348, event.x)),
      y: Math.max(88, event.y - Math.min(baseRadius * 0.5, 42)),
      vy: isBigWatermelon ? -62 : -52,
      text,
      subtext,
      color: popupColor,
      strokeColor,
      life: 0,
      maxLife: event.isFirstWatermelon || isSuper ? 1.55 : event.comboCount >= 2 ? 1.15 : 0.88,
      scale: event.isFirstWatermelon || isSuper ? 1.18 : event.comboCount >= 2 ? 1.06 : 0.95,
    });
  }

  update(deltaMs: number): void {
    const dt = Math.min(Math.max(deltaMs, 0), 50) / 1000;
    if (dt === 0) return;

    // Update rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.life += dt;
      if (ring.life >= ring.maxLife) {
        this.rings.splice(i, 1);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      const dragFactor = Math.pow(p.drag, dt * 60);
      p.vx *= dragFactor;
      p.vy *= dragFactor;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.spin * dt;
      const t = p.life / p.maxLife;
      p.alpha = Math.max(0, 1 - t * t);
    }

    // Update popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life += dt;
      if (pop.life >= pop.maxLife) {
        this.popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= Math.pow(0.95, dt * 60);
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    // 1. Shockwave rings
    for (const ring of this.rings) {
      const t = ring.life / ring.maxLife;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const r = ring.radius + (ring.maxRadius - ring.radius) * easeOut;
      const alpha = Math.max(0, (1 - t) * 0.68);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1, ring.lineWidth * (1 - t * 0.72));
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.fillStyle = p.color;

      if (p.shape === 'droplet') {
        const angle = Math.atan2(p.vy, p.vx);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(p.size * 1.15, 0);
        ctx.quadraticCurveTo(0, -p.size * 0.65, -p.size * 0.9, 0);
        ctx.quadraticCurveTo(0, p.size * 0.65, p.size * 1.15, 0);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.62, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'star') {
        ctx.rotate(p.rotation);
        drawFourPointStar(ctx, p.size * 1.1, p.size * 0.42);
        ctx.fill();
      } else {
        ctx.rotate(p.rotation);
        ctx.fillRect(-p.size * 0.65, -p.size * 0.34, p.size * 1.3, p.size * 0.68);
      }

      ctx.restore();
    }

    // 3. Score popups
    for (const pop of this.popups) {
      const t = pop.life / pop.maxLife;
      const alpha = t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);
      const popIn = t < 0.14 ? 0.55 + (t / 0.14) * 0.6 : t < 0.28 ? 1.15 - ((t - 0.14) / 0.14) * 0.15 : 1;
      const currentScale = pop.scale * popIn;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pop.x, pop.y);
      ctx.scale(currentScale, currentScale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;

      if (pop.subtext) {
        ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
        ctx.strokeStyle = '#7C2D12';
        ctx.lineWidth = 3.6;
        ctx.strokeText(pop.subtext, 0, -18);
        ctx.fillStyle = '#FDE047';
        ctx.fillText(pop.subtext, 0, -18);
      }

      ctx.font = '900 20px -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      ctx.strokeStyle = pop.strokeColor;
      ctx.lineWidth = 4.6;
      ctx.strokeText(pop.text, 0, 0);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, 0, 0);

      ctx.restore();
    }
  }

  clear(): void {
    this.particles = [];
    this.rings = [];
    this.popups = [];
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  private pushRing(r: ShockwaveRing): void {
    if (this.rings.length >= MAX_RINGS) {
      this.rings.shift();
    }
    this.rings.push(r);
  }

  private pushPopup(p: ScorePopup): void {
    if (this.popups.length >= MAX_POPUPS) {
      this.popups.shift();
    }
    this.popups.push(p);
  }
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  outerR: number,
  innerR: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? outerR : innerR;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}
