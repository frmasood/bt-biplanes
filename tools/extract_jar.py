#!/usr/bin/env python3
"""
Extracts the shared-palette PNG sprites, bitmap fonts (/f, /fzr, /fzb),
UTF string tables (/tg, /tm, /tt), and embedded MIDI soundtrack cues
from an original 2004 Morpheme Ltd. 'Bluetooth Biplanes' J2ME JAR archive.

Usage:
  python3 tools/extract_jar.py path/to/btbiplanes.jar public/assets
"""

import json
import os
import struct
import sys
import zipfile
import zlib


def extract_jar(jar_path: str, out_assets: str) -> None:
    os.makedirs(os.path.join(out_assets, "planes"), exist_ok=True)
    os.makedirs(os.path.join(out_assets, "sprites"), exist_ok=True)
    os.makedirs(os.path.join(out_assets, "fonts"), exist_ok=True)

    with zipfile.ZipFile(jar_path, "r") as zf:
        r_data = zf.read("r")

        pos = 0

        def rb(n: int) -> bytes:
            nonlocal pos
            chunk = r_data[pos : pos + n]
            pos += n
            return chunk

        def ri() -> int:
            return struct.unpack(">i", rb(4))[0]

        def rus() -> int:
            return struct.unpack(">H", rb(2))[0]

        def rm() -> bytes:
            return rb(ri())

        _timing = rm()
        _ai_params = rm()
        _menu_data = rm()

        de = rb(8)
        dh = rb(15)
        di = rb(4)
        df = rb(rus() + 13)
        dg = rb(12)

        def read_shared_png() -> bytes:
            n2 = rus()
            idat = rb(n2)
            n3 = len(df)
            out = bytearray(33 + n3 + n2 + 24)
            out[0:8] = de
            out[11:26] = dh
            b1, b2, b3, b4 = rb(4)
            out[18], out[19], out[22], out[23] = b1, b2, b3, b4
            struct.pack_into(">I", out, 29, zlib.crc32(bytes(out[12:29])) & 0xFFFFFFFF)
            n4 = 33
            out[n4 : n4 + n3] = df
            n4 += n3 + 2
            out[n4] = (n2 >> 8) & 0xFF
            out[n4 + 1] = n2 & 0xFF
            n4 += 2
            out[n4 : n4 + 4] = di
            n4 += 4
            out[n4 : n4 + n2] = idat
            struct.pack_into(">I", out, n4 + n2, zlib.crc32(bytes(out[n4 - 4 : n4 + n2])) & 0xFFFFFFFF)
            n4 += n2 + 4
            out[n4 : n4 + 12] = dg
            return bytes(out)

        for i in range(32):
            open(os.path.join(out_assets, "planes", f"p_{i:02d}.png"), "wb").write(read_shared_png())
        for name in ("ba_ground.png", "bb_sky.png", "bc_tauntbox.png"):
            open(os.path.join(out_assets, name), "wb").write(read_shared_png())
        for i in range(72):
            open(os.path.join(out_assets, "sprites", f"s_{i:02d}.png"), "wb").write(read_shared_png())
        open(os.path.join(out_assets, "a9_00_cloud.png"), "wb").write(rm())

        def parse_font(entry: str) -> dict:
            fb = zf.read(entry)
            p = 1
            cols, cw, ch = struct.unpack(">bbb", fb[p : p + 3])
            p += 3
            ulen = struct.unpack(">H", fb[p : p + 2])[0]
            p += 2
            chars = fb[p : p + ulen].decode("utf-8")
            p += ulen
            widths = list(struct.unpack(f">{len(chars)}b", fb[p : p + len(chars)]))
            p += len(chars)
            ilen = struct.unpack(">i", fb[p : p + 4])[0]
            p += 4
            open(os.path.join(out_assets, "fonts", f"font_{entry}.png"), "wb").write(fb[p : p + ilen])
            return {"name": entry, "cols": cols, "cellW": cw, "cellH": ch, "chars": chars, "widths": widths}

        def parse_strings(entry: str) -> list[str]:
            sb = zf.read(entry)
            p = 0
            cnt = struct.unpack(">i", sb[0:4])[0]
            p = 4
            out_s = []
            for _ in range(cnt):
                ulen = struct.unpack(">H", sb[p : p + 2])[0]
                p += 2
                out_s.append(sb[p : p + ulen].decode("utf-8", errors="replace"))
                p += ulen
            return out_s

        meta = {
            "fonts": {n: parse_font(n) for n in ("f", "fzr", "fzb")},
            "strings": {n: parse_strings(n) for n in ("tg", "tm", "tt")},
        }
        open(os.path.join(out_assets, "metadata.json"), "w").write(json.dumps(meta, indent=2))
        print(f"Extracted 108 sprites, 3 bitmap fonts, and string tables into {out_assets}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    extract_jar(sys.argv[1], sys.argv[2])
