#!/usr/bin/env python3
"""
4x xBR Edge-Directed Pixel-Art Upscaler for BT Biplanes.
Upscales all 2004 J2ME sprites (256x208 base world -> 1024x832 4x HD world)
using vectorized 5x5 neighborhood xBR 2x -> 4x slope & diagonal reconstruction,
preserving crisp outlines and sharp silhouettes without bilinear blur.
"""

import os
import numpy as np
from PIL import Image


def rgba_dist(p1: np.ndarray, p2: np.ndarray) -> np.ndarray:
    """Perceptual RGBA distance on float32 arrays [..., 4] in [0..255]."""
    a1 = p1[..., 3:4] / 255.0
    a2 = p2[..., 3:4] / 255.0
    da = np.abs(p1[..., 3] - p2[..., 3]) * 2.5

    # Compare premultiplied RGB using perceptual YUV-like weights
    dr = p1[..., 0] * a1[..., 0] - p2[..., 0] * a2[..., 0]
    dg = p1[..., 1] * a1[..., 0] - p2[..., 1] * a2[..., 0]
    db = p1[..., 2] * a1[..., 0] - p2[..., 2] * a2[..., 0]

    y = np.abs(0.299 * dr + 0.587 * dg + 0.114 * db)
    u = np.abs(-0.169 * dr - 0.331 * dg + 0.500 * db)
    v = np.abs(0.500 * dr - 0.419 * dg - 0.081 * db)
    return 48.0 * (y / 255.0) + 7.0 * (u / 255.0) + 6.0 * (v / 255.0) + (da / 255.0) * 48.0


def blend_premult(base: np.ndarray, over: np.ndarray, w_over: np.ndarray) -> np.ndarray:
    """Alpha-aware linear blend between two RGBA float32 pixels."""
    w = w_over[..., None]
    a1 = base[..., 3:4]
    a2 = over[..., 3:4]
    out_a = a1 * (1.0 - w) + a2 * w

    rgb1 = base[..., :3] * a1
    rgb2 = over[..., :3] * a2
    safe_a = np.where(out_a > 1e-3, out_a, 1.0)
    out_rgb = np.where(out_a > 1e-3, (rgb1 * (1.0 - w) + rgb2 * w) / safe_a, 0.0)
    return np.concatenate([out_rgb, out_a], axis=-1)


def xbr_2x(img_arr: np.ndarray, tile_x: bool = False) -> np.ndarray:
    """Vectorized xBR 2x pass on an (H, W, 4) uint8 RGBA image."""
    src = img_arr.astype(np.float32)
    pad_mode_x = "wrap" if tile_x else "edge"
    # Pad Y with edge, X with wrap or edge (2px border for 5x5 xBR window)
    p = np.pad(src, ((2, 2), (0, 0), (0, 0)), mode="edge")
    p = np.pad(p, ((0, 0), (2, 2), (0, 0)), mode=pad_mode_x)

    h, w, _ = src.shape

    def at(dy: int, dx: int) -> np.ndarray:
        return p[2 + dy : 2 + dy + h, 2 + dx : 2 + dx + w]

    # 5x5 neighborhood names around E = (0, 0)
    A1, B1, C1 = at(-2, -1), at(-2, 0), at(-2, 1)
    A0, A, B, C, C4 = at(-1, -2), at(-1, -1), at(-1, 0), at(-1, 1), at(-1, 2)
    D0, D, E, F, F4 = at(0, -2), at(0, -1), at(0, 0), at(0, 1), at(0, 2)
    G0, G, H, I, I4 = at(1, -2), at(1, -1), at(1, 0), at(1, 1), at(1, 2)
    G5, H5, I5 = at(2, -1), at(2, 0), at(2, 1)

    def solve_corner(
        b: np.ndarray, c: np.ndarray, d: np.ndarray, f: np.ndarray,
        g: np.ndarray, h_px: np.ndarray, i: np.ndarray,
        e: np.ndarray, c4: np.ndarray, i4: np.ndarray,
        h5: np.ndarray, f4: np.ndarray, g5: np.ndarray, c1: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Compute bottom-right corner E3 and optional 2:1 slope contributions to E1, E2."""
        e_val = (
            rgba_dist(e, c) + rgba_dist(e, g)
            + rgba_dist(i, h5) + rgba_dist(i, f4)
            + 4.0 * rgba_dist(h_px, f)
        )
        i_val = (
            rgba_dist(h_px, d) + rgba_dist(h_px, i5_alias := g5)
            + rgba_dist(f, i4) + rgba_dist(f, b)
            + 4.0 * rgba_dist(e, i)
        )
        _ = i5_alias

        px = np.where((rgba_dist(e, f) <= rgba_dist(e, h_px))[..., None], f, h_px)

        edge = (e_val < i_val) & (
            (rgba_dist(e, f) > 0.5) | (rgba_dist(e, h_px) > 0.5)
        )

        # 2:1 steep / shallow slope detection
        ke = rgba_dist(f, g)
        ki = rgba_dist(h_px, c)
        left_slope = (ke * 2.0 <= ki) & (rgba_dist(e, g) > 1.5) & (rgba_dist(d, g) <= 6.0)
        up_slope = (ki * 2.0 <= ke) & (rgba_dist(e, c) > 1.5) & (rgba_dist(b, c) <= 6.0)

        w_e3 = np.where(
            edge,
            np.where(left_slope | up_slope, 0.75, 0.5),
            0.0,
        )
        w_e2 = np.where(edge & left_slope, 0.25, 0.0)
        w_e1 = np.where(edge & up_slope, 0.25, 0.0)
        _ = (c4, c1)
        return (
            blend_premult(e, px, w_e3),
            blend_premult(e, px, w_e1),
            blend_premult(e, px, w_e2),
        )

    # Bottom-Right (E3)
    e3, e1_br, e2_br = solve_corner(B, C, D, F, G, H, I, E, C4, I4, H5, F4, I5, C1)
    # Bottom-Left (E2) - rotate 90 deg CW
    e2, e3_bl, e0_bl = solve_corner(F, I, B, H, A, D, G, E, I5, G0, D0, H5, G5, I4)
    # Top-Left (E0) - rotate 180 deg
    e0, e2_tl, e1_tl = solve_corner(H, G, F, D, C, B, A, E, G0, A0, B1, D0, A1, G5)
    # Top-Right (E1) - rotate 270 deg CW
    e1, e0_tr, e3_tr = solve_corner(D, A, H, B, I, F, C, E, A1, C1, F4, B1, C4, A0)

    # Combine primary corner results with 2:1 slope hints
    c00 = blend_premult(e0, blend_premult(e0_bl, e0_tr, np.full((h, w), 0.5)), np.full((h, w), 0.25))
    c01 = blend_premult(e1, blend_premult(e1_br, e1_tl, np.full((h, w), 0.5)), np.full((h, w), 0.25))
    c10 = blend_premult(e2, blend_premult(e2_br, e2_tl, np.full((h, w), 0.5)), np.full((h, w), 0.25))
    c11 = blend_premult(e3, blend_premult(e3_bl, e3_tr, np.full((h, w), 0.5)), np.full((h, w), 0.25))

    out = np.zeros((h * 2, w * 2, 4), dtype=np.float32)
    out[0::2, 0::2] = c00
    out[0::2, 1::2] = c01
    out[1::2, 0::2] = c10
    out[1::2, 1::2] = c11
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)


def upscale_file(src_path: str, dst_path: str, tile_x: bool = False) -> None:
    im = Image.open(src_path).convert("RGBA")
    arr = np.array(im)
    pass1 = xbr_2x(arr, tile_x=tile_x)
    pass2 = xbr_2x(pass1, tile_x=tile_x)
    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    Image.fromarray(pass2, mode="RGBA").save(dst_path, optimize=True)


def main() -> None:
    base = "/Users/farhan/bt-biplanes/public/assets"
    hd = os.path.join(base, "hd")

    count = 0
    for i in range(32):
        upscale_file(
            os.path.join(base, "planes", f"p_{i:02d}.png"),
            os.path.join(hd, "planes", f"p_{i:02d}.png"),
        )
        count += 1

    for i in range(72):
        upscale_file(
            os.path.join(base, "sprites", f"s_{i:02d}.png"),
            os.path.join(hd, "sprites", f"s_{i:02d}.png"),
        )
        count += 1

    for name, tile in [
        ("ba_ground.png", True),
        ("bb_sky.png", True),
        ("bc_tauntbox.png", False),
        ("a9_00_cloud.png", False),
    ]:
        upscale_file(os.path.join(base, name), os.path.join(hd, name), tile_x=tile)
        count += 1

    print(f"Upscaled {count} sprites & tiles 4x (xBR) into {hd}")


if __name__ == "__main__":
    main()
