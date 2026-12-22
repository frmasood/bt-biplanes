export interface BitmapFontMeta {
  name: string;
  cols: number;
  cellW: number;
  cellH: number;
  chars: string;
  widths: number[];
}

export interface GameMetadata {
  fonts: {
    f: BitmapFontMeta;
    fzr: BitmapFontMeta;
    fzb: BitmapFontMeta;
  };
  strings: {
    tg: string[];
    tm: string[];
    tt: string[];
  };
}

export interface RemasterBank {
  planes: HTMLImageElement[]; // 0..31
  sprites: Record<number, HTMLImageElement>;
  background: HTMLImageElement;
  cloud: HTMLImageElement;
  zeppelinBoard: { x: number; y: number; w: number; h: number };
}

export interface RetroBank {
  planes: HTMLImageElement[];  // 0..31
  sprites: HTMLImageElement[]; // 0..71
  ground: HTMLImageElement;
  sky: HTMLImageElement;
  tauntBox: HTMLImageElement;
  cloud: HTMLImageElement;
}

export interface LoadedAssets {
  remaster: RemasterBank;
  retro: RetroBank;
  fonts: {
    f: { img: HTMLImageElement; meta: BitmapFontMeta };
    fzr: { img: HTMLImageElement; meta: BitmapFontMeta };
    fzb: { img: HTMLImageElement; meta: BitmapFontMeta };
  };
  meta: GameMetadata;
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

const REMASTER_SPRITE_INDICES = [
  ...Array.from({ length: 51 }, (_, i) => i), // 0..50
  53, 54, 55, 56, 57,
  60, 61, 62, 63, 64, 67,
];

async function loadRemasterBank(): Promise<RemasterBank> {
  const manifestRes = await fetch('./assets/remaster/manifest.json');
  const manifest = (await manifestRes.json()) as {
    scale: number;
    zeppelinBoard: { x: number; y: number; w: number; h: number };
  };

  const planePromises = Array.from({ length: 32 }, (_, i) =>
    loadImg(`./assets/remaster/planes/p_${String(i).padStart(2, '0')}.png`)
  );

  const spriteEntries = await Promise.all(
    REMASTER_SPRITE_INDICES.map(async (idx) => {
      const img = await loadImg(`./assets/remaster/sprites/s_${String(idx).padStart(2, '0')}.png`);
      return [idx, img] as const;
    })
  );

  const [planes, background, cloud] = await Promise.all([
    Promise.all(planePromises),
    loadImg('./assets/remaster/background.png'),
    loadImg('./assets/remaster/cloud.png'),
  ]);

  const sprites: Record<number, HTMLImageElement> = {};
  for (const [idx, img] of spriteEntries) {
    sprites[idx] = img;
  }

  return {
    planes,
    sprites,
    background,
    cloud,
    zeppelinBoard: manifest.zeppelinBoard,
  };
}

async function loadRetroBank(): Promise<RetroBank> {
  const planePromises = Array.from({ length: 32 }, (_, i) =>
    loadImg(`./assets/planes/p_${String(i).padStart(2, '0')}.png`)
  );
  const spritePromises = Array.from({ length: 72 }, (_, i) =>
    loadImg(`./assets/sprites/s_${String(i).padStart(2, '0')}.png`)
  );
  const [planes, sprites, ground, sky, tauntBox, cloud] = await Promise.all([
    Promise.all(planePromises),
    Promise.all(spritePromises),
    loadImg('./assets/ba_ground.png'),
    loadImg('./assets/bb_sky.png'),
    loadImg('./assets/bc_tauntbox.png'),
    loadImg('./assets/a9_00_cloud.png'),
  ]);
  return { planes, sprites, ground, sky, tauntBox, cloud };
}

export async function loadAllAssets(): Promise<LoadedAssets> {
  const metaRes = await fetch('./assets/metadata.json');
  const meta = (await metaRes.json()) as GameMetadata;

  const [remaster, retro, fontF, fontFzr, fontFzb] = await Promise.all([
    loadRemasterBank(),
    loadRetroBank(),
    loadImg('./assets/fonts/font_f.png'),
    loadImg('./assets/fonts/font_fzr.png'),
    loadImg('./assets/fonts/font_fzb.png'),
  ]);

  return {
    remaster,
    retro,
    fonts: {
      f: { img: fontF, meta: meta.fonts.f },
      fzr: { img: fontFzr, meta: meta.fonts.fzr },
      fzb: { img: fontFzb, meta: meta.fonts.fzb },
    },
    meta,
  };
}
