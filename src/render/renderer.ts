import { ARENA_HEIGHT, ARENA_WIDTH, BARN_X, BARN_Y, bearingDeg } from '../engine/math';
import type { PlaneEntity, WorldSnapshot } from '../engine/types';
import type { BitmapFontMeta, LoadedAssets, SpriteBank } from './assets';

export type GraphicsStyle = 'hd' | 'retro';
export type CameraStyle = 'full' | 'follow';

const SCALE = 4; // 256x208 -> 1024x832 internal HD coordinate space
const SKY_COLOR = '#00CCFF'; // Exact 2004 Morpheme sky (52479 = 0x00CCFF)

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
  }

  private getBank(): { bank: SpriteBank; assetScale: number } {
    if (this.graphicsStyle === 'hd') {
      return { bank: this.assets.hd, assetScale: 1 }; // HD sprites are already 4x!
    }
    return { bank: this.assets.retro, assetScale: SCALE }; // 1x sprites drawn scaled 4x nearest-neighbor
  }

  private drawSprite(
    img: HTMLImageElement,
    worldX: number,
    worldY: number,
    anchor: 'tl' | 'center' | 'bc' | 'tr' | 'rc' | 'lc' | 'tc' = 'tl'
  ): void {
    const { assetScale } = this.getBank();
    const w = img.width * assetScale;
    const h = img.height * assetScale;
    let dx = worldX * SCALE;
    let dy = worldY * SCALE;

    if (this.graphicsStyle === 'retro') {
      dx = Math.round(worldX) * SCALE;
      dy = Math.round(worldY) * SCALE;
    }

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

  /** Draw sprite with horizontal wrap ghosting when near x=0 or x=256 */
  private drawWrappedSprite(
    img: HTMLImageElement,
    worldX: number,
    worldY: number,
    anchor: 'tl' | 'center' | 'bc' = 'center'
  ): void {
    this.drawSprite(img, worldX, worldY, anchor);
    if (worldX < 24) {
      this.drawSprite(img, worldX + ARENA_WIDTH, worldY, anchor);
    } else if (worldX > ARENA_WIDTH - 24) {
      this.drawSprite(img, worldX - ARENA_WIDTH, worldY, anchor);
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
    let cx = worldX * SCALE;
    const cy = worldY * SCALE;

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

  public renderSplash(): void {
    const { bank } = this.getBank();
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';
    ctx.fillStyle = SKY_COLOR;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Tile meadow background nicely behind the 128x128 splash emblem
    const viewW = this.canvas.width / SCALE;
    const viewH = this.canvas.height / SCALE;
    for (let x = 0; x < viewW; x += 128) {
      this.drawSprite(bank.sky, x, 0, 'tl');
      this.drawSprite(bank.ground, x, viewH - 84, 'tl');
    }

    const splash = bank.sprites[0];
    this.drawSprite(splash, viewW / 2, viewH / 2 - 6, 'center');
    ctx.restore();
  }

  public renderWorld(world: WorldSnapshot, alpha: number, localIndex: 0 | 1 = 0): void {
    if (world.winnerIndex !== -1) {
      this.renderVictoryParade(world);
      return;
    }

    const { bank } = this.getBank();
    const ctx = this.ctx;
    const interp = this.graphicsStyle === 'hd' ? Math.max(0, Math.min(1, alpha)) : 1;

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

    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';

    // Sky fill (#00CCFF)
    ctx.fillStyle = SKY_COLOR;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.save();
    ctx.translate(-camX * SCALE, -camY * SCALE);

    // 1. Sky & Ground 128px tiles across 256px arena
    for (let tx = 0; tx < ARENA_WIDTH; tx += 128) {
      this.drawSprite(bank.ground, tx, 124, 'tl');
      this.drawSprite(bank.sky, tx, 0, 'tl');
    }

    // 2. Zeppelin & Live 2-Digit Scoreboard (b.java lines 1237-1240, 1724-1740)
    const zepX = (world.zeppelinFpX + 16 * interp) / 64;
    this.drawSprite(bank.sprites[57], zepX, world.zeppelinY, 'tl');
    this.renderZeppelinBoard(zepX + 15, world.zeppelinY + 7, world.planes[0].score, world.planes[1].score);

    // 3. Planes, Pilots, Smoke, Fire & Bullets
    for (let idx = 1; idx >= 0; idx--) {
      const p = world.planes[idx];
      if (!p.active) continue;
      this.renderPlaneAndPilot(p, bank, interp);
    }

    // 4. Central Barn (x=109, y=168)
    this.drawSprite(bank.sprites[1], BARN_X, BARN_Y, 'tl');

    // 5. Foreground Clouds (cover!)
    for (const c of world.clouds) {
      this.drawSprite(bank.cloud, c.x, c.y, 'center');
    }

    // 6. Bouncing Explosion Sparks (d.java)
    for (const sp of world.sparks) {
      if (sp.fpX === -1) continue;
      const sx = sp.fpX >> 5;
      const sy = sp.fpY >> 5;
      this.drawSprite(bank.sprites[sp.spriteIdx], sx, sy, 'bc');
    }

    ctx.restore();

    // 7. Follow-Cam HUD (Red bottom radar bar + off-screen enemy indicator arrows!)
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
          this.drawSprite(bank.sprites[63], viewW - 1, ay, 'rc');
        } else if (ang >= 135 && ang < 225) {
          const ax = Math.max(6, Math.min(viewW - 6, ex - camX));
          this.drawSprite(bank.sprites[61], ax, viewH - 3, 'bc');
        } else if (ang >= 225 && ang < 315) {
          const ay = Math.max(6, Math.min(viewH - 6, ey - camY));
          this.drawSprite(bank.sprites[62], 1, ay, 'lc');
        } else {
          const ax = Math.max(6, Math.min(viewW - 6, ex - camX));
          this.drawSprite(bank.sprites[60], ax, 1, 'tc');
        }
      }
    }

    // 8. Center Score Flash ("0 - 0")
    if (world.scoreFlashTimer > 0) {
      const scoreText = `${world.planes[0].score} - ${world.planes[1].score}`;
      if (this.graphicsStyle === 'hd') {
        ctx.save();
        ctx.font = '800 30px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(0, 34, 68, 0.85)';
        ctx.strokeText(scoreText, this.canvas.width / 2, this.canvas.height * 0.36);
        ctx.fillStyle = '#FFF799';
        ctx.fillText(scoreText, this.canvas.width / 2, this.canvas.height * 0.36);
        ctx.restore();
      } else {
        this.drawBitmapText(scoreText, viewW / 2, viewH / 2 - 4, 'center');
      }
    }

    // 9. Speech-Bubble Character Taunt (b.java lines 1340-1346, 1423-1440)
    if (world.taunt) {
      this.renderTauntBubble(world.taunt.portraitIdx, world.taunt.orientation, world.taunt.text, viewW);
    }

    ctx.restore();
  }

  private renderZeppelinBoard(wx: number, wy: number, blueScore: number, redScore: number): void {
    const ctx = this.ctx;
    const x = (this.graphicsStyle === 'retro' ? Math.round(wx) : wx) * SCALE;
    const y = (this.graphicsStyle === 'retro' ? Math.round(wy) : wy) * SCALE;

    // Left slot (Blue, 12x10 world px) & Right slot (Red, offset +13 world px)
    for (const offset of [0, 13]) {
      ctx.fillStyle = '#E6E3E3';
      ctx.fillRect(x + offset * SCALE, y, 12 * SCALE, 5 * SCALE);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + offset * SCALE, y + 5 * SCALE, 12 * SCALE, 5 * SCALE);
    }

    const blueStr = String(Math.min(99, blueScore)).padStart(2, '0');
    const redStr = String(Math.min(99, redScore)).padStart(2, '0');
    this.drawBitmapDigits('fzb', blueStr, wx + 2, wy + 1);
    this.drawBitmapDigits('fzr', redStr, wx + 15, wy + 1);
  }

  private renderPlaneAndPilot(p: PlaneEntity, bank: SpriteBank, interp: number): void {
    const ctx = this.ctx;
    const px = lerpWrapX(p.prevX, p.x, interp);
    const py = lerp(p.prevY, p.y, interp);

    // Dirt bullet impact puff
    if (p.dirtHitX !== 255) {
      const dirtImg = bank.sprites[30 + Math.min(4, p.dirtHitFrame)];
      this.drawSprite(dirtImg, p.dirtHitX, p.dirtHitY, 'bc');
    }

    // Bullets (3x3 orange #FF6600 with 1x1 yellow #FFFF00 core — crisp & glowing in HD!)
    for (const b of p.bullets) {
      if (b.y === 255) continue;
      const bx = b.x * SCALE;
      const by = b.y * SCALE;
      if (this.graphicsStyle === 'hd') {
        ctx.save();
        ctx.fillStyle = 'rgba(255, 102, 0, 0.35)';
        ctx.beginPath();
        ctx.arc(bx + 1.5 * SCALE, by + 1.5 * SCALE, 2.6 * SCALE, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FF5500';
        ctx.beginPath();
        ctx.roundRect(bx, by, 3 * SCALE, 3 * SCALE, 3);
        ctx.fill();
        ctx.fillStyle = '#FFFF44';
        ctx.fillRect(bx + 1 * SCALE, by + 1 * SCALE, 1 * SCALE, 1 * SCALE);
        ctx.restore();
      } else {
        ctx.fillStyle = '#FF6600';
        ctx.fillRect(bx, by, 3 * SCALE, 3 * SCALE);
        ctx.fillStyle = '#FFFF00';
        ctx.fillRect(bx + SCALE, by + SCALE, SCALE, SCALE);
      }
    }

    // Plane body or explosion
    if (p.state === 0 || p.state === 1) {
      const spriteIdx = p.orientation === 3 ? p.frame + 16 : p.frame;
      this.drawWrappedSprite(bank.planes[spriteIdx], px, py, 'center');
    } else if (p.state === 2 && p.frame < 7) {
      this.drawWrappedSprite(bank.sprites[2 + p.frame], p.x, p.y, 'center');
    }

    // Ejected pilot & parachute
    if (p.pilotState !== 0) {
      const pilotX = lerpWrapX(p.prevPilotX, p.pilotFpX >> 6, interp);
      const pilotY = lerp(p.prevPilotY, p.pilotFpY >> 6, interp);

      if (p.pilotState === 2) {
        this.drawWrappedSprite(bank.sprites[27 + p.chuteTilt], pilotX, pilotY - 10, 'center');
      }
      if (p.pilotState === 1 || p.pilotState === 2 || p.pilotState === 4 || p.pilotState === 5) {
        this.drawWrappedSprite(bank.sprites[21 + Math.min(5, p.pilotFrame)], pilotX, pilotY, 'center');
        // Subtle color marker above pilot in HD mode so Blue vs Red pilots are crystal clear on foot
        if (this.graphicsStyle === 'hd') {
          ctx.fillStyle = p.orientation === 3 ? '#00E5FF' : '#FF3B30';
          ctx.beginPath();
          ctx.arc(pilotX * SCALE, (pilotY - (p.pilotState === 2 ? 18 : 6)) * SCALE, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (p.pilotState === 3) {
        this.drawWrappedSprite(bank.sprites[17 + Math.min(3, p.pilotFrame)], pilotX, pilotY, 'center');
      }
    }

    // Damage smoke & flames
    if (p.state < 2 && p.damage > 0) {
      if (p.damage === 2) {
        this.drawWrappedSprite(bank.sprites[14 + (p.fireAnim % 3)], px, py, 'center');
      }
      for (const sm of p.smoke) {
        if (sm.x === -1) continue;
        this.drawSprite(bank.sprites[9 + Math.min(4, sm.frame)], sm.x, sm.y, 'center');
      }
    }
  }

  private renderTauntBubble(
    portraitIdx: number,
    orientation: 2 | 3,
    text: string,
    viewW: number
  ): void {
    const { bank } = this.getBank();
    const ctx = this.ctx;
    const boxW = 124;
    const boxH = 40;
    const bx = orientation === 3 ? 3 : viewW - boxW - 3;
    const by = 3;

    this.drawSprite(bank.tauntBox, bx, by, 'tl');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect((bx + 4) * SCALE, (by + 2) * SCALE, (boxW - 7) * SCALE, (boxH - 4) * SCALE);

    const portrait = bank.sprites[portraitIdx];
    if (orientation === 3) {
      this.drawSprite(portrait, bx + 4, by + 4, 'tl');
    } else {
      this.drawSprite(portrait, bx + boxW - 4, by + 4, 'tr');
    }

    // Crisp word-wrapped dialogue inside bubble
    ctx.save();
    const textX = orientation === 3 ? (bx + 40) * SCALE : (bx + 8) * SCALE;
    const maxW = (boxW - 48) * SCALE;
    ctx.fillStyle = '#181824';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'top';

    const words = text.replace(/^[^A-Za-z0-9"-]+/, '').split(/\s+/);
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

    lines.slice(0, 4).forEach((ln, idx) => {
      ctx.fillText(ln, textX, (by + 6) * SCALE + idx * 27);
    });
    ctx.restore();
  }

  /** Authentic post-match Victory Flyby Parade (b.e(Graphics) lines 1562-1635) */
  private renderVictoryParade(world: WorldSnapshot): void {
    this.victoryTick++;
    const { bank } = this.getBank();
    const ctx = this.ctx;
    const viewW = this.canvas.width / SCALE;

    const winner = world.planes[world.winnerIndex === 1 ? 1 : 0];
    const loser = world.planes[world.winnerIndex === 1 ? 0 : 1];

    ctx.save();
    ctx.imageSmoothingEnabled = this.graphicsStyle === 'hd';
    ctx.fillStyle = SKY_COLOR;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const scroll = (this.victoryTick * 1.5) % 128;
    ctx.save();
    ctx.translate(-scroll * SCALE, 0);
    for (let tx = 0; tx < viewW + 128; tx += 128) {
      this.drawSprite(bank.ground, tx, 124, 'tl');
      this.drawSprite(bank.sky, tx, 0, 'tl');
    }
    ctx.restore();

    // Parade banners & flyby planes
    const t = this.victoryTick;
    const winBannerX = Math.min(viewW * 0.62, 16 + t * 1.4);
    const winPlaneX = Math.min(viewW * 0.84, Math.max(0, (t - 25) * 2.2));
    const loseBannerX = Math.min(viewW * 0.62, Math.max(-80, (t - 50) * 1.3));
    const losePlaneX = Math.min(viewW * 0.8, Math.max(-40, (t - 75) * 1.8));
    const loseSinkY = loseBannerX > viewW * 0.55 ? (t - 120) * 0.35 : 0;

    // Winner portrait cloud & accuracy tow banner
    this.drawSprite(bank.sprites[64], winBannerX, 26, 'rc');
    this.drawSprite(bank.sprites[winner.portraitIdx + 8], winBannerX - 25, 23, 'rc');

    const winPlaneImg = winner.orientation === 3 ? bank.planes[16] : bank.sprites[67];
    this.drawBannerRibbon(winPlaneX - 28, 56, `${winner.pilotName}: ${winner.accuracy}% Shot Accuracy — WINNER!`, '#FFFDF0', '#1B4332');
    this.drawSprite(winPlaneImg, winPlaneX, 56, 'rc');

    // Loser burning portrait cloud & accuracy tow banner
    if (t > 45) {
      const jitter = t % 3;
      this.drawSprite(bank.sprites[64], loseBannerX, 102 + jitter + Math.max(0, loseSinkY), 'rc');
      this.drawSprite(bank.sprites[loser.portraitIdx + 8], loseBannerX - 25, 99 + jitter + Math.max(0, loseSinkY), 'rc');
      this.drawSprite(bank.sprites[14 + (t % 3)], loseBannerX - 52, 97 + Math.max(0, loseSinkY), 'center');
      this.drawSprite(bank.sprites[14 + ((t + 1) % 3)], loseBannerX - 16, 108 + Math.max(0, loseSinkY), 'center');
    }
    if (t > 70) {
      const losePlaneImg = loser.orientation === 3 ? bank.planes[16] : bank.sprites[67];
      this.drawBannerRibbon(losePlaneX - 28, 134, `${loser.pilotName}: ${loser.accuracy}% Shot Accuracy`, '#F8F9FA', '#641220');
      this.drawSprite(losePlaneImg, losePlaneX, 134, 'rc');
    }

    ctx.restore();
  }

  private drawBannerRibbon(rightWorldX: number, centerY: number, label: string, bg: string, fg: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    const textW = ctx.measureText(label).width;
    const padX = 20;
    const boxW = textW + padX * 2;
    const boxH = 42;
    const rx = rightWorldX * SCALE;
    const ry = centerY * SCALE - boxH / 2;

    // Tow rope
    ctx.strokeStyle = '#333333';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rx, centerY * SCALE);
    ctx.lineTo(rx + 28 * SCALE, centerY * SCALE);
    ctx.stroke();

    ctx.fillStyle = bg;
    ctx.strokeStyle = '#474747';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(rx - boxW, ry, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rx - boxW / 2, centerY * SCALE);
    ctx.restore();
  }
}
