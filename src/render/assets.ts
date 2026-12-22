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

export interface SpriteBank {
  planes: HTMLImageElement[];  // 32
  sprites: HTMLImageElement[]; // 72
  ground: HTMLImageElement;
  sky: HTMLImageElement;
  tauntBox: HTMLImageElement;
  cloud: HTMLImageElement;
}

export interface LoadedAssets {
  hd: SpriteBank;
  retro: SpriteBank;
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

async function loadBank(prefix: string): Promise<SpriteBank> {
  const planePromises = Array.from({ length: 32 }, (_, i) =>
    loadImg(`${prefix}/planes/p_${String(i).padStart(2, '0')}.png`)
  );
  const spritePromises = Array.from({ length: 72 }, (_, i) =>
    loadImg(`${prefix}/sprites/s_${String(i).padStart(2, '0')}.png`)
  );
  const [planes, sprites, ground, sky, tauntBox, cloud] = await Promise.all([
    Promise.all(planePromises),
    Promise.all(spritePromises),
    loadImg(`${prefix}/ba_ground.png`),
    loadImg(`${prefix}/bb_sky.png`),
    loadImg(`${prefix}/bc_tauntbox.png`),
    loadImg(`${prefix}/a9_00_cloud.png`),
  ]);
  return { planes, sprites, ground, sky, tauntBox, cloud };
}

export async function loadAllAssets(): Promise<LoadedAssets> {
  const metaRes = await fetch('./assets/metadata.json');
  const meta = (await metaRes.json()) as GameMetadata;

  const [hd, retro, fontF, fontFzr, fontFzb] = await Promise.all([
    loadBank('./assets/hd'),
    loadBank('./assets'),
    loadImg('./assets/fonts/font_f.png'),
    loadImg('./assets/fonts/font_fzr.png'),
    loadImg('./assets/fonts/font_fzb.png'),
  ]);

  return {
    hd,
    retro,
    fonts: {
      f: { img: fontF, meta: meta.fonts.f },
      fzr: { img: fontFzr, meta: meta.fonts.fzr },
      fzb: { img: fontFzb, meta: meta.fonts.fzb },
    },
    meta,
  };
}
