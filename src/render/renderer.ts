import { ARENA_HEIGHT, ARENA_WIDTH, BARN_X, BARN_Y, bearingDeg, fpCos, fpSin } from '../engine/math';
import type { PlaneEntity, WorldSnapshot } from '../engine/types';
import type { BitmapFontMeta, LoadedAssets } from './assets';

export type GraphicsStyle = 'hd' | 'retro';
export type CameraStyle = 'full' | 'follow';

const SCALE = 6; // 256x208 -> 1536x1248 Full HD+ internal canvas
const SKY_COLOR = '#00CCFF';

interface VfxParticle {
  kind: 'flame' | 'smoke' | 'ember' | 'ground_fire' | 'vortex';
  wx: number; // world X (0..256)
  wy: number; // world Y (0..208)
  vx: number; // world units / sec
  vy: number;
  age: number;
  maxAge: number;
  sizeStart: number;
  sizeEnd: number;
  seed: number;
}

interface CrashSite {
  wx: number;
  wy: number;
  orientation: 2 | 3;
  age: number;
  maxAge: number;
}

function lerpWrapX(prev: number, curr: number, alpha: number): number {
  let diff = curr - prev;
  if (diff > 128) diff -= 256;
  else if (diff < -128) diff += 256;
  let v = prev + diff * alpha;
  if (v < 0) v += 256;
  if (v >= 256) v -= 256;
  return v;
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

export class GameRenderer {
  public graphicsStyle: GraphicsStyle = 'hd';
  public cameraStyle: CameraStyle = 'full';
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private assets: LoadedAssets;
  private victoryTick = 0;

  // 60 FPS dynamic fire, smoke, ground-wreck, pendulum chute & 2.5D motion state
  private particles: VfxParticle[] = [];
  private crashSites: CrashSite[] = [];
  private prevPlaneStates: [number, number] = [0, 0];
  private chuteSwing: [number, number] = [0, 0];
  private bankAmount: [number, number] = [0, 0];
  private shakeTimer = 0;
  private shakeMagnitude = 0;
  private lastVfxTime = performance.now();

  constructor(canvas: HTMLCanvasElement, assets: LoadedAssets) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas not supported');
    this.ctx = ctx;
    this.assets = assets;
    this.updateCanvasSize();
  }

  public setCameraStyle(style: CameraStyle): void {
    this.cameraStyle = style;
    this.updateCanvasSize();
  }

  public updateCanvasSize(): void {
    if (this.cameraStyle === 'follow') {
      this.canvas.width = 128 * SCALE;
      this.canvas.height = 128 * SCALE;
    } else {
      this.canvas.width = ARENA_WIDTH * SCALE;
      this.canvas.height = ARENA_HEIGHT * SCALE;
    }
  }

  public resetVictoryAnimation(): void {
    this.victoryTick = 0;
    this.particles = [];
    this.crashSites = [];
    this.prevPlaneStates = [0, 0];
    this.chuteSwing = [0, 0];
    this.bankAmount = [0, 0];
    this.shakeTimer = 0;
  }

  private getSprite(idx: number): { img: HTMLImageElement; scale: number } {
    if (this.graphicsStyle === 'hd' && this.assets.remaster.sprites[idx]) {
      return { img: this.assets.remaster.sprites[idx], scale: 1 };
    }
    return { img: this.assets.retro.sprites[idx], scale: SCALE };
  }

  private getPlane(idx: number): { img: HTMLImageElement; scale: number } {
    if (this.graphicsStyle === 'hd') {
      return { img: this.assets.remaster.planes[idx], scale: 1 };
    }
    return { img: this.assets.retro.planes[idx], scale: SCALE };
  }

  private drawImg(
    img: HTMLImageElement,
    assetScale: number,
    worldX: number,
    worldY: number,
    anchor: 'tl' | 'center' | 'bc' | 'tr' | 'rc' | 'lc' | 'tc' = 'tl'
  ): void {
    const w = img.width * assetScale;
    const h = img.height * assetScale;
    let dx = (this.graphicsStyle === 'retro' ? Math.round(worldX) : worldX) * SCALE;
    let dy = (this.graphicsStyle === 'retro' ? Math.round(worldY) : worldY) * SCALE;

    switch (anchor) {
      case 'center':
        dx -= w / 2;
        dy -= h / 2;
        break;
      case 'bc':
        dx -= w / 2;
        dy -= h;
        break;
      case 'tc':
        dx -= w / 2;
        break;
      case 'tr':
        dx -= w;
        break;
      case 'rc':
        dx -= w;
        dy -= h / 2;
        break;
      case 'lc':
        dy -= h / 2;
        break;
      case 'tl':
      default:
        break;
    }
    this.ctx.drawImage(img, dx, dy, w, h);
  }

  private drawWrapped(
    img: HTMLImageElement,
    assetScale: number,
    worldX: number,
    worldY: number,
    anchor: 'tl' | 'center' | 'bc' = 'center'
  ): void {
    this.drawImg(img, assetScale, worldX, worldY, anchor);
    if (worldX < 26) {
      this.drawImg(img, assetScale, worldX + ARENA_WIDTH, worldY, anchor);
    } else if (worldX > ARENA_WIDTH - 26) {
      this.drawImg(img, assetScale, worldX - ARENA_WIDTH, worldY, anchor);
    }
  }

  private drawBitmapDigits(
    fontKey: 'fzb' | 'fzr',
    text: string,
    worldX: number,
    worldY: number
  ): void {
    const font = this.assets.fonts[fontKey];
    const meta: BitmapFontMeta = font.meta;
    let cx = Math.round(worldX) * SCALE;
    const cy = Math.round(worldY) * SCALE;

    this.ctx.save();
    this.ctx.imageSmoothingEnabled = false;
    for (const ch of text) {
      const idx = meta.chars.indexOf(ch);
      if (idx === -1) {
        cx += (meta.cellW >> 1) * SCALE;
        continue;
      }
      const sx = (idx % meta.cols) * meta.cellW;
      const sy = Math.floor(idx / meta.cols) * meta.cellH;
      const glyphW = meta.widths[idx];
      this.ctx.drawImage(
        font.img,
        sx,
        sy,
        glyphW,
        meta.cellH,
        cx,
        cy,
        glyphW * SCALE,
        meta.cellH * SCALE
      );
      cx += glyphW * SCALE;
    }
    this.ctx.restore();
  }

  private drawBitmapText(
    text: string,
    worldX: number,
    worldY: number,
    align: 'left' | 'center' | 'right' = 'left'
  ): void {
    const font = this.assets.fonts.f;
    const meta = font.meta;
    const spaceW = meta.cellW >> 1;

    let totalW = 0;
    for (const ch of text) {
      if (ch === ' ') totalW += spaceW;
      else {
        const idx = meta.chars.indexOf(ch);
        if (idx >= 0) totalW += meta.widths[idx];
      }
    }

    let startX = worldX;
    if (align === 'center') startX -= totalW / 2;
    else if (align === 'right') startX -= totalW;

    let cx = Math.round(startX) * SCALE;
    const cy = Math.round(worldY) * SCALE;

    this.ctx.save();
    this.ctx.imageSmoothingEnabled = false;
    for (const ch of text) {
      if (ch === ' ') {
        cx += spaceW * SCALE;
        continue;
      }
      const idx = meta.chars.indexOf(ch);
      if (idx < 0) continue;
      const sx = (idx % meta.cols) * meta.cellW;
      const sy = Math.floor(idx / meta.cols) * meta.cellH;
      const gw = meta.widths[idx];
      this.ctx.drawImage(
        font.img,
        sx,
        sy,
        gw,
        meta.cellH,
        cx,
        cy,
        gw * SCALE,
        meta.cellH * SCALE
      );
      cx += gw * SCALE;
    }
    this.ctx.restore();
  }

  // --- 60 FPS Streaming Fire (2-Hit Slight vs 3-Hit Full Blaze), Smoke, Vortex & Pendulum Physics ---

  private stepVfxParticles(world: WorldSnapshot, interp: number): void {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.004, (now - this.lastVfxTime) / 1000));
    this.lastVfxTime = now;

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    }

    for (let idx = 0; idx < 2; idx++) {
      const p = world.planes[idx];
      const prevState = this.prevPlaneStates[idx];

      // Smooth 3D bank/roll foreshortening amount during turns
      const targetBank = p.state === 1 && p.turnCd > 0 ? 1 : 0;
      this.bankAmount[idx] += (targetBank - this.bankAmount[idx]) * Math.min(1, dt * 10);

      // Smooth physical pendulum swing for parachuting pilot
      const naturalSway = Math.sin(now * 0.0042 + idx * 2.1) * 0.13;
      const windSwing = p.pilotState === 2 ? -p.pilotVx * 0.0085 + naturalSway : 0;
      this.chuteSwing[idx] += (windSwing - this.chuteSwing[idx]) * Math.min(1, dt * 7);

      // Detect exact transition into ground crash (state === 2)
      if (p.state === 2 && prevState !== 2) {
        this.shakeTimer = 0.26;
        this.shakeMagnitude = 8.0;
        this.spawnGroundCrashBurst(p.x, p.y, p.orientation);
      }
      this.prevPlaneStates[idx] = p.state;

      if (!p.active || this.graphicsStyle !== 'hd') continue;

      const px = lerpWrapX(p.prevX, p.x, interp);
      const py = lerp(p.prevY, p.y, interp);
      const dirX = fpSin(p.angle) / 128;
      const dirY = -fpCos(p.angle) / 128;

      const engX = px + dirX * 6.0;
      const engY = py + dirY * 6.0;

      // High-speed dive wingtip air-vortex ribbons
      if (p.state === 1 && p.speed > 265 && Math.random() < dt * 40) {
        const perpX = -dirY;
        const perpY = dirX;
        const side = Math.random() < 0.5 ? 1 : -1;
        this.particles.push({
          kind: 'vortex',
          wx: px + perpX * side * 6.5 - dirX * 3,
          wy: py + perpY * side * 6.5 - dirY * 3,
          vx: -dirX * 8,
          vy: -dirY * 8,
          age: 0,
          maxAge: 0.24,
          sizeStart: 1.1,
          sizeEnd: 2.2,
          seed: 1,
        });
      }

      // 1 HIT: light grey engine exhaust wisps
      if (p.state < 2 && p.damage === 1) {
        if (Math.random() < dt * 24) {
          this.particles.push({
            kind: 'smoke',
            wx: engX + (Math.random() - 0.5) * 2.2,
            wy: engY + (Math.random() - 0.5) * 2.2,
            vx: -dirX * 14 + (Math.random() - 0.5) * 6,
            vy: -dirY * 14 - 7 + (Math.random() - 0.5) * 5,
            age: 0,
            maxAge: 0.6 + Math.random() * 0.3,
            sizeStart: 2.8,
            sizeEnd: 8.2,
            seed: 0.74, // light grey
          });
        }
      }

      // 2 HITS: SLIGHTLY ON FIRE (localized small engine-cowling flame + steady thin smoke)
      if (p.state < 2 && p.damage === 2) {
        if (Math.random() < dt * 32) {
          this.particles.push({
            kind: 'flame',
            wx: engX + (Math.random() - 0.5) * 1.8,
            wy: engY + (Math.random() - 0.5) * 1.8,
            vx: -dirX * (16 + Math.random() * 10) + (Math.random() - 0.5) * 6,
            vy: -dirY * (16 + Math.random() * 10) - 7 + (Math.random() - 0.5) * 6,
            age: 0,
            maxAge: 0.16 + Math.random() * 0.10,
            sizeStart: 2.2 + Math.random() * 1.0,
            sizeEnd: 0.6,
            seed: Math.random(),
          });
        }
        if (Math.random() < dt * 28) {
          this.particles.push({
            kind: 'smoke',
            wx: engX - dirX * 2.5 + (Math.random() - 0.5) * 2.5,
            wy: engY - dirY * 2.5 + (Math.random() - 0.5) * 2.5,
            vx: -dirX * 13 + (Math.random() - 0.5) * 7,
            vy: -dirY * 13 - 10 + (Math.random() - 0.5) * 5,
            age: 0,
            maxAge: 0.7 + Math.random() * 0.35,
            sizeStart: 3.2,
            sizeEnd: 9.2,
            seed: 0.36, // medium-dark grey smoke
          });
        }
      }

      // 3 HITS (state === 4): COMPLETELY ENGULFED IN FIRE & CRASHING!
      if (p.state === 4) {
        // 3 emitters across the entire airframe: engine nose, cockpit/wings, and tail
        const offsets = [6.0, 0.0, -5.5];
        for (const off of offsets) {
          if (Math.random() < dt * 52) {
            const ex = px + dirX * off + (Math.random() - 0.5) * 3.8;
            const ey = py + dirY * off + (Math.random() - 0.5) * 3.8;
            this.particles.push({
              kind: 'flame',
              wx: ex,
              wy: ey,
              vx: -dirX * (22 + Math.random() * 16) + (Math.random() - 0.5) * 12,
              vy: -dirY * (22 + Math.random() * 16) - 14 + (Math.random() - 0.5) * 10,
              age: 0,
              maxAge: 0.28 + Math.random() * 0.20,
              sizeStart: 5.2 + Math.random() * 2.6,
              sizeEnd: 1.2,
              seed: Math.random(),
            });
          }
        }

        // Dense billowing black smoke column trailing the blazing falling wreck
        if (Math.random() < dt * 65) {
          this.particles.push({
            kind: 'smoke',
            wx: px - dirX * 3 + (Math.random() - 0.5) * 5.0,
            wy: py - dirY * 3 + (Math.random() - 0.5) * 5.0,
            vx: -dirX * 12 + (Math.random() - 0.5) * 10,
            vy: -dirY * 12 - 15 + (Math.random() - 0.5) * 8,
            age: 0,
            maxAge: 0.85 + Math.random() * 0.45,
            sizeStart: 4.8,
            sizeEnd: 15.8,
            seed: 0.14, // thick soot black smoke
          });
        }

        // Showering embers
        if (Math.random() < dt * 55) {
          this.particles.push({
            kind: 'ember',
            wx: px + (Math.random() - 0.5) * 7,
            wy: py + (Math.random() - 0.5) * 7,
            vx: -dirX * 26 + (Math.random() - 0.5) * 30,
            vy: -dirY * 22 - 10 + (Math.random() - 0.5) * 28,
            age: 0,
            maxAge: 0.35 + Math.random() * 0.28,
            sizeStart: 1.5,
            sizeEnd: 0.4,
            seed: Math.random(),
          });
        }
      }
    }

    // Advance smoldering ground crash sites
    for (let i = this.crashSites.length - 1; i >= 0; i--) {
      const cs = this.crashSites[i];
      cs.age += dt;
      if (cs.age >= cs.maxAge) {
        this.crashSites.splice(i, 1);
        continue;
      }
      const lifeLeft = 1 - cs.age / cs.maxAge;
      if (this.graphicsStyle === 'hd' && Math.random() < dt * 48 * lifeLeft) {
        this.particles.push({
          kind: 'ground_fire',
          wx: cs.wx + (Math.random() - 0.5) * 12,
          wy: cs.wy - 1 + (Math.random() - 0.5) * 2,
          vx: (Math.random() - 0.5) * 10,
          vy: -20 - Math.random() * 18,
          age: 0,
          maxAge: 0.28 + Math.random() * 0.24,
          sizeStart: 5.4 * Math.max(0.45, lifeLeft),
          sizeEnd: 1.2,
          seed: Math.random(),
        });
      }
      if (this.graphicsStyle === 'hd' && Math.random() < dt * 28 * lifeLeft) {
        this.particles.push({
          kind: 'smoke',
          wx: cs.wx + (Math.random() - 0.5) * 11,
          wy: cs.wy - 4,
          vx: (Math.random() - 0.5) * 9,
          vy: -17 - Math.random() * 12,
          age: 0,
          maxAge: 0.95 + Math.random() * 0.4,
          sizeStart: 4.8,
          sizeEnd: 14.5,
          seed: 0.2,
        });
      }
    }

    // Advance all active particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += dt;
      if (pt.age >= pt.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.wx += pt.vx * dt;
      pt.wy += pt.vy * dt;
      if (pt.kind === 'smoke') {
        pt.vx *= 0.96;
        pt.vy -= 4.5 * dt;
      } else if (pt.kind === 'ember') {
        pt.vy += 28 * dt;
      }
    }
  }

  private spawnGroundCrashBurst(wx: number, wy: number, orientation: 2 | 3): void {
    this.crashSites.push({
      wx,
      wy,
      orientation,
      age: 0,
      maxAge: 1.9,
    });
    if (this.graphicsStyle !== 'hd') return;

    for (let i = 0; i < 22; i++) {
      const spread = (Math.random() - 0.5) * 42;
      this.particles.push({
        kind: 'ground_fire',
        wx: wx + (Math.random() - 0.5) * 11,
        wy: wy - Math.random() * 3,
        vx: spread,
        vy: -15 - Math.random() * 38,
        age: 0,
        maxAge: 0.28 + Math.random() * 0.26,
        sizeStart: 5.8 + Math.random() * 3.6,
        sizeEnd: 1.3,
        seed: Math.random(),
      });
    }
    for (let i = 0; i < 16; i++) {
      this.particles.push({
        kind: 'smoke',
        wx: wx + (Math.random() - 0.5) * 14,
        wy: wy - 2 - Math.random() * 4,
        vx: (Math.random() - 0.5) * 30,
        vy: -14 - Math.random() * 28,
        age: 0,
        maxAge: 0.75 + Math.random() * 0.55,
        sizeStart: 5.2,
        sizeEnd: 16.5,
        seed: 0.18 + Math.random() * 0.16,
      });
    }
  }

  private renderVfxSmokeLayer(): void {
    if (this.graphicsStyle !== 'hd') return;
    const ctx = this.ctx;
    ctx.save();
    for (const pt of this.particles) {
      if (pt.kind === 'vortex') {
        const t = pt.age / pt.maxAge;
        const r = lerp(pt.sizeStart, pt.sizeEnd, t) * SCALE;
        ctx.fillStyle = `rgba(255, 255, 255, ${((1 - t) * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.wx * SCALE, pt.wy * SCALE, r, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      if (pt.kind !== 'smoke') continue;
      const t = pt.age / pt.maxAge;
      const r = lerp(pt.sizeStart, pt.sizeEnd, t) * SCALE;
      const alpha = (1 - t) * (1 - t) * (pt.seed < 0.35 ? 0.65 : 0.44);
      const shade = Math.round(lerp(36, 208, pt.seed));
      ctx.fillStyle = `rgba(${shade}, ${shade + 4}, ${shade + 10}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(pt.wx * SCALE, pt.wy * SCALE, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 2.5D Altitude-Scaled Ground Shadows under Barn, Planes & Pilots */
  private render25DGroundShadows(world: WorldSnapshot, interp: number): void {
    if (this.graphicsStyle !== 'hd') return;
    const ctx = this.ctx;
    ctx.save();

    // Soft grounded shadow under the Red Barn base
    ctx.fillStyle = 'rgba(14, 34, 16, 0.36)';
    ctx.beginPath();
    ctx.ellipse((BARN_X + 17.5) * SCALE, 190.5 * SCALE, 19.5 * SCALE, 3.2 * SCALE, 0, 0, Math.PI * 2);
    ctx.fill();

    for (const p of world.planes) {
      if (!p.active) continue;
      if (p.state === 0 || p.state === 1 || p.state === 4) {
        const px = lerpWrapX(p.prevX, p.x, interp);
        const py = lerp(p.prevY, p.y, interp);
        const altFrac = Math.max(0, Math.min(1, (186 - py) / 175));
        const rx = lerp(14.5, 6.5, altFrac) * SCALE;
        const ry = lerp(2.5, 1.2, altFrac) * SCALE;
        const alpha = lerp(0.42, 0.08, altFrac);
        // Slight directional offset (+X) matching upper-left sunlight
        const sx = (px + altFrac * 10) * SCALE;
        ctx.fillStyle = `rgba(12, 30, 14, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(sx, 190.5 * SCALE, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (p.pilotState === 1 || p.pilotState === 2 || p.pilotState === 4 || p.pilotState === 5) {
        const pilotX = lerpWrapX(p.prevPilotX, p.pilotFpX >> 6, interp);
        const pilotY = lerp(p.prevPilotY, p.pilotFpY >> 6, interp);
        const altFrac = Math.max(0, Math.min(1, (186 - pilotY) / 175));
        const rx = lerp(5.2, 3.0, altFrac) * SCALE;
        const ry = lerp(1.5, 0.8, altFrac) * SCALE;
        const alpha = lerp(0.45, 0.1, altFrac);
        ctx.fillStyle = `rgba(12, 30, 14, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse((pilotX + altFrac * 6) * SCALE, 190.5 * SCALE, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private renderCrashWrecksAndFlames(): void {
    if (this.graphicsStyle !== 'hd') return;
    const ctx = this.ctx;

    // 1. Smoldering crumpled wreckage resting on the turf
    for (const cs of this.crashSites) {
      const fade = Math.min(1, (1 - cs.age / cs.maxAge) * 2.2);
      const cx = cs.wx * SCALE;
      const cy = cs.wy * SCALE;
      ctx.save();
      ctx.globalAlpha = fade;

      ctx.fillStyle = 'rgba(20, 16, 12, 0.58)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 4, 15.5 * SCALE, 2.5 * SCALE, 0, 0, Math.PI * 2);
      ctx.fill();

      const bodyColor = cs.orientation === 3 ? '#1D4ED8' : '#B91C1C';
      const wingColor = cs.orientation === 3 ? '#0284C7' : '#D97706';

      ctx.save();
      ctx.translate(cx, cy - 4);
      ctx.rotate(cs.orientation === 3 ? 0.28 : -0.28);
      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-11 * SCALE, -2.5 * SCALE, 20 * SCALE, 5 * SCALE, 6);
      ctx.fill();
      ctx.stroke();

      ctx.rotate(cs.orientation === 3 ? -0.55 : 0.55);
      ctx.fillStyle = wingColor;
      ctx.beginPath();
      ctx.roundRect(-8 * SCALE, -3 * SCALE, 16 * SCALE, 3 * SCALE, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    // 2. Layered licking flame tongues & glowing embers
    ctx.save();
    for (const pt of this.particles) {
      if (pt.kind !== 'flame' && pt.kind !== 'ground_fire' && pt.kind !== 'ember') continue;
      const t = pt.age / pt.maxAge;
      const x = pt.wx * SCALE;
      const y = pt.wy * SCALE;

      if (pt.kind === 'ember') {
        const er = Math.max(1.5, lerp(pt.sizeStart, pt.sizeEnd, t) * SCALE);
        ctx.fillStyle = t < 0.4 ? '#FEF08A' : '#F97316';
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(x, y, er, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const r = Math.max(1.8, lerp(pt.sizeStart, pt.sizeEnd, t) * SCALE);
      let color: string;
      if (t < 0.22) color = '#FFF9C4';
      else if (t < 0.48) color = '#FACC15';
      else if (t < 0.76) color = '#F97316';
      else color = '#DC2626';

      ctx.globalAlpha = Math.min(1, (1 - t) * 1.25);
      ctx.fillStyle = color;
      ctx.beginPath();
      const wobble = Math.sin(pt.seed * 20 + pt.age * 38) * r * 0.22;
      ctx.arc(x + wobble, y, r, 0, Math.PI * 2);
      ctx.fill();

      if (t < 0.48) {
        ctx.fillStyle = '#FEFCE8';
        ctx.beginPath();
        ctx.arc(x + wobble * 0.5, y + r * 0.1, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private renderStageBackground(): void {
    const ctx = this.ctx;
    if (this.graphicsStyle === 'hd') {
      ctx.drawImage(this.assets.remaster.background, 0, 0, ARENA_WIDTH * SCALE, ARENA_HEIGHT * SCALE);
      // Subtle warm directional sunlight atmospheric sheen from upper-left for 2.5D depth
      const sunGrad = ctx.createRadialGradient(
        180, 90, 20,
        240, 160, 760
      );
      sunGrad.addColorStop(0, 'rgba(255, 250, 220, 0.14)');
      sunGrad.addColorStop(1, 'rgba(255, 250, 220, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, ARENA_WIDTH * SCALE, ARENA_HEIGHT * SCALE);
    } else {
      ctx.fillStyle = SKY_COLOR;
      ctx.fillRect(0, 0, ARENA_WIDTH * SCALE, ARENA_HEIGHT * SCALE);
      for (let tx = 0; tx < ARENA_WIDTH; tx += 128) {
        this.drawImg(this.assets.retro.ground, SCALE, tx, 124, 'tl');
        this.drawImg(this.assets.retro.sky, SCALE, tx, 0, 'tl');
      }
    }
  }

  public renderSplash(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';
    this.renderStageBackground();

    const viewW = this.canvas.width / SCALE;
    const viewH = this.canvas.height / SCALE;
    const sp = this.getSprite(0);

    if (this.graphicsStyle === 'hd') {
      const cardSz = Math.min(this.canvas.width, this.canvas.height) * 0.78;
      const cx = (this.canvas.width - cardSz) / 2;
      const cy = (this.canvas.height - cardSz) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 18, 40, 0.55)';
      ctx.shadowBlur = 32;
      ctx.beginPath();
      ctx.roundRect(cx, cy, cardSz, cardSz, 24);
      ctx.clip();
      ctx.drawImage(sp.img, cx, cy, cardSz, cardSz);
      ctx.restore();
    } else {
      this.drawImg(sp.img, sp.scale, viewW / 2, viewH / 2 - 6, 'center');
    }
    ctx.restore();
  }

  public renderWorld(world: WorldSnapshot, alpha: number, localIndex: 0 | 1 = 0): void {
    if (world.winnerIndex !== -1) {
      this.renderVictoryParade(world);
      return;
    }

    const ctx = this.ctx;
    const interp = this.graphicsStyle === 'hd' ? Math.max(0, Math.min(1, alpha)) : 1;

    this.stepVfxParticles(world, interp);

    const viewW = this.cameraStyle === 'follow' ? 128 : ARENA_WIDTH;
    const viewH = this.cameraStyle === 'follow' ? 128 : ARENA_HEIGHT;

    let camX = 0;
    let camY = 0;
    const localPlane = world.planes[localIndex];
    if (this.cameraStyle === 'follow') {
      const focusX =
        localPlane.pilotState === 0
          ? lerpWrapX(localPlane.prevX, localPlane.x, interp)
          : lerpWrapX(localPlane.prevPilotX, localPlane.pilotFpX >> 6, interp);
      const focusY =
        localPlane.pilotState === 0
          ? lerp(localPlane.prevY, localPlane.y, interp)
          : lerp(localPlane.prevPilotY, localPlane.pilotFpY >> 6, interp);

      camX = Math.max(0, Math.min(ARENA_WIDTH - viewW, focusX - viewW / 2));
      camY = Math.max(0, Math.min(ARENA_HEIGHT - viewH, focusY - viewH / 2));
      if (this.graphicsStyle === 'retro') {
        camX = Math.round(camX);
        camY = Math.round(camY);
      }
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0 && this.graphicsStyle === 'hd') {
      const decay = this.shakeTimer / 0.26;
      shakeX = (Math.random() - 0.5) * 2 * this.shakeMagnitude * decay;
      shakeY = (Math.random() - 0.5) * 2 * this.shakeMagnitude * decay;
    }

    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    ctx.translate(-camX * SCALE + shakeX, -camY * SCALE + shakeY);

    // 1. Panorama / Tiles
    this.renderStageBackground();

    // 2. 2.5D Dynamic Altitude Ground Shadows on runway grass!
    this.render25DGroundShadows(world, interp);

    // 3. Zeppelin & Live 2-Digit Scoreboard
    const zepX = (world.zeppelinFpX + 16 * interp) / 64;
    const zep = this.getSprite(57);
    this.drawImg(zep.img, zep.scale, zepX, world.zeppelinY, 'tl');
    this.renderZeppelinBoard(zepX, world.zeppelinY, world.planes[0].score, world.planes[1].score);

    // 4. Soft 60fps Smoke & Wingtip Vortex Layer behind planes
    this.renderVfxSmokeLayer();

    // 5. Central Barn
    const barn = this.getSprite(1);
    if (this.graphicsStyle === 'hd') {
      this.drawImg(barn.img, barn.scale, BARN_X + 17.5, 190, 'bc');
    } else {
      this.drawImg(barn.img, barn.scale, BARN_X, BARN_Y, 'tl');
    }

    // 6. Planes, Natural Pendulum Pilots & Tracer Bullets
    for (let idx = 1; idx >= 0; idx--) {
      const p = world.planes[idx];
      if (!p.active) continue;
      this.renderPlaneAndPilot(p, interp);
    }

    // 7. Ground Crash Wrecks & Dynamic 60fps Licking Flames!
    this.renderCrashWrecksAndFlames();

    // 8. Foreground Cover Clouds (with subtle 2.5D volumetric translucency)
    const cloudImg = this.graphicsStyle === 'hd' ? this.assets.remaster.cloud : this.assets.retro.cloud;
    const cloudScale = this.graphicsStyle === 'hd' ? 1 : SCALE;
    ctx.save();
    if (this.graphicsStyle === 'hd') ctx.globalAlpha = 0.94;
    for (const c of world.clouds) {
      this.drawImg(cloudImg, cloudScale, c.x, c.y, 'center');
    }
    ctx.restore();

    // 9. Bouncing Mechanical Wreckage Debris
    for (const sp of world.sparks) {
      if (sp.fpX === -1) continue;
      const sx = sp.fpX >> 5;
      const sy = sp.fpY >> 5;
      const sparkSp = this.getSprite(sp.spriteIdx);
      this.drawImg(sparkSp.img, sparkSp.scale, sx, sy, 'bc');
    }

    ctx.restore();

    // 10. Follow-Cam HUD
    if (this.cameraStyle === 'follow') {
      const radarW = (viewW * viewW) / 255;
      const radarX = (camX * (viewW - radarW)) / (255 - viewW);
      ctx.fillStyle = '#660000';
      ctx.fillRect(0, (viewH - 2) * SCALE, viewW * SCALE, 2 * SCALE);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(radarX * SCALE, (viewH - 2) * SCALE, radarW * SCALE, 2 * SCALE);

      const enemy = world.planes[localIndex === 0 ? 1 : 0];
      const ex = enemy.pilotState === 0 ? enemy.x : enemy.pilotFpX >> 6;
      const ey = enemy.pilotState === 0 ? enemy.y : enemy.pilotFpY >> 6;
      const onScreen = ex >= camX - 8 && ex <= camX + viewW + 8 && ey >= camY - 8 && ey <= camY + viewH + 8;
      if (!onScreen) {
        const lx = localPlane.pilotState === 0 ? localPlane.x : localPlane.pilotFpX >> 6;
        const ly = localPlane.pilotState === 0 ? localPlane.y : localPlane.pilotFpY >> 6;
        const ang = bearingDeg(lx, ly, ex, ey);
        if (ang >= 45 && ang < 135) {
          const ay = Math.max(6, Math.min(viewH - 6, ey - camY));
          const ar = this.getSprite(63);
          this.drawImg(ar.img, ar.scale, viewW - 1, ay, 'rc');
        } else if (ang >= 135 && ang < 225) {
          const ax = Math.max(6, Math.min(viewW - 6, ex - camX));
          const ar = this.getSprite(61);
          this.drawImg(ar.img, ar.scale, ax, viewH - 3, 'bc');
        } else if (ang >= 225 && ang < 315) {
          const ay = Math.max(6, Math.min(viewH - 6, ey - camY));
          const ar = this.getSprite(62);
          this.drawImg(ar.img, ar.scale, 1, ay, 'lc');
        } else {
          const ax = Math.max(6, Math.min(viewW - 6, ex - camX));
          const ar = this.getSprite(60);
          this.drawImg(ar.img, ar.scale, ax, 1, 'tc');
        }
      }
    }

    // 11. Center Score Flash ("0 - 0")
    if (world.scoreFlashTimer > 0) {
      const scoreText = `${world.planes[0].score} - ${world.planes[1].score}`;
      if (this.graphicsStyle === 'hd') {
        ctx.save();
        ctx.font = '900 52px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 8;
        ctx.strokeStyle = 'rgba(8, 28, 52, 0.9)';
        ctx.strokeText(scoreText, this.canvas.width / 2, this.canvas.height * 0.34);
        ctx.fillStyle = '#FFF59D';
        ctx.fillText(scoreText, this.canvas.width / 2, this.canvas.height * 0.34);
        ctx.restore();
      } else {
        this.drawBitmapText(scoreText, viewW / 2, viewH / 2 - 4, 'center');
      }
    }

    // 12. Speech-Bubble Character Taunt
    if (world.taunt) {
      this.renderTauntBubble(world.taunt.portraitIdx, world.taunt.orientation, world.taunt.text, viewW);
    }

    ctx.restore();
  }

  private renderZeppelinBoard(zepX: number, zepY: number, blueScore: number, redScore: number): void {
    const ctx = this.ctx;
    const blueStr = String(Math.min(99, blueScore)).padStart(2, '0');
    const redStr = String(Math.min(99, redScore)).padStart(2, '0');

    if (this.graphicsStyle === 'hd') {
      const rect = this.assets.remaster.zeppelinBoard;
      const bx = (zepX + rect.x) * SCALE;
      const by = (zepY + rect.y) * SCALE;
      const bw = rect.w * SCALE;
      const bh = rect.h * SCALE;

      ctx.save();
      ctx.font = `900 ${Math.round(bh * 0.78)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = '#0277BD';
      ctx.fillText(blueStr, bx + bw * 0.25, by + bh * 0.54);

      ctx.fillStyle = '#C62828';
      ctx.fillText(redStr, bx + bw * 0.75, by + bh * 0.54);
      ctx.restore();
      return;
    }

    const wx = zepX + 15;
    const wy = zepY + 7;
    const x = Math.round(wx) * SCALE;
    const y = Math.round(wy) * SCALE;
    for (const offset of [0, 13]) {
      ctx.fillStyle = '#E6E3E3';
      ctx.fillRect(x + offset * SCALE, y, 12 * SCALE, 5 * SCALE);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + offset * SCALE, y + 5 * SCALE, 12 * SCALE, 5 * SCALE);
    }
    this.drawBitmapDigits('fzb', blueStr, wx + 2, wy + 1);
    this.drawBitmapDigits('fzr', redStr, wx + 15, wy + 1);
  }

  private renderPlaneAndPilot(p: PlaneEntity, interp: number): void {
    const ctx = this.ctx;
    const now = performance.now();
    const px = lerpWrapX(p.prevX, p.x, interp);
    const py = lerp(p.prevY, p.y, interp);

    // Grass & dirt bullet impact splash
    if (p.dirtHitX !== 255) {
      const dirt = this.getSprite(30 + Math.min(4, p.dirtHitFrame));
      this.drawImg(dirt.img, dirt.scale, p.dirtHitX, p.dirtHitY, 'bc');
    }

    // Bullets — sleek directional WWI metallic tracer rounds interpolated smoothly at 60/120fps
    for (const b of p.bullets) {
      if (b.y === 255) continue;
      const stepDx = (fpSin(b.angle) * 10) >> 7;
      const stepDy = -((fpCos(b.angle) * 10) >> 7);
      const back = this.graphicsStyle === 'hd' && b.age > 1 ? 1 - interp : 0;
      const bx = (b.x - stepDx * back + 1.5) * SCALE;
      const by = (b.y - stepDy * back + 1.5) * SCALE;
      if (this.graphicsStyle === 'hd') {
        const rad = (b.angle * Math.PI) / 180;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rad);

        const grad = ctx.createLinearGradient(0, 2, 0, 24);
        grad.addColorStop(0, 'rgba(255, 252, 235, 0.72)');
        grad.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, 2);
        ctx.lineTo(0, 24);
        ctx.stroke();

        ctx.fillStyle = '#EAB308';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(2.4, -2);
        ctx.lineTo(2.4, 5);
        ctx.lineTo(-2.4, 5);
        ctx.lineTo(-2.4, -2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FEF9C3';
        ctx.beginPath();
        ctx.moveTo(0, -6.5);
        ctx.lineTo(1.2, -1.5);
        ctx.lineTo(-1.2, -1.5);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      } else {
        ctx.fillStyle = '#FF6600';
        ctx.fillRect(b.x * SCALE, b.y * SCALE, 3 * SCALE, 3 * SCALE);
        ctx.fillStyle = '#FFFF00';
        ctx.fillRect((b.x + 1) * SCALE, (b.y + 1) * SCALE, SCALE, SCALE);
      }
    }

    // Retro-mode sprite smoke fallback
    if (this.graphicsStyle === 'retro' && ((p.state < 2 && p.damage > 0) || p.state === 4)) {
      for (const sm of p.smoke) {
        if (sm.x === -1) continue;
        const smSp = this.getSprite(9 + Math.min(4, sm.frame));
        this.drawImg(smSp.img, smSp.scale, sm.x, sm.y, 'center');
      }
    }

    // Plane body: takeoff (0), flight (1), AND crippled blazing nosedive (4)
    if (p.state === 0 || p.state === 1 || p.state === 4) {
      const spriteIdx = p.orientation === 3 ? p.frame + 16 : p.frame;
      const pl = this.getPlane(spriteIdx);

      // Warm radial firelight aura around a completely engulfed 3-hit plane!
      if (this.graphicsStyle === 'hd' && p.state === 4) {
        ctx.save();
        const fGrad = ctx.createRadialGradient(px * SCALE, py * SCALE, 8, px * SCALE, py * SCALE, 18 * SCALE);
        fGrad.addColorStop(0, 'rgba(255, 160, 20, 0.42)');
        fGrad.addColorStop(1, 'rgba(255, 80, 0, 0)');
        ctx.fillStyle = fGrad;
        ctx.beginPath();
        ctx.arc(px * SCALE, py * SCALE, 18 * SCALE, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (this.graphicsStyle === 'hd') {
        const bank = this.bankAmount[p.index];
        const isInvincible = p.invincibleTicks > 0 && p.state < 2;
        const drawPlaneAt = (wx: number) => {
          ctx.save();
          ctx.translate(wx * SCALE, py * SCALE);

          // Spawn invincibility shimmer ring so both players see spawn protection clearly
          if (isInvincible) {
            const pulse = 0.45 + 0.35 * Math.sin(now * 0.018);
            const shieldR = 14.5 * SCALE;
            ctx.save();
            ctx.strokeStyle =
              p.orientation === 3
                ? `rgba(56, 189, 248, ${pulse.toFixed(3)})`
                : `rgba(251, 113, 133, ${pulse.toFixed(3)})`;
            ctx.fillStyle =
              p.orientation === 3
                ? `rgba(56, 189, 248, ${(pulse * 0.22).toFixed(3)})`
                : `rgba(251, 113, 133, ${(pulse * 0.22).toFixed(3)})`;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(0, 0, shieldR, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            ctx.globalAlpha = 0.72 + 0.28 * Math.sin(now * 0.025);
          }

          // Subtle 3D roll/bank foreshortening when turning + slight shudder when plunging in flames
          const shudder = p.state === 4 ? Math.sin(now * 0.06) * 0.08 : 0;
          if (shudder !== 0) ctx.rotate(shudder);
          if (bank > 0.01) {
            ctx.scale(1, 1 - bank * 0.12);
          }
          const w = pl.img.width * pl.scale;
          const h = pl.img.height * pl.scale;
          ctx.drawImage(pl.img, -w / 2, -h / 2, w, h);

          // Animated 60fps translucent spinning propeller glint at nose spinner
          if (p.speed > 20 && p.state !== 4) {
            const rad = (p.angle * Math.PI) / 180;
            const pulse = 0.55 + 0.45 * Math.abs(Math.sin(now * 0.045 + p.index));
            ctx.save();
            ctx.rotate(rad);
            ctx.fillStyle = `rgba(235, 248, 255, ${(0.28 * pulse).toFixed(3)})`;
            ctx.beginPath();
            ctx.ellipse(0, -10.5 * SCALE, 1.4 * SCALE, 4.5 * SCALE * pulse, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          ctx.restore();
        };

        drawPlaneAt(px);
        if (px < 26) drawPlaneAt(px + ARENA_WIDTH);
        else if (px > ARENA_WIDTH - 26) drawPlaneAt(px - ARENA_WIDTH);
      } else {
        this.drawWrapped(pl.img, pl.scale, px, py, 'center');
      }

      // Crisp muzzle flash glint right at propeller gun when firing
      if (this.graphicsStyle === 'hd' && p.fireCd >= 9 && p.state === 1) {
        const mx = (px + (fpSin(p.angle) * 12) / 128) * SCALE;
        const my = (py - (fpCos(p.angle) * 12) / 128) * SCALE;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate((p.angle * Math.PI) / 180);
        ctx.fillStyle = 'rgba(254, 240, 138, 0.88)';
        ctx.beginPath();
        ctx.moveTo(0, -14);
        ctx.lineTo(4.5, 0);
        ctx.lineTo(-4.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else if (p.state === 2 && p.frame < 7 && this.graphicsStyle === 'retro') {
      const exSp = this.getSprite(2 + p.frame);
      this.drawWrapped(exSp.img, exSp.scale, p.x, p.y, 'center');
    }

    if (this.graphicsStyle === 'retro' && ((p.state < 2 && p.damage === 2) || p.state === 4)) {
      const fireSp = this.getSprite(14 + (p.fireAnim % 3));
      this.drawWrapped(fireSp.img, fireSp.scale, px, py, 'center');
    }

    // Ejected pilot & natural pendulum parachute!
    if (p.pilotState !== 0) {
      const pilotX = lerpWrapX(p.prevPilotX, p.pilotFpX >> 6, interp);
      const pilotY = lerp(p.prevPilotY, p.pilotFpY >> 6, interp);

      if (this.graphicsStyle === 'hd') {
        const drawHdPilotAt = (wx: number) => {
          if (p.pilotState === 2) {
            // Natural physical pendulum swing: canopy + harness + dangling pilot pivot around canopy apex!
            const swing = this.chuteSwing[p.index];
            const pivotX = wx * SCALE;
            const pivotY = (pilotY - 21) * SCALE;
            const chuteSp = this.getSprite(28); // centered canopy rotated smoothly by swing!
            const hangPilot = this.getSprite(21);

            ctx.save();
            ctx.translate(pivotX, pivotY);
            ctx.rotate(swing);
            ctx.drawImage(
              chuteSp.img,
              -chuteSp.img.width / 2,
              -chuteSp.img.height * 0.15,
              chuteSp.img.width,
              chuteSp.img.height
            );
            // Thin riser straps linking canopy harness ring directly to pilot's raised hands
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(0, chuteSp.img.height * 0.72);
            ctx.lineTo(-10, 14.5 * SCALE - 16);
            ctx.moveTo(0, chuteSp.img.height * 0.72);
            ctx.lineTo(10, 14.5 * SCALE - 16);
            ctx.stroke();
            // Dangling pilot below harness with subtle secondary sway
            ctx.translate(0, 16.5 * SCALE);
            ctx.rotate(swing * 0.22);
            ctx.drawImage(
              hangPilot.img,
              -hangPilot.img.width / 2,
              -hangPilot.img.height / 2,
              hangPilot.img.width,
              hangPilot.img.height
            );
            ctx.restore();

            this.drawPilotTeamDot(wx, pilotY - 25, p.orientation);
          } else if (p.pilotState === 1 || p.pilotState === 5) {
            // Freefall / shot-out chute tumbling naturally through the air!
            const fallSp = this.getSprite(22);
            const spin = p.pilotState === 5
              ? (now * 0.012) * (p.orientation === 3 ? 1 : -1)
              : Math.sin(now * 0.01) * 0.42;
            ctx.save();
            ctx.translate(wx * SCALE, pilotY * SCALE);
            ctx.rotate(spin);
            ctx.drawImage(
              fallSp.img,
              -fallSp.img.width / 2,
              -fallSp.img.height / 2,
              fallSp.img.width,
              fallSp.img.height
            );
            ctx.restore();
            this.drawPilotTeamDot(wx, pilotY - 10, p.orientation);
          } else if (p.pilotState === 4) {
            // Sprinting across grass toward barn with natural stride bob & forward lean
            const runSp = this.getSprite(21 + Math.min(5, Math.max(2, p.pilotFrame)));
            const bob = -Math.abs(Math.sin(now * 0.018)) * 2.0;
            const lean = p.pilotFrame >= 4 ? 0.1 : -0.1;
            ctx.save();
            ctx.translate(wx * SCALE, (pilotY + bob) * SCALE);
            ctx.rotate(lean);
            ctx.drawImage(
              runSp.img,
              -runSp.img.width / 2,
              -runSp.img.height / 2,
              runSp.img.width,
              runSp.img.height
            );
            ctx.restore();
            this.drawPilotTeamDot(wx, pilotY - 10, p.orientation);
          } else if (p.pilotState === 3) {
            // Ascending angel with soft golden aura & gentle float bob
            const angSp = this.getSprite(17 + Math.min(3, p.pilotFrame));
            const floatX = Math.sin(now * 0.008) * 1.8;
            ctx.save();
            const gGrad = ctx.createRadialGradient(
              (wx + floatX) * SCALE, pilotY * SCALE, 4,
              (wx + floatX) * SCALE, pilotY * SCALE, 9 * SCALE
            );
            gGrad.addColorStop(0, 'rgba(254, 249, 195, 0.5)');
            gGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
            ctx.fillStyle = gGrad;
            ctx.beginPath();
            ctx.arc((wx + floatX) * SCALE, pilotY * SCALE, 9 * SCALE, 0, Math.PI * 2);
            ctx.fill();
            ctx.drawImage(
              angSp.img,
              (wx + floatX) * SCALE - angSp.img.width / 2,
              pilotY * SCALE - angSp.img.height / 2
            );
            ctx.restore();
          }
        };

        drawHdPilotAt(pilotX);
        if (pilotX < 26) drawHdPilotAt(pilotX + ARENA_WIDTH);
        else if (pilotX > ARENA_WIDTH - 26) drawHdPilotAt(pilotX - ARENA_WIDTH);
      } else {
        if (p.pilotState === 2) {
          const chuteSp = this.getSprite(27 + p.chuteTilt);
          this.drawWrapped(chuteSp.img, chuteSp.scale, pilotX, pilotY - 10, 'center');
        }
        if (p.pilotState === 1 || p.pilotState === 2 || p.pilotState === 4 || p.pilotState === 5) {
          const pilSp = this.getSprite(21 + Math.min(5, p.pilotFrame));
          this.drawWrapped(pilSp.img, pilSp.scale, pilotX, pilotY, 'center');
        } else if (p.pilotState === 3) {
          const angSp = this.getSprite(17 + Math.min(3, p.pilotFrame));
          this.drawWrapped(angSp.img, angSp.scale, pilotX, pilotY, 'center');
        }
      }
    }
  }

  private drawPilotTeamDot(wx: number, wy: number, orientation: 2 | 3): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = orientation === 3 ? '#00E5FF' : '#FF3B30';
    ctx.strokeStyle = '#0B192C';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(wx * SCALE, wy * SCALE, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private renderTauntBubble(
    portraitIdx: number,
    orientation: 2 | 3,
    text: string,
    viewW: number
  ): void {
    const ctx = this.ctx;
    const cleanText = text.replace(/^[^A-Za-z0-9"-]+/, '');

    if (this.graphicsStyle === 'hd') {
      const cardW = 128 * SCALE;
      const cardH = 38 * SCALE;
      const bx = (orientation === 3 ? 4 : viewW - 132) * SCALE;
      const by = 4 * SCALE;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 18, 36, 0.45)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = 'rgba(255, 253, 246, 0.96)';
      ctx.strokeStyle = orientation === 3 ? '#0288D1' : '#D32F2F';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.roundRect(bx, by, cardW, cardH, 16);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const pSp = this.getSprite(portraitIdx);
      const pSz = cardH - 20;
      const px = orientation === 3 ? bx + 10 : bx + cardW - pSz - 10;
      const py = by + 10;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(px, py, pSz, pSz, 10);
      ctx.clip();
      ctx.drawImage(pSp.img, px, py, pSz, pSz);
      ctx.restore();

      ctx.save();
      const textX = orientation === 3 ? px + pSz + 18 : bx + 18;
      const maxW = cardW - pSz - 46;
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      ctx.textBaseline = 'top';

      const words = cleanText.split(/\s+/);
      const lines: string[] = [];
      let cur = '';
      for (const w of words) {
        const test = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(test).width > maxW && cur) {
          lines.push(cur);
          cur = w;
        } else {
          cur = test;
        }
      }
      if (cur) lines.push(cur);

      const startY = by + (cardH - Math.min(4, lines.length) * 34) / 2;
      lines.slice(0, 4).forEach((ln, idx) => {
        ctx.fillText(ln, textX, startY + idx * 34);
      });
      ctx.restore();
      return;
    }

    const boxW = 124;
    const boxH = 40;
    const bx = orientation === 3 ? 3 : viewW - boxW - 3;
    const by = 3;
    this.drawImg(this.assets.retro.tauntBox, SCALE, bx, by, 'tl');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect((bx + 4) * SCALE, (by + 2) * SCALE, (boxW - 7) * SCALE, (boxH - 4) * SCALE);
    const portrait = this.assets.retro.sprites[portraitIdx];
    if (orientation === 3) this.drawImg(portrait, SCALE, bx + 4, by + 4, 'tl');
    else this.drawImg(portrait, SCALE, bx + boxW - 4, by + 4, 'tr');

    ctx.save();
    const textX = orientation === 3 ? (bx + 40) * SCALE : (bx + 8) * SCALE;
    const maxW = (boxW - 48) * SCALE;
    ctx.fillStyle = '#181824';
    ctx.font = '700 28px ui-monospace, monospace';
    ctx.textBaseline = 'top';
    const words = cleanText.split(/\s+/);
    let cur = '';
    const lines: string[] = [];
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > maxW && cur) {
        lines.push(cur);
        cur = w;
      } else cur = test;
    }
    if (cur) lines.push(cur);
    lines.slice(0, 4).forEach((ln, i) => ctx.fillText(ln, textX, (by + 6) * SCALE + i * 36));
    ctx.restore();
  }

  private renderVictoryParade(world: WorldSnapshot): void {
    this.victoryTick++;
    const ctx = this.ctx;
    const viewW = this.canvas.width / SCALE;

    const winner = world.planes[world.winnerIndex === 1 ? 1 : 0];
    const loser = world.planes[world.winnerIndex === 1 ? 0 : 1];

    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';

    if (this.graphicsStyle === 'hd') {
      const scrollPx = (this.victoryTick * 6) % (ARENA_WIDTH * SCALE);
      ctx.drawImage(this.assets.remaster.background, -scrollPx, 0, ARENA_WIDTH * SCALE, ARENA_HEIGHT * SCALE);
      ctx.drawImage(
        this.assets.remaster.background,
        ARENA_WIDTH * SCALE - scrollPx,
        0,
        ARENA_WIDTH * SCALE,
        ARENA_HEIGHT * SCALE
      );
    } else {
      ctx.fillStyle = SKY_COLOR;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      const scroll = (this.victoryTick * 1.5) % 128;
      ctx.save();
      ctx.translate(-scroll * SCALE, 0);
      for (let tx = 0; tx < viewW + 128; tx += 128) {
        this.drawImg(this.assets.retro.ground, SCALE, tx, 124, 'tl');
        this.drawImg(this.assets.retro.sky, SCALE, tx, 0, 'tl');
      }
      ctx.restore();
    }

    const t = this.victoryTick;
    const winBannerX = Math.min(viewW * 0.62, 16 + t * 1.4);
    const winPlaneX = Math.min(viewW * 0.86, Math.max(0, (t - 25) * 2.2));
    const loseBannerX = Math.min(viewW * 0.62, Math.max(-80, (t - 50) * 1.3));
    const losePlaneX = Math.min(viewW * 0.82, Math.max(-40, (t - 75) * 1.8));
    const loseSinkY = loseBannerX > viewW * 0.55 ? (t - 120) * 0.35 : 0;

    const c64 = this.getSprite(64);
    const winMini = this.getSprite(winner.portraitIdx + 8);
    this.drawImg(c64.img, c64.scale, winBannerX, 26, 'rc');
    this.drawImg(winMini.img, winMini.scale, winBannerX - 24, 24, 'rc');

    const winPl = winner.orientation === 3 ? this.getPlane(16) : this.getSprite(67);
    this.drawBannerRibbon(winPlaneX - 28, 58, `${winner.pilotName}: ${winner.accuracy}% Shot Accuracy — WINNER!`, '#FFFDF0', '#1B4332');
    this.drawImg(winPl.img, winPl.scale, winPlaneX, 58, 'rc');

    if (t > 45) {
      const jitter = t % 3;
      const loseMini = this.getSprite(loser.portraitIdx + 8);
      this.drawImg(c64.img, c64.scale, loseBannerX, 102 + jitter + Math.max(0, loseSinkY), 'rc');
      this.drawImg(loseMini.img, loseMini.scale, loseBannerX - 24, 100 + jitter + Math.max(0, loseSinkY), 'rc');

      if (this.graphicsStyle === 'hd') {
        const fx = (loseBannerX - 34) * SCALE;
        const fy = (98 + Math.max(0, loseSinkY)) * SCALE;
        for (let k = 0; k < 5; k++) {
          const wob = Math.sin(t * 0.3 + k * 1.7) * 16;
          const r = 18 + (k % 3) * 7;
          ctx.fillStyle = k % 2 === 0 ? '#F97316' : '#FACC15';
          ctx.beginPath();
          ctx.arc(fx + (k - 2) * 32 + wob * 0.3, fy - Math.abs(wob) * 0.6, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (t > 70) {
      const losePl = loser.orientation === 3 ? this.getPlane(16) : this.getSprite(67);
      this.drawBannerRibbon(losePlaneX - 28, 136, `${loser.pilotName}: ${loser.accuracy}% Shot Accuracy`, '#F8F9FA', '#641220');
      this.drawImg(losePl.img, losePl.scale, losePlaneX, 136, 'rc');
    }

    ctx.restore();
  }

  private drawBannerRibbon(rightWorldX: number, centerY: number, label: string, bg: string, fg: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '700 32px system-ui, -apple-system, sans-serif';
    const textW = ctx.measureText(label).width;
    const padX = 28;
    const boxW = textW + padX * 2;
    const boxH = 58;
    const rx = rightWorldX * SCALE;
    const ry = centerY * SCALE - boxH / 2;

    ctx.strokeStyle = '#222222';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(rx, centerY * SCALE);
    ctx.lineTo(rx + 28 * SCALE, centerY * SCALE);
    ctx.stroke();

    ctx.fillStyle = bg;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(rx - boxW, ry, boxW, boxH, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rx - boxW / 2, centerY * SCALE);
    ctx.restore();
  }
}
