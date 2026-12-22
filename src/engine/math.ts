/**
 * Exact fixed-point integer trigonometry, angle tables, and AI coefficients
 * extracted from Morpheme Ltd.'s 2004 J2ME classic "Bluetooth Biplanes" (b.class & e.class).
 */

export const ARENA_WIDTH = 256;
export const ARENA_HEIGHT = 208;
export const TICK_MS = 50; // 20 Hz authentic J2ME simulation tick (cfg[0] = 50ms)
export const DEFAULT_WIN_SCORE = 10;

// Spawn X coordinates: index 0 = Red (right side, 239), index 1 = Blue (left side, 16)
export const SPAWN_X_RED = 239;
export const SPAWN_X_BLUE = 16;
export const SPAWN_Y = 180;

// Barn geometry (drawn at x=109, y=168, 35x22)
export const BARN_X = 109;
export const BARN_Y = 168;

// Exact 90-entry sine lookup table scaled to [0..128] (b.dl)
const SIN_LUT: readonly number[] = [
  0, 2, 4, 7, 9, 11, 13, 16, 18, 20, 22, 24, 27, 29, 31, 33, 35, 37,
  40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64, 66, 68, 70, 72, 73,
  75, 77, 79, 81, 82, 84, 86, 87, 89, 91, 92, 94, 95, 97, 98, 99, 101, 102,
  104, 105, 106, 107, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 119, 120, 121,
  122, 122, 123, 124, 124, 125, 125, 126, 126, 126, 127, 127, 127, 128, 128, 128, 128, 128,
];

// Exact 10x10 integer atan lookup table (b.dm)
const ATAN_LUT: readonly (readonly number[])[] = [
  [45, 27, 18, 14, 11, 9, 8, 7, 6, 6],
  [63, 45, 34, 27, 22, 18, 16, 14, 13, 11],
  [72, 56, 45, 37, 31, 27, 23, 21, 18, 17],
  [76, 63, 53, 45, 39, 34, 30, 27, 24, 22],
  [79, 68, 59, 51, 45, 40, 36, 32, 29, 27],
  [81, 72, 63, 56, 50, 45, 41, 37, 34, 31],
  [82, 74, 67, 60, 54, 49, 45, 41, 38, 35],
  [83, 76, 69, 63, 58, 53, 49, 45, 42, 39],
  [84, 77, 72, 66, 61, 56, 52, 48, 45, 42],
  [84, 79, 73, 68, 63, 59, 55, 51, 48, 45],
];

// 32-entry discrete plane angle table (e.az): [0..15] Red (left-facing), [16..31] Blue (right-facing)
export const PLANE_ANGLES: readonly number[] = (() => {
  const az = new Array<number>(32).fill(0);
  for (let n2 = 15; n2 >= 0; n2--) {
    let n3 = n2 - 12;
    if (n3 < 0) n3 = 16 + n3;
    az[n3] = Math.trunc((360 * n2) / 16);
  }
  const blueMap = [8, 7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9];
  for (let i = 0; i < 16; i++) {
    az[16 + i] = az[blueMap[i]];
  }
  return az;
})();

export function wrapDeg(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

/** Fixed-point sin(deg) in [-128..128], where 0 deg = North (up), 90 deg = East (right) */
export function fpSin(deg: number): number {
  const n = wrapDeg(deg);
  if (n < 90) return SIN_LUT[n];
  if (n === 90) return 128;
  if (n < 180) return SIN_LUT[180 - n];
  if (n === 180) return 0;
  if (n < 270) return -SIN_LUT[n - 180];
  if (n === 270) return -128;
  if (n < 360) return -SIN_LUT[360 - n];
  return 1;
}

/** Fixed-point cos(deg) in [-128..128] */
export function fpCos(deg: number): number {
  return fpSin(wrapDeg(deg + 90));
}

/** Exact Morpheme bearing calculation b.b(x1, y1, x2, y2) -> angle in [0..359] */
export function bearingDeg(x1: number, y1: number, x2: number, y2: number): number {
  let dxPos = true;
  let dyPos = true;
  let dx = x1 - x2;
  let dy = y1 - y2;
  if (dy < 0) dyPos = false;
  if (dx < 0) dxPos = false;
  if (dx === 0) return dy >= 0 ? 0 : 180;
  if (dy === 0) return dx >= 0 ? 270 : 90;
  dx = Math.abs(dx);
  dy = Math.abs(dy);
  const sum = dx + dy;
  const ix = Math.min(9, Math.trunc((dx * 10) / sum));
  const iy = Math.min(9, Math.trunc((dy * 10) / sum));
  if (!dxPos && dyPos) return ATAN_LUT[ix][iy];
  if (!dxPos && !dyPos) return 90 + ATAN_LUT[iy][ix];
  if (dxPos && !dyPos) return 180 + ATAN_LUT[ix][iy];
  return 270 + ATAN_LUT[iy][ix];
}

/** Exact Morpheme AI steering decision b.b(curAngle, targetAngle): 0 = fire, 2 = CCW (left), 3 = CW (right) */
export function steerTowardAngle(curDeg: number, targetDeg: number): 0 | 2 | 3 {
  if (Math.abs(curDeg - targetDeg) <= 22) return 0;
  if (targetDeg >= curDeg) {
    const cw = targetDeg - curDeg;
    const ccw = 360 - targetDeg + curDeg;
    return cw <= ccw ? 3 : 2;
  }
  const ccw = curDeg - targetDeg;
  const cw = 360 - curDeg + targetDeg;
  return ccw <= cw ? 2 : 3;
}

export interface AiProfile {
  id: number;
  name: string;
  label: string;
  portraitIdx: number; // 39..42 in a8
  aimSkipMod: number;   // ag
  groundMargin: number; // ah
  bulletSense: number;  // ai
  chuteDelay: number;   // aj
  chuteSteer: number;   // ak
  ceilMargin: number;   // al
  terrainReact: number; // am
}

// Exact 28-byte AI table unpacked from /r (b.bs)
export const AI_PROFILES: readonly AiProfile[] = [
  { id: 0, name: 'Arno', label: 'Arno (Easy)', portraitIdx: 39, aimSkipMod: 8, groundMargin: 65, bulletSense: 0, chuteDelay: 5, chuteSteer: 20, ceilMargin: 15, terrainReact: 2 },
  { id: 1, name: 'Hans', label: 'Hans (Medium)', portraitIdx: 40, aimSkipMod: 4, groundMargin: 45, bulletSense: 60, chuteDelay: 8, chuteSteer: 15, ceilMargin: 10, terrainReact: 1 },
  { id: 2, name: 'FiFi', label: 'FiFi (Hard)', portraitIdx: 41, aimSkipMod: 2, groundMargin: 30, bulletSense: 30, chuteDelay: 10, chuteSteer: 10, ceilMargin: 0, terrainReact: 0 },
  { id: 3, name: 'STINKOR', label: 'STINKOR (Expert)', portraitIdx: 42, aimSkipMod: 1, groundMargin: 30, bulletSense: 30, chuteDelay: 10, chuteSteer: 10, ceilMargin: 0, terrainReact: 0 },
];

export interface PilotCharacter {
  id: number;
  name: string;
  portraitIdx: number; // 35..38 for blue heroes, 39..42 for red rivals
}

export const BLUE_PILOTS: readonly PilotCharacter[] = [
  { id: 0, name: 'Victoria', portraitIdx: 35 },
  { id: 1, name: 'Windy', portraitIdx: 36 },
  { id: 2, name: 'Arthur', portraitIdx: 37 },
  { id: 3, name: 'Balloon-Headed Boy', portraitIdx: 38 },
];

export const RED_PILOTS: readonly PilotCharacter[] = [
  { id: 4, name: 'Arno', portraitIdx: 39 },
  { id: 5, name: 'Hans', portraitIdx: 40 },
  { id: 6, name: 'FiFi', portraitIdx: 41 },
  { id: 7, name: 'STINKOR', portraitIdx: 42 },
];
