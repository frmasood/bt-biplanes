import { ARENA_HEIGHT, ARENA_WIDTH, BARN_X, BARN_Y, bearingDeg, fpCos, fpSin } from '../engine/math';
import type { PlaneEntity, WorldSnapshot } from '../engine/types';
import type { BitmapFontMeta, LoadedAssets } from './assets';

export type GraphicsStyle = 'hd' | 'retro';
export type CameraStyle = 'full' | 'follow';

const SCALE = 6; // 256x208 -> 1536x1248 Full HD+ internal canvas
const SKY_COLOR = '#00CCFF';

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

  private renderStageBackground(): void {
    const ctx = this.ctx;
    if (this.graphicsStyle === 'hd') {
      ctx.drawImage(this.assets.remaster.background, 0, 0, ARENA_WIDTH * SCALE, ARENA_HEIGHT * SCALE);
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
      // Draw framed key-art splash card cleanly centered over the countryside panorama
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
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    ctx.translate(-camX * SCALE, -camY * SCALE);

    // 1. Panorama / Tiles
    this.renderStageBackground();

    // 2. Zeppelin & Live 2-Digit Scoreboard
    const zepX = (world.zeppelinFpX + 16 * interp) / 64;
    const zep = this.getSprite(57);
    this.drawImg(zep.img, zep.scale, zepX, world.zeppelinY, 'tl');
    this.renderZeppelinBoard(zepX, world.zeppelinY, world.planes[0].score, world.planes[1].score);

    // 3. Planes, Pilots, Smoke, Fire & Bullets
    for (let idx = 1; idx >= 0; idx--) {
      const p = world.planes[idx];
      if (!p.active) continue;
      this.renderPlaneAndPilot(p, interp);
    }

    // 4. Central Barn (sits flush on runway grass at y=190)
    const barn = this.getSprite(1);
    if (this.graphicsStyle === 'hd') {
      this.drawImg(barn.img, barn.scale, BARN_X + 17.5, 190, 'bc');
    } else {
      this.drawImg(barn.img, barn.scale, BARN_X, BARN_Y, 'tl');
    }

    // 5. Foreground Cover Clouds
    const cloudImg = this.graphicsStyle === 'hd' ? this.assets.remaster.cloud : this.assets.retro.cloud;
    const cloudScale = this.graphicsStyle === 'hd' ? 1 : SCALE;
    for (const c of world.clouds) {
      this.drawImg(cloudImg, cloudScale, c.x, c.y, 'center');
    }

    // 6. Bouncing Explosion Sparks
    for (const sp of world.sparks) {
      if (sp.fpX === -1) continue;
      const sx = sp.fpX >> 5;
      const sy = sp.fpY >> 5;
      const sparkSp = this.getSprite(sp.spriteIdx);
      this.drawImg(sparkSp.img, sparkSp.scale, sx, sy, 'bc');
    }

    ctx.restore();

    // 7. Follow-Cam HUD (Red bottom radar bar + off-screen enemy indicator arrows)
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

    // 8. Center Score Flash ("0 - 0")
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

    // 9. Speech-Bubble Character Taunt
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
      // Draw crisp arcade flip-digits directly inside the Zeppelin's riveted cream scoreboard!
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

    // Classic 2004 pixel scoreboard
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
    const px = lerpWrapX(p.prevX, p.x, interp);
    const py = lerp(p.prevY, p.y, interp);

    // Dirt bullet impact puff
    if (p.dirtHitX !== 255) {
      const dirt = this.getSprite(30 + Math.min(4, p.dirtHitFrame));
      this.drawImg(dirt.img, dirt.scale, p.dirtHitX, p.dirtHitY, 'bc');
    }

    // Bullets — sleek directional WWI metallic tracer rounds aligned to velocity angle (no fireballs!)
    for (const b of p.bullets) {
      if (b.y === 255) continue;
      const bx = (b.x + 1.5) * SCALE;
      const by = (b.y + 1.5) * SCALE;
      if (this.graphicsStyle === 'hd') {
        const rad = (b.angle * Math.PI) / 180; // 0 deg = Up (0, -1), 90 deg = Right (1, 0)
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rad);

        // Thin high-velocity air-wake tracer streak behind bullet (along +Y in rotated space)
        const grad = ctx.createLinearGradient(0, 2, 0, 24);
        grad.addColorStop(0, 'rgba(255, 252, 235, 0.72)');
        grad.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, 2);
        ctx.lineTo(0, 24);
        ctx.stroke();

        // Crisp pointed brass/steel rifle-caliber slug pointing toward -Y (flight direction)
        ctx.fillStyle = '#EAB308';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, -8);      // sharp bullet nose
        ctx.lineTo(2.4, -2);
        ctx.lineTo(2.4, 5);
        ctx.lineTo(-2.4, 5);
        ctx.lineTo(-2.4, -2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Bright metallic steel-tip highlight
        ctx.fillStyle = '#FEF9C3';
        ctx.beginPath();
        ctx.moveTo(0, -6.5);
        ctx.lineTo(1.2, -1.5);
        ctx.lineTo(-1.2, -1.5);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      } else {
        ctx.fillStyle = '#334155';
        ctx.fillRect(b.x * SCALE, b.y * SCALE, 3 * SCALE, 3 * SCALE);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect((b.x + 1) * SCALE, (b.y + 1) * SCALE, SCALE, SCALE);
      }
    }

    // Damage smoke behind plane
    if (p.state < 2 && p.damage > 0) {
      for (const sm of p.smoke) {
        if (sm.x === -1) continue;
        const smSp = this.getSprite(9 + Math.min(4, sm.frame));
        this.drawImg(smSp.img, smSp.scale, sm.x, sm.y, 'center');
      }
    }

    // Plane body or mechanical wreckage burst
    if (p.state === 0 || p.state === 1) {
      const spriteIdx = p.orientation === 3 ? p.frame + 16 : p.frame;
      const pl = this.getPlane(spriteIdx);
      this.drawWrapped(pl.img, pl.scale, px, py, 'center');
    } else if (p.state === 2 && p.frame < 7) {
      const exSp = this.getSprite(2 + p.frame);
      this.drawWrapped(exSp.img, exSp.scale, p.x, p.y, 'center');
    }

    // Critical 2-hit dark oil-smoke sputter coming off the nose engine cowling (no fireballs!)
    if (p.state < 2 && p.damage === 2) {
      const noseX = px + (fpSin(p.angle) * 6) / 128;
      const noseY = py - (fpCos(p.angle) * 6) / 128;
      const oilSmoke = this.getSprite(14 + (p.fireAnim % 3));
      this.drawWrapped(oilSmoke.img, oilSmoke.scale, noseX, noseY, 'center');
    }

    // Ejected pilot & parachute
    if (p.pilotState !== 0) {
      const pilotX = lerpWrapX(p.prevPilotX, p.pilotFpX >> 6, interp);
      const pilotY = lerp(p.prevPilotY, p.pilotFpY >> 6, interp);

      if (p.pilotState === 2) {
        const chuteSp = this.getSprite(27 + p.chuteTilt);
        const chuteOffsetY = this.graphicsStyle === 'hd' ? 13 : 10;
        this.drawWrapped(chuteSp.img, chuteSp.scale, pilotX, pilotY - chuteOffsetY, 'center');
      }
      if (p.pilotState === 1 || p.pilotState === 2 || p.pilotState === 4 || p.pilotState === 5) {
        const pilSp = this.getSprite(21 + Math.min(5, p.pilotFrame));
        this.drawWrapped(pilSp.img, pilSp.scale, pilotX, pilotY, 'center');
        if (this.graphicsStyle === 'hd') {
          ctx.save();
          ctx.fillStyle = p.orientation === 3 ? '#00E5FF' : '#FF3B30';
          ctx.strokeStyle = '#0B192C';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pilotX * SCALE, (pilotY - (p.pilotState === 2 ? 24 : 9)) * SCALE, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      } else if (p.pilotState === 3) {
        const angSp = this.getSprite(17 + Math.min(3, p.pilotFrame));
        this.drawWrapped(angSp.img, angSp.scale, pilotX, pilotY, 'center');
      }
    }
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
      // Modern crisp arcade dialogue card with high-res generated character portrait!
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

    // Classic 2004 retro taunt bubble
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
      const f1 = this.getSprite(14 + (t % 3));
      const f2 = this.getSprite(14 + ((t + 1) % 3));
      this.drawImg(c64.img, c64.scale, loseBannerX, 102 + jitter + Math.max(0, loseSinkY), 'rc');
      this.drawImg(loseMini.img, loseMini.scale, loseBannerX - 24, 100 + jitter + Math.max(0, loseSinkY), 'rc');
      this.drawImg(f1.img, f1.scale, loseBannerX - 50, 97 + Math.max(0, loseSinkY), 'center');
      this.drawImg(f2.img, f2.scale, loseBannerX - 16, 108 + Math.max(0, loseSinkY), 'center');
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
