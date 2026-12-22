export type TeamOrientation = 2 | 3; // 3 = Blue (Left spawn, faces Right), 2 = Red (Right spawn, faces Left)

export type PlaneState =
  | 0 // Runway takeoff roll
  | 1 // Airborne flight
  | 2 // Ground crash impact & burning wreck (7 ticks)
  | 3 // Post-crash respawn cooldown
  | 4; // Crippled / shot-down fiery nosedive until ground impact!

export type PilotState =
  | 0 // Inside cockpit
  | 1 // Ejected freefall
  | 2 // Parachute deployed & steerable
  | 3 // Angel ascending to heaven
  | 4 // Landed safely on ground, running toward barn
  | 5; // Parachute shot out — plummeting!

export interface PlayerInput {
  up: boolean;      // Accelerate (Key 2 / Up / W)
  down: boolean;    // Decelerate (Key 8 / Down / S)
  left: boolean;    // Turn CCW / Pilot Left (Key 4 / Left / A)
  right: boolean;   // Turn CW / Pilot Right (Key 6 / Right / D)
  fire: boolean;    // Shoot (Key 5 / # / Space)
  ejectPressed: boolean; // Edge-triggered Eject / Open Parachute (* / E / Shift)
}

export interface BulletState {
  x: number;
  y: number; // 255 = inactive (authentic J2ME sentinel)
  angle: number;
  age: number;
}

export interface SmokePuff {
  x: number; // -1 = inactive
  y: number;
  frame: number; // 0..4
}

export interface SparkParticle {
  fpX: number; // << 5 fixed-point (-1 = inactive)
  fpY: number; // << 5 fixed-point
  vx: number;
  vy: number;
  spriteIdx: number; // 53..56
}

export interface PlaneEntity {
  index: 0 | 1; // 0 = Blue (Left), 1 = Red (Right)
  orientation: TeamOrientation; // 3 = Blue, 2 = Red
  portraitIdx: number; // 35..42 in a8
  pilotName: string;
  active: boolean;

  state: PlaneState;
  fpX: number; // << 6 fixed-point
  fpY: number; // << 6 fixed-point
  x: number;   // pixel X (0..255)
  y: number;   // pixel Y (0..208)
  prevX: number; // for 60fps render interpolation
  prevY: number;

  frame: number; // 0..15 rotation index
  speed: number; // g (0..250 normal, up to 350 in dive)
  angle: number; // h (degrees)
  turnCd: number; // j
  fireCd: number; // k
  respawnTimer: number; // l
  invincibleTicks: number; // Spawn protection timer (20Hz ticks)
  downedVy: number; // downward fall velocity during crippled fiery nosedive (state === 4)

  score: number; // m
  shotsFired: number; // n
  shotsHit: number; // o
  accuracy: number; // af (0..100)
  damage: number; // p (0..2; >2 explodes)
  fireAnim: number; // q (0..2)
  perfectRun: boolean; // at (never scratched)
  throttling: boolean; // as

  dirtHitX: number; // r (255 = inactive)
  dirtHitY: number;
  dirtHitFrame: number; // s (0..4)

  pilotState: PilotState; // v
  pilotFpX: number; // w (<< 6)
  pilotFpY: number; // x (<< 6)
  prevPilotX: number;
  prevPilotY: number;
  pilotVx: number; // y
  pilotVy: number; // z
  pilotFrame: number; // aa
  pilotAnimTick: number; // ab
  chuteTilt: number; // ac (0=left, 1=center, 2=right)
  pilotSubTick: number; // ad

  // AI runtime state
  isAi: boolean;
  aiId: number; // 0..3
  aiEvadeBail: boolean; // ar
  aiChuteDir: number; // t

  bullets: [BulletState, BulletState];
  smoke: SmokePuff[];
}

export interface TauntBubble {
  portraitIdx: number;
  orientation: TeamOrientation;
  text: string;
  timer: number; // 45 ticks
}

export type MatchMode = 'ai' | 'local' | 'p2p-host' | 'p2p-guest';

export type SoundEvent =
  | 'shoot'
  | 'hit'
  | 'downed'
  | 'explode'
  | 'eject'
  | 'chute'
  | 'chute_pop'
  | 'splat'
  | 'rescue'
  | 'victory';

export interface WorldSnapshot {
  tick: number;
  winScore: number; // 0 = Practice (endless), 10 = Compete
  winnerIndex: -1 | 0 | 1;
  scoreFlashTimer: number; // a0 (30 ticks big center score)
  zeppelinFpX: number;
  zeppelinY: number;
  clouds: { x: number; y: number; moveLeft: boolean }[];
  planes: [PlaneEntity, PlaneEntity];
  sparks: SparkParticle[];
  taunt: TauntBubble | null;
}
