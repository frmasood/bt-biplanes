#!/usr/bin/env python3
"""
Processes Nano Banana generated HD artwork into crisp transparent game sprites,
32 rotated biplane frames, seamless panorama background, 8 character portraits,
and multi-frame VFX for the BT Biplanes 1536x1248 (6x HD) Remaster renderer.
"""

from collections import deque
import json
import os
import sys
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter


PLANE_ANGLES = [0] * 32
for _n2 in range(15, -1, -1):
    _n3 = _n2 - 12
    if _n3 < 0:
        _n3 += 16
    PLANE_ANGLES[_n3] = (360 * _n2) // 16
_BLUE_MAP = [8, 7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9]
for _i in range(16):
    PLANE_ANGLES[16 + _i] = PLANE_ANGLES[_BLUE_MAP[_i]]


def floodfill_white_cutout(im: Image.Image, tol: float = 48.0, trim: bool = True) -> Image.Image:
    """
    Removes exterior solid white/near-white background via 8-connected edge flood-fill,
    preserving all interior whites enclosed inside dark sprite outlines, and de-fringes
    the 1-2px outer anti-aliased border so zero white halo remains against colored skies.
    """
    rgba = np.array(im.convert("RGBA"), dtype=np.float32)
    h, w, _ = rgba.shape

    # Estimate exterior background color from the 4 corners
    corners = np.array([
        rgba[0, 0, :3],
        rgba[0, w - 1, :3],
        rgba[h - 1, 0, :3],
        rgba[h - 1, w - 1, :3],
    ])
    bg = np.median(corners, axis=0)

    diff = np.linalg.norm(rgba[:, :, :3] - bg[None, None, :], axis=-1)
    lum = 0.299 * rgba[:, :, 0] + 0.587 * rgba[:, :, 1] + 0.114 * rgba[:, :, 2]
    can_flood = (diff <= tol) & (lum > 140.0) & (rgba[:, :, 3] > 0)

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        if can_flood[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if can_flood[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if can_flood[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if can_flood[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        for ny, nx in (
            (cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1),
            (cy - 1, cx - 1), (cy - 1, cx + 1), (cy + 1, cx - 1), (cy + 1, cx + 1),
        ):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and can_flood[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    rgba[visited, 3] = 0.0

    # De-fringe 1px boundary pixels touching exterior transparency
    pad_vis = np.pad(visited, 1, mode="constant", constant_values=True)
    touches_bg = (
        pad_vis[:-2, 1:-1] | pad_vis[2:, 1:-1] | pad_vis[1:-1, :-2] | pad_vis[1:-1, 2:]
        | pad_vis[:-2, :-2] | pad_vis[:-2, 2:] | pad_vis[2:, :-2] | pad_vis[2:, 2:]
    ) & (~visited)

    fringe = touches_bg & (diff < 115.0) & (lum > 155.0)
    if np.any(fringe):
        # Softly attenuate bright white outer anti-alias fringe and un-premultiply white
        alpha_factor = np.clip((diff[fringe] - 18.0) / 97.0, 0.0, 1.0)
        rgba[fringe, 3] *= alpha_factor
        safe_a = np.maximum(alpha_factor[:, None], 0.15)
        rgba[fringe, :3] = np.clip(
            (rgba[fringe, :3] - bg[None, :] * (1.0 - alpha_factor[:, None])) / safe_a,
            0.0,
            255.0,
        )

    out = Image.fromarray(np.clip(np.rint(rgba), 0, 255).astype(np.uint8), mode="RGBA")
    if trim:
        bbox = out.getbbox()
        if bbox:
            out = out.crop(bbox)
    return out


def cutout_with_enclosed_holes(im: Image.Image, tol: float = 22.0) -> Image.Image:
    """
    Flood-fills exterior white background AND punches out enclosed pure-white holes
    (such as hollow smoke-ring centers, cogwheel centers, and gaps between wooden wing struts).
    """
    cut = floodfill_white_cutout(im, tol=tol, trim=True)
    arr = np.array(cut, dtype=np.float32)
    sat = arr[:, :, :3].max(axis=-1) - arr[:, :, :3].min(axis=-1)
    holes = (arr[:, :, 0] > 246) & (arr[:, :, 1] > 246) & (arr[:, :, 2] > 246) & (sat < 7)
    arr[holes, 3] = 0.0
    pad_h = np.pad(holes, 1, mode="constant", constant_values=False)
    adj = (pad_h[:-2, 1:-1] | pad_h[2:, 1:-1] | pad_h[1:-1, :-2] | pad_h[1:-1, 2:]) & (~holes) & (arr[:, :, 3] > 0)
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    fringe = adj & (lum > 215) & (sat < 18)
    arr[fringe, 3] *= 0.4
    out = Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), mode="RGBA")
    bb = out.getbbox()
    return out.crop(bb) if bb else out


def fit_on_canvas(im: Image.Image, target_w: int, target_h: int, fill_ratio: float = 0.90) -> Image.Image:
    """Fits a trimmed RGBA sprite centered inside (target_w, target_h) preserving aspect ratio."""
    max_w = max(1, int(round(target_w * fill_ratio)))
    max_h = max(1, int(round(target_h * fill_ratio)))
    scale = min(max_w / im.width, max_h / im.height)
    nw = max(1, int(round(im.width * scale)))
    nh = max(1, int(round(im.height * scale)))
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    canvas.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2), resized)
    return canvas


def build_plane_rotations(src_path: str, is_blue: bool, out_dir: str, size: int = 168) -> None:
    """Generates 16 high-res rotated plane sprites matching PLANE_ANGLES."""
    cut = floodfill_white_cutout(Image.open(src_path))
    # Place base plane inside a generously padded square before rotating so wingtips never clip!
    work_sz = size * 2
    base = fit_on_canvas(cut, work_sz, work_sz, fill_ratio=0.52)

    os.makedirs(out_dir, exist_ok=True)
    for f in range(16):
        idx = (16 + f) if is_blue else f
        deg = PLANE_ANGLES[idx]
        ccw = (90 - deg) if is_blue else (270 - deg)
        rot = base.rotate(ccw, resample=Image.Resampling.BICUBIC, expand=False)
        final = rot.resize((size, size), Image.Resampling.LANCZOS)
        final.save(os.path.join(out_dir, f"p_{idx:02d}.png"), optimize=True)


def make_horizontally_seamless(im: Image.Image, target_w: int, target_h: int, blend_frac: float = 0.08) -> Image.Image:
    """Resizes panorama and softly cross-fades left/right border band for seamless wrap-around."""
    rgb = im.convert("RGB").resize((target_w, target_h), Image.Resampling.LANCZOS)
    arr = np.array(rgb, dtype=np.float32)
    bw = max(8, int(target_w * blend_frac))
    # Symmetrize the seam across x=0 / x=W-1
    for i in range(bw):
        t = (i + 0.5) / (2.0 * bw)  # 0.0 at seam -> 0.5 inward
        w_self = 0.5 + t
        left_px = arr[:, i].copy()
        right_px = arr[:, target_w - 1 - i].copy()
        arr[:, i] = w_self * left_px + (1.0 - w_self) * right_px
        arr[:, target_w - 1 - i] = w_self * right_px + (1.0 - w_self) * left_px
    return Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), mode="RGB")


def split_portrait_grid_2x4(src_path: str, out_dir: str, size: int = 192) -> list[str]:
    """Splits a 2-row x 4-column portrait sheet into 8 clean square character portraits."""
    im = Image.open(src_path).convert("RGBA")
    arr = np.array(im)
    # Trim outer white margin first
    not_white = np.any(arr[:, :, :3] < 242, axis=-1)
    ys, xs = np.where(not_white)
    if len(xs) > 0 and len(ys) > 0:
        im = im.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))

    w, h = im.size
    cw = w / 4.0
    ch = h / 2.0
    os.makedirs(out_dir, exist_ok=True)
    saved = []
    for row in range(2):
        for col in range(4):
            idx = row * 4 + col
            x0 = int(round(col * cw))
            y0 = int(round(row * ch))
            x1 = int(round((col + 1) * cw))
            y1 = int(round((row + 1) * ch))
            cell = im.crop((x0, y0, x1, y1))
            # Trim any white gutter border around the individual card
            carr = np.array(cell)
            cnw = np.any(carr[:, :, :3] < 242, axis=-1)
            cys, cxs = np.where(cnw)
            if len(cxs) > 10 and len(cys) > 10:
                pad = 2
                cell = cell.crop((
                    max(0, int(cxs.min()) + pad),
                    max(0, int(cys.min()) + pad),
                    min(cell.width, int(cxs.max()) + 1 - pad),
                    min(cell.height, int(cys.max()) + 1 - pad),
                ))
            card = cell.resize((size, size), Image.Resampling.LANCZOS)
            p_out = os.path.join(out_dir, f"portrait_{35 + idx}.png")
            card.save(p_out, optimize=True)
            saved.append(p_out)
    return saved


if __name__ == "__main__":
    print("build_remaster_assets helper module ready.")
