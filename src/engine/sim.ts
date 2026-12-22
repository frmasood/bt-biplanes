import {
  AI_PROFILES,
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BLUE_PILOTS,
  DEFAULT_WIN_SCORE,
  PLANE_ANGLES,
  RED_PILOTS,
  SPAWN_X_BLUE,
  SPAWN_X_RED,
  SPAWN_Y,
  bearingDeg,
  fpCos,
  fpSin,
  steerTowardAngle,
  wrapDeg,
} from './math';
import type {
  BulletState,
  MatchMode,
  PlaneEntity,
  PlayerInput,
  SmokePuff,
  SoundEvent,
  SparkParticle,
  TeamOrientation,
  WorldSnapshot,
} from './types';

/** Minimum squared distance from point (px, py) to segment (x1, y1)-(x2, y2) for swept bullet collision */
function distSqPointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 0.0001) {
    const dx = px - x1;
    const dy = py - y1;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  const cx = x1 + t * vx;
  const cy = y1 + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export const EMPTY_INPUT: PlayerInput = {
  up: false,
  down: false,
  left: false,
  right: false,
  fire: false,
  ejectPressed: false,
};

function makePlane(
  index: 0 | 1,
  orientation: TeamOrientation,
  portraitIdx: number,
  pilotName: string,
  isAi: boolean,
  aiId: number
): PlaneEntity {
  const spawnX = orientation === 3 ? SPAWN_X_BLUE : SPAWN_X_RED;
  const smoke: SmokePuff[] = Array.from({ length: 6 }, () => ({ x: -1, y: 0, frame: 0 }));
  const bullets: [BulletState, BulletState] = [
    { x: 0, y: 255, angle: 0, age: 0 },
    { x: 0, y: 255, angle: 0, age: 0 },
  ];
  return {
    index,
    orientation,
    portraitIdx,
    pilotName,
    active: true,
    state: 0,
    fpX: spawnX << 6,
    fpY: SPAWN_Y << 6,
    x: spawnX,
    y: SPAWN_Y,
    prevX: spawnX,
    prevY: SPAWN_Y,
    frame: 1,
    speed: 0,
    angle: orientation === 2 ? 270 : 90,
    turnCd: 0,
    fireCd: 0,
    respawnTimer: 0,
    invincibleTicks: 50,
    downedVy: 0,
    score: 0,
    shotsFired: 0,
    shotsHit: 0,
    accuracy: 0,
    damage: 0,
    fireAnim: 0,
    perfectRun: true,
    throttling: false,
    dirtHitX: 255,
    dirtHitY: 189,
    dirtHitFrame: 0,
    pilotState: 0,
    pilotFpX: spawnX << 6,
    pilotFpY: SPAWN_Y << 6,
    prevPilotX: spawnX,
    prevPilotY: SPAWN_Y,
    pilotVx: 0,
    pilotVy: 0,
    pilotFrame: 0,
    pilotAnimTick: 0,
    chuteTilt: 1,
    pilotSubTick: 0,
    isAi,
    aiId,
    aiEvadeBail: false,
    aiChuteDir: 0,
    bullets,
    smoke,
  };
}

export class BiplanesSim {
  public state: WorldSnapshot;
  public mode: MatchMode = 'ai';
  public tauntsEnabled = true;
  public tauntLines: string[] = [];
  public soundQueue: SoundEvent[] = [];
  private rngSeed = (Date.now() & 0x7fffffff) || 1234567;

  constructor(tauntLines: string[] = []) {
    this.tauntLines = tauntLines;
    this.state = this.createInitialState({
      mode: 'ai',
      winScore: DEFAULT_WIN_SCORE,
      bluePilotIdx: 0,
      redPilotIdx: 0,
      aiDifficulty: 1,
    });
  }

  private randInt(mod: number): number {
    if (mod <= 0) return 0;
    this.rngSeed = (Math.imul(this.rngSeed, 1103515245) + 12345) & 0x7fffffff;
    return (this.rngSeed >>> 16) % mod;
  }

  public startMatch(opts: {
    mode: MatchMode;
    winScore: number;
    bluePilotIdx: number;
    redPilotIdx: number;
    aiDifficulty: number;
    blueName?: string;
    redName?: string;
  }): void {
    this.mode = opts.mode;
    this.soundQueue = [];
    this.state = this.createInitialState(opts);
  }

  private createInitialState(opts: {
    mode: MatchMode;
    winScore: number;
    bluePilotIdx: number;
    redPilotIdx: number;
    aiDifficulty: number;
    blueName?: string;
    redName?: string;
  }): WorldSnapshot {
    const blueChar = BLUE_PILOTS[opts.bluePilotIdx % BLUE_PILOTS.length];
    const isAi = opts.mode === 'ai';
    const redChar = isAi
      ? RED_PILOTS[opts.aiDifficulty % RED_PILOTS.length]
      : RED_PILOTS[opts.redPilotIdx % RED_PILOTS.length];

    const p0 = makePlane(
      0,
      3,
      blueChar.portraitIdx,
      opts.blueName || blueChar.name,
      false,
      0
    );
    const p1 = makePlane(
      1,
      2,
      redChar.portraitIdx,
      opts.redName || redChar.name,
      isAi,
      opts.aiDifficulty
    );

    const sparks: SparkParticle[] = Array.from({ length: 50 }, () => ({
      fpX: -1,
      fpY: 0,
      vx: 0,
      vy: 0,
      spriteIdx: 53,
    }));

    return {
      tick: 0,
      winScore: opts.winScore,
      winnerIndex: -1,
      scoreFlashTimer: 30,
      zeppelinFpX: this.randInt(255) << 6,
      zeppelinY: 14 + this.randInt(72),
      clouds: [
        { x: 48 + this.randInt(80), y: 18 + this.randInt(78), moveLeft: this.randInt(2) === 0 },
        { x: 150 + this.randInt(80), y: 22 + this.randInt(78), moveLeft: this.randInt(2) === 0 },
      ],
      planes: [p0, p1],
      sparks,
      taunt: null,
    };
  }

  private respawnPlane(p: PlaneEntity): void {
    const spawnX = p.orientation === 3 ? SPAWN_X_BLUE : SPAWN_X_RED;
    p.state = 0;
    p.fpX = spawnX << 6;
    p.fpY = SPAWN_Y << 6;
    p.x = spawnX;
    p.y = SPAWN_Y;
    p.prevX = spawnX;
    p.prevY = SPAWN_Y;
    p.speed = 0;
    p.damage = 0;
    p.dirtHitX = 255;
    p.dirtHitFrame = 0;
    p.frame = 1;
    p.angle = p.orientation === 2 ? 270 : 90;
    p.active = true;
    p.aiEvadeBail = false;
    p.throttling = false;
    p.pilotState = 0;
    p.respawnTimer = 0;
    p.invincibleTicks = 50;
    p.downedVy = 0;
    for (const s of p.smoke) s.x = -1;
    for (const b of p.bullets) b.y = 255;
  }

  /** Mid-air 3rd hit: plane catches heavy fire, loses power/controls, and plunges to crash into the ground! */
  private cripplePlane(p: PlaneEntity): void {
    this.soundQueue.push('downed');
    p.state = 4;
    p.throttling = false;
    p.perfectRun = false;
    p.damage = 3;
    p.downedVy = 55;
    p.respawnTimer = 0;
    p.turnCd = 1;
  }

  /** Ground or barn impact: plane smashes onto the terrain in burning wreckage & bouncing debris */
  private crashPlaneOnGround(p: PlaneEntity, fromDownedDive = false): void {
    this.soundQueue.push('explode');
    p.state = 2;
    p.frame = 0;
    p.perfectRun = false;
    p.damage = 0;
    p.downedVy = 0;
    // Start respawn timer partially advanced if it already spent time plunging from the sky
    p.respawnTimer = fromDownedDive ? 22 : 6;
    const halfSin = fpSin(p.angle) >> 1;
    this.spawnSparks(24, p.x, p.y, halfSin - 110, halfSin + 110, -250, -45);
  }

  private spawnSparks(
    count: number,
    x: number,
    y: number,
    minVx: number,
    maxVx: number,
    minVy: number,
    maxVy: number
  ): void {
    let left = count;
    for (let i = this.state.sparks.length - 1; i >= 0 && left > 0; i--) {
      const sp = this.state.sparks[i];
      if (sp.fpX !== -1) continue;
      sp.fpX = x << 5;
      sp.fpY = y << 5;
      sp.vx = minVx + this.randInt(Math.max(1, maxVx - minVx));
      sp.vy = minVy + this.randInt(Math.max(1, maxVy - minVy));
      sp.spriteIdx = 53;
      left--;
    }
  }

  private recordShot(p: PlaneEntity, hit: boolean): void {
    p.shotsFired++;
    if (hit) p.shotsHit++;
    p.accuracy = p.shotsFired > 0 ? Math.trunc((p.shotsHit * 100) / p.shotsFired) : 0;
  }

  private notifyScoreChanged(): void {
    this.state.scoreFlashTimer = 30;
  }

  private triggerTaunt(speaker: PlaneEntity): void {
    if (!this.tauntsEnabled || this.tauntLines.length < 32) {
      this.checkVictory();
      return;
    }
    const enemy = this.state.planes[speaker.index === 0 ? 1 : 0];
    let idx = (speaker.portraitIdx - 35) * 4;
    if (speaker.score < enemy.score) idx += 2;
    idx += this.randInt(2);
    const line = this.tauntLines[Math.max(0, Math.min(this.tauntLines.length - 1, idx))] || '';
    this.state.taunt = {
      portraitIdx: speaker.portraitIdx,
      orientation: speaker.orientation,
      text: line,
      timer: 45,
    };
  }

  private checkVictory(): void {
    const { winScore, planes } = this.state;
    if (winScore <= 0 || this.state.winnerIndex !== -1) return;
    if (planes[0].score >= winScore) {
      this.state.winnerIndex = 0;
      this.soundQueue.push('victory');
    } else if (planes[1].score >= winScore) {
      this.state.winnerIndex = 1;
      this.soundQueue.push('victory');
    }
  }

  // --- Plane Actions (exact port of e.a(), e.b(), e.b(dir), e.c(), e.d()) ---

  private actionFire(p: PlaneEntity): void {
    if (p.fireCd > 0 || p.pilotState !== 0) return;
    if (p.state === 1) {
      for (let i = 1; i >= 0; i--) {
        if (p.bullets[i].y !== 255) continue;
        p.bullets[i].x = p.fpX >> 6;
        p.bullets[i].y = p.fpY >> 6;
        p.bullets[i].angle = p.angle;
        p.bullets[i].age = 0;
        p.fireCd = 10;
        this.soundQueue.push('shoot');
        return;
      }
    }
  }

  private actionEjectOrChute(p: PlaneEntity): void {
    if (p.state === 2 || p.state === 4) return;
    if (p.state !== 1 || p.pilotState !== 0) {
      if (p.pilotState === 1) {
        p.pilotVy += -60;
        if (p.pilotVy < 20) p.pilotVy = 20;
        p.pilotState = 2;
        p.chuteTilt = 1;
        this.soundQueue.push('chute');
      }
      return;
    }
    this.soundQueue.push('eject');
    p.pilotFpX = p.fpX;
    p.pilotFpY = p.fpY;
    p.prevPilotX = p.fpX >> 6;
    p.prevPilotY = p.fpY >> 6;
    p.pilotState = 1;
    const ejectAngle = p.orientation === 2 ? wrapDeg(p.angle + 90) : wrapDeg(p.angle - 90);
    p.pilotVx = (fpSin(ejectAngle) * 300) >> 7;
    p.pilotVy = -(fpCos(ejectAngle) * 300) >> 7;
  }

  private actionSteer(p: PlaneEntity, dir: 2 | 3): void {
    if (p.turnCd > 0 || p.pilotState !== 0) {
      if (p.pilotState === 2) {
        if (dir === 2) {
          p.pilotVx -= 10;
          if (p.pilotVx < -45) p.pilotVx = -45;
          p.chuteTilt = 0;
        } else {
          p.pilotVx += 10;
          if (p.pilotVx > 45) p.pilotVx = 45;
          p.chuteTilt = 2;
        }
      } else if (p.pilotState === 4) {
        if (dir === 2) {
          p.pilotFpX -= 100;
          p.pilotFrame = p.pilotFrame === 2 ? 3 : 2;
        } else {
          p.pilotFpX += 100;
          p.pilotFrame = p.pilotFrame === 4 ? 5 : 4;
        }
        const px = p.pilotFpX >> 6;
        if (px > 109 && px < 145) {
          this.soundQueue.push('rescue');
          this.respawnPlane(p);
        }
      }
      return;
    }
    if (p.state !== 1) return;
    if ((p.orientation === 2 && dir === 2) || (p.orientation === 3 && dir === 3)) {
      p.frame--;
      if (p.frame < 0) p.frame = 15;
    } else {
      p.frame++;
      if (p.frame === 16) p.frame = 0;
    }
    p.angle = p.orientation === 2 ? PLANE_ANGLES[p.frame] : PLANE_ANGLES[p.frame + 16];
    p.turnCd = 2;
  }

  private actionAccelerate(p: PlaneEntity): void {
    if (p.pilotState !== 0 || p.state >= 2) return;
    p.throttling = true;
    if (p.state === 0) {
      p.speed += 16;
      if (p.frame === 1 && p.speed > 125) {
        p.fpY -= 128;
        p.frame = 0;
      }
      if (p.speed > 250) {
        p.fpY -= 64;
        p.speed = 250;
        p.state = 1;
        p.throttling = false;
      }
    } else if (p.state === 1) {
      if (p.speed > 250) return;
      p.speed += (Math.abs(fpSin(p.angle)) * 8) >> 7;
      if (p.speed > 250) p.speed = 250;
    }
  }

  private actionDecelerate(p: PlaneEntity): void {
    if (p.pilotState !== 0) return;
    p.throttling = false;
    if (p.state === 1) {
      p.speed -= 8;
      if (p.speed < 0) p.speed = 0;
    }
  }

  // --- Exact 2004 AI Brain (e.e()) ---

  private updateAi(p: PlaneEntity, enemy: PlaneEntity): void {
    const prof = AI_PROFILES[p.aiId % AI_PROFILES.length];
    if (p.state === 0) {
      this.actionAccelerate(p);
      if (p.speed >= 250 && p.frame < 2) {
        this.actionSteer(p, 3);
      }
    } else if (p.state === 1) {
      if (p.speed < 250) this.actionAccelerate(p);
      let avoiding = false;
      const nearTerrain =
        p.y > 182 - prof.groundMargin ||
        (p.x > 109 - prof.groundMargin &&
          p.x < 145 + prof.groundMargin &&
          p.y > 168 - prof.groundMargin);

      if (nearTerrain && (prof.terrainReact === 0 || this.randInt(prof.terrainReact) === 0)) {
        if (p.frame < 4) this.actionSteer(p, 3);
        else if (p.frame > 4 && p.frame < 12) this.actionSteer(p, 2);
        else if (p.frame > 11) this.actionSteer(p, 3);
        avoiding = true;
      }
      if (p.y < prof.ceilMargin) {
        if (p.frame < 5) this.actionSteer(p, 2);
        else if (p.frame > 4 && p.frame < 9) this.actionSteer(p, 3);
        avoiding = true;
      }
      if (!avoiding && (prof.aimSkipMod === 0 || this.randInt(prof.aimSkipMod) === 0)) {
        const targetFpX = enemy.pilotState === 0 ? enemy.fpX : enemy.pilotFpX;
        const targetFpY = enemy.pilotState === 0 ? enemy.fpY : enemy.pilotFpY;
        const aimAngle = bearingDeg(p.fpX, p.fpY, targetFpX, targetFpY);
        const turn = steerTowardAngle(p.angle, aimAngle);
        if (turn === 2 || turn === 3) this.actionSteer(p, turn);
        else this.actionFire(p);
      }
      if (p.pilotState === 0 && p.damage === 2) {
        for (const b of enemy.bullets) {
          if (b.y === 255 || !enemy.active) continue;
          const dx = Math.abs(b.x - p.x);
          const dy = Math.abs(b.y - p.y);
          if (dx * dx + dy * dy < 80 + prof.bulletSense) {
            p.aiEvadeBail = true;
          }
        }
      }
      if (p.aiEvadeBail && (p.frame < 4 || p.frame > 12)) {
        this.actionEjectOrChute(p);
      }
    }

    if (p.pilotState === 4) {
      if ((p.pilotFpX >> 6) < 127) this.actionSteer(p, 3);
      else this.actionSteer(p, 2);
    } else if (p.pilotState === 1) {
      if (this.randInt(Math.max(1, prof.chuteDelay)) === 0) {
        this.actionEjectOrChute(p);
      }
    } else if (p.pilotState === 2) {
      if (p.aiChuteDir === 2 || p.aiChuteDir === 3) {
        this.actionSteer(p, p.aiChuteDir);
      }
      if (this.randInt(Math.max(1, prof.chuteSteer)) === 0) {
        p.aiChuteDir = this.randInt(4);
      }
    }
  }

  /** Advance one deterministic 50ms (20 Hz) simulation tick */
  public step(input0: PlayerInput, input1: PlayerInput = EMPTY_INPUT): void {
    if (this.state.winnerIndex !== -1) return;

    this.state.tick++;
    if (this.state.scoreFlashTimer > 0) this.state.scoreFlashTimer--;

    const [p0, p1] = this.state.planes;
    p0.prevX = p0.x;
    p0.prevY = p0.y;
    p0.prevPilotX = p0.pilotFpX >> 6;
    p0.prevPilotY = p0.pilotFpY >> 6;
    p1.prevX = p1.x;
    p1.prevY = p1.y;
    p1.prevPilotX = p1.pilotFpX >> 6;
    p1.prevPilotY = p1.pilotFpY >> 6;

    // Apply player inputs
    this.applyHumanInput(p0, input0);
    if (!p1.isAi) {
      this.applyHumanInput(p1, input1);
    }

    // Zeppelin drift (b.ay += 16)
    this.state.zeppelinFpX += 16;
    if ((this.state.zeppelinFpX >> 6) > 255) {
      this.state.zeppelinFpX = -3200; // -50 px
      this.state.zeppelinY = 10 + this.randInt(84);
    }

    // Step planes (in original order: index 1 then index 0)
    for (let idx = 1; idx >= 0; idx--) {
      const p = this.state.planes[idx];
      const enemy = this.state.planes[idx === 0 ? 1 : 0];
      if (!p.active) continue;
      if (p.isAi) this.updateAi(p, enemy);
      this.stepPlanePhysics(p, enemy);
      this.stepBulletsAndSmoke(p, enemy);
    }

    // Clouds drift
    for (const c of this.state.clouds) {
      if (this.randInt(3) !== 0) continue;
      if (c.moveLeft) {
        c.x -= 2;
        if (c.x < -32) {
          c.x = 287;
          c.y = 10 + this.randInt(94);
        }
      } else {
        c.x += 2;
        if (c.x > 287) {
          c.x = -32;
          c.y = 10 + this.randInt(94);
        }
      }
    }

    // Explosion sparks physics (d.java)
    for (const sp of this.state.sparks) {
      if (sp.fpX === -1) continue;
      const sx = sp.fpX >> 5;
      const sy = sp.fpY >> 5;
      sp.fpX += sp.vx;
      sp.fpY += sp.vy;
      sp.vy += 25;
      if (sp.vy > 200) sp.vy = 200;
      const hitFloor = sy > 186 || (sy > 166 && sx > 111 && sx < 143);
      if (hitFloor && sp.vy > 0) {
        sp.vy >>= 2;
        if (sp.vy < 5) {
          sp.fpX = -1;
          continue;
        }
        sp.vy = -sp.vy;
      }
      sp.spriteIdx++;
      if (sp.spriteIdx > 56) sp.spriteIdx = 53;
    }

    // Taunt countdown & victory trigger
    if (this.state.taunt) {
      this.state.taunt.timer--;
      if (this.state.taunt.timer <= 0) {
        this.state.taunt = null;
        this.checkVictory();
      }
    } else {
      this.checkVictory();
    }
  }

  private applyHumanInput(p: PlaneEntity, inp: PlayerInput): void {
    if (inp.up) this.actionAccelerate(p);
    if (inp.down) this.actionDecelerate(p);
    if (inp.left) this.actionSteer(p, 2);
    if (inp.right) this.actionSteer(p, 3);
    if (inp.fire) this.actionFire(p);
    if (inp.ejectPressed) this.actionEjectOrChute(p);
  }

  private stepPlanePhysics(p: PlaneEntity, enemy: PlaneEntity): void {
    if (p.throttling) this.actionAccelerate(p);

    if (p.state === 3) {
      p.respawnTimer++;
      if (p.respawnTimer > 50) {
        p.respawnTimer = 0;
        if (p.pilotState === 0) {
          this.respawnPlane(p);
        }
      }
    } else if (p.state === 0) {
      if (p.orientation === 2) p.fpX -= p.speed;
      else p.fpX += p.speed;
    } else if (p.state === 1) {
      p.fpX += (fpSin(p.angle) * p.speed) >> 7;
      const climbVy = (fpCos(p.angle) * p.speed) >> 7;
      p.fpY -= climbVy;

      if (p.frame > 1 && p.frame < 7) {
        p.speed -= fpCos(p.angle) >> 5;
        if (p.speed < 0) p.speed = 0;
      } else if (p.frame > 9 && p.frame < 15) {
        p.speed -= fpCos(p.angle) >> 5;
        if (p.speed > 350) p.speed = 350;
      }

      let stallDrop = 0;
      if (p.speed < 230) {
        stallDrop = Math.trunc((250 * (230 - p.speed)) / 230);
        p.fpY += stallDrop;
      }
      if (stallDrop > climbVy) {
        p.throttling = false;
      }
    } else if (p.state === 4) {
      // Crippled fiery nosedive: engine dead, gravity pulls nose down and accelerates toward ground!
      p.downedVy = Math.min(370, p.downedVy + 22);
      const fwdSpeed = Math.min(p.speed, 210);
      p.fpX += (fpSin(p.angle) * fwdSpeed) >> 7;
      const residualLift = (fpCos(p.angle) * Math.min(p.speed, 110)) >> 7;
      p.fpY += Math.max(45, p.downedVy - residualLift);
      p.speed = Math.max(90, p.speed - 4);

      if (p.turnCd === 0) {
        if (p.frame !== 12) {
          if (p.frame < 5 || p.frame > 12) {
            p.frame--;
            if (p.frame < 0) p.frame = 15;
          } else if (p.frame > 4 && p.frame < 12) {
            p.frame++;
          }
          p.angle = p.orientation === 2 ? PLANE_ANGLES[p.frame] : PLANE_ANGLES[p.frame + 16];
        }
        p.turnCd = 2;
      }
    } else if (p.state === 2) {
      // Ground crash burning wreck frames 0..6 (7 ticks)
      if (p.frame < 7) {
        p.frame++;
      } else {
        p.state = 3;
        if (p.pilotState === 0) {
          this.triggerTaunt(enemy);
        }
      }
    }

    // Pilot physics (e.java lines 425-493)
    if (p.pilotState === 1 || p.pilotState === 5) {
      p.pilotFpX += p.pilotVx;
      p.pilotFpY += p.pilotVy;
      p.pilotVy += 10;
      if (p.pilotVx > 8) p.pilotVx -= 8;
      else if (p.pilotVx < -8) p.pilotVx += 8;
      p.pilotFrame = p.pilotFrame === 0 ? 1 : 0;
    } else if (p.pilotState === 2) {
      p.pilotFpX += p.pilotVx;
      p.pilotFpY += p.pilotVy;
      p.pilotSubTick++;
      if (p.pilotSubTick > 1) {
        p.pilotSubTick = 0;
        p.pilotVy += -15;
        if (p.pilotVy < 70) p.pilotVy = 70;
      }
      if (p.pilotVx > 8) p.pilotVx -= 8;
      else if (p.pilotVx < -8) p.pilotVx += 8;
      else p.chuteTilt = 1;

      p.pilotAnimTick++;
      if (p.pilotAnimTick > 3) {
        p.pilotAnimTick = 0;
        p.pilotFrame = p.pilotFrame === 0 ? 1 : 0;
      }
    } else if (p.pilotState === 3) {
      // Angel ascending
      p.pilotFpY -= 30;
      if (p.pilotFrame !== 3) {
        p.pilotAnimTick++;
        if (p.pilotAnimTick > 1) {
          p.pilotAnimTick = 0;
          p.pilotFrame++;
          if (p.pilotFrame === 3) p.pilotFrame = 0;
        }
        p.pilotSubTick++;
        if (p.pilotSubTick === 40) {
          p.pilotSubTick = 0;
          p.pilotFrame = 3;
        }
      } else {
        p.pilotSubTick++;
        if (p.pilotSubTick > 3) {
          p.pilotSubTick = 0;
          this.respawnPlane(p);
        }
      }
    }

    if (p.turnCd > 0) p.turnCd--;
    if (p.fireCd > 0) p.fireCd--;
    if (p.state === 0) {
      // Always protected on the runway during takeoff roll + 45 ticks (2.25s) once airborne
      p.invincibleTicks = Math.max(p.invincibleTicks, 45);
    } else if (p.state === 1 && p.invincibleTicks > 0) {
      p.invincibleTicks--;
    } else if (p.state >= 2) {
      p.invincibleTicks = 0;
    }

    p.x = p.fpX >> 6;
    p.y = p.fpY >> 6;
    let px = p.pilotFpX >> 6;
    const py = p.pilotFpY >> 6;

    // Plane crash into ground or barn (either live flight or crippled fiery nosedive!)
    const hitBarn = p.y > 164 && p.x > 104 && p.x < 150;
    const hitGround = p.y > 182;
    if ((p.state < 2 || p.state === 4) && (hitGround || hitBarn)) {
      const wasDowned = p.state === 4;
      p.y = hitBarn && p.y <= 176 ? 166 : 184;
      p.fpY = p.y << 6;
      if (!wasDowned && p.pilotState === 0) {
        p.score = Math.max(0, p.score - 1);
        this.notifyScoreChanged();
      }
      this.crashPlaneOnGround(p, wasDowned);
    }

    // Pilot touches ground
    if ((p.pilotState === 1 || p.pilotState === 2 || p.pilotState === 5) && py > 185) {
      p.pilotFpY = 185 << 6;
      if (p.pilotVy > 160) {
        // Hard ground splat!
        this.soundQueue.push('splat');
        p.pilotState = 3;
        p.pilotFrame = 0;
        p.pilotSubTick = 0;
        p.score = Math.max(0, p.score - 1);
        this.triggerTaunt(enemy);
        this.notifyScoreChanged();
      } else {
        p.pilotState = 4;
        p.pilotFrame = 2;
        if (px > 109 && px < 145) {
          this.soundQueue.push('rescue');
          this.respawnPlane(p);
        }
      }
    }

    // Unpiloted plane noses downward every 5 ticks
    if (p.pilotState !== 0 && p.state === 1 && p.turnCd === 0) {
      if (p.frame < 5 || p.frame > 12) {
        p.frame--;
        if (p.frame === -1) p.frame = 15;
      } else if (p.frame > 4 && p.frame < 12) {
        p.frame++;
      }
      p.angle = p.orientation === 2 ? PLANE_ANGLES[p.frame] : PLANE_ANGLES[p.frame + 16];
      p.turnCd = 5;
    }

    // Horizontal wrap-around for plane & pilot
    if (p.x < 0) {
      p.x = 255;
      p.fpX = 255 << 6;
      p.prevX = 255;
    } else if (p.x > 255) {
      p.x = 0;
      p.fpX = 0;
      p.prevX = 0;
    }

    if (px < 0) {
      px = 255;
      p.pilotFpX = 255 << 6;
      p.prevPilotX = 255;
    } else if (px > 255) {
      px = 0;
      p.pilotFpX = 0;
      p.prevPilotX = 0;
    }

    // Ceiling clamp
    if (p.y < 0) {
      p.y = 0;
      p.fpY = 0;
      p.speed = Math.max(0, p.speed - 10);
    } else if (p.y > ARENA_HEIGHT) {
      p.y = 0;
      p.fpY = 0;
    }
  }

  private stepBulletsAndSmoke(p: PlaneEntity, enemy: PlaneEntity): void {
    // Dirt hit animation advance
    if (p.dirtHitX !== 255) {
      p.dirtHitFrame++;
      if (p.dirtHitFrame >= 5) {
        p.dirtHitX = 255;
        p.dirtHitFrame = 0;
      }
    }

    const ex = enemy.fpX >> 6;
    const ey = enemy.fpY >> 6;
    const epx = enemy.pilotFpX >> 6;
    const epy = enemy.pilotFpY >> 6;

    for (const b of p.bullets) {
      if (b.y === 255) continue;

      b.age++;
      if (b.age > 20) {
        b.y = 255;
        this.recordShot(p, false);
        continue;
      }

      const prevBx = b.x;
      const prevBy = b.y;
      b.x += (fpSin(b.angle) * 10) >> 7;
      b.y -= (fpCos(b.angle) * 10) >> 7;

      // Check enemy targets using swept segment distance BEFORE ground deletion
      // so fast 10px/tick bullets never tunnel through running pilots or planes!
      if (enemy.active) {
        // 1. Bullet vs enemy plane (respects spawn invincibility!)
        if (enemy.state < 2 && enemy.invincibleTicks <= 0) {
          if (distSqPointToSegment(ex, ey, prevBx, prevBy, b.x, b.y) < 88) {
            enemy.damage++;
            enemy.perfectRun = false;
            if (enemy.damage > 2) {
              this.cripplePlane(enemy);
              if (enemy.pilotState === 0) {
                p.score++;
                this.notifyScoreChanged();
              }
            } else {
              this.soundQueue.push('hit');
            }
            b.y = 255;
            this.recordShot(p, true);
            continue;
          }
        }

        // 2. Bullet vs ejected / parachuting / ground-running enemy pilot (+2 points!)
        if (enemy.pilotState > 0 && enemy.pilotState !== 3) {
          // Center slightly above feet (epy - 2) when running on grass; generous 8.5px radius prevents tunneling
          const targetPy = enemy.pilotState === 4 ? epy - 2 : epy;
          if (distSqPointToSegment(epx, targetPy, prevBx, prevBy, b.x, b.y) < 72) {
            this.soundQueue.push('splat');
            enemy.pilotState = 3;
            enemy.pilotFrame = 0;
            enemy.pilotSubTick = 0;
            b.y = 255;
            this.recordShot(p, true);
            p.score += 2;
            this.notifyScoreChanged();
            this.triggerTaunt(p);
            continue;
          }

          // 3. Bullet vs open enemy parachute canopy
          if (enemy.pilotState === 2) {
            if (distSqPointToSegment(epx, epy - 11, prevBx, prevBy, b.x, b.y) < 90) {
              this.soundQueue.push('chute_pop');
              enemy.pilotState = 5;
              b.y = 255;
              this.recordShot(p, true);
              continue;
            }
          }
        }
      }

      // 4. Bullet vs ground or central barn
      const hitGround = b.y > 189;
      const hitBarn = b.y > 168 && b.x > 109 && b.x < 145;
      if (hitGround || hitBarn) {
        p.dirtHitX = b.x + 1;
        p.dirtHitY = hitBarn ? 169 : 189;
        p.dirtHitFrame = 0;
        b.y = 255;
        this.recordShot(p, false);
        continue;
      }
    }

    // Smoke & fire trail advancement (active during damaged flight AND crippled fiery nosedive!)
    if ((p.state < 2 && p.damage > 0) || p.state === 4) {
      const dmgLevel = p.state === 4 ? 3 : p.damage;
      if (dmgLevel >= 2) {
        p.fireAnim = (p.fireAnim + 1) % 3;
      }
      let spawnedThisTick = false;
      for (let i = 5; i >= 0; i--) {
        const sm = p.smoke[i];
        if (sm.x === -1) {
          if (!spawnedThisTick && this.randInt(12) < dmgLevel * 3) {
            sm.x = p.fpX >> 6;
            sm.y = p.fpY >> 6;
            sm.frame = 0;
            spawnedThisTick = true;
          }
        } else {
          sm.frame++;
          if (sm.frame > 4) sm.x = -1;
        }
      }
    }
  }
}
