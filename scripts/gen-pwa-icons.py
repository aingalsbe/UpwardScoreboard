#!/usr/bin/env python3
"""Generate opaque PWA / Apple touch icons for the UpwardScoreboard scorer kiosk."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
BG = (15, 19, 32, 255)
GOLD = (255, 199, 44, 255)
ORANGE = (232, 119, 34, 255)
SEAM = (92, 42, 12, 255)
WHITE = (255, 255, 255, 255)


def write_png(path: Path, w: int, h: int, pixel) -> None:
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for x in range(w):
            raw.extend(pixel(x, y, w, h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


def mix(a, b, t: float):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))


def cover(dist: float, width: float = 1.2) -> float:
    return max(0.0, min(1.0, 0.5 - dist / width))


def icon_pixel(x: int, y: int, w: int, h: int):
    cx, cy = (w - 1) / 2, (h - 1) / 2
    nx = (x - cx) / (w * 0.5)
    ny = (y - cy) / (h * 0.5)
    r = math.hypot(nx, ny)
    color = BG

    ring = abs(r - 0.86)
    color = mix(color, GOLD, cover(ring - 0.035, 0.02))

    ball_r = 0.62
    ball = cover(r - ball_r, 0.025)
    if ball:
        shade = 0.18 * max(0.0, ny + 0.15) + 0.12 * max(0.0, nx)
        base = mix(ORANGE, (196, 86, 18, 255), shade)
        color = mix(color, base, ball)

        # Basketball seams
        seam = 0.0
        seam = max(seam, cover(abs(nx) - 0.018, 0.02) * ball)  # vertical
        seam = max(seam, cover(abs(ny) - 0.018, 0.02) * ball)  # horizontal
        left = math.hypot(nx + 0.62, ny) - 0.78
        right = math.hypot(nx - 0.62, ny) - 0.78
        seam = max(seam, cover(abs(left) - 0.02, 0.02) * ball)
        seam = max(seam, cover(abs(right) - 0.02, 0.02) * ball)
        color = mix(color, SEAM, min(1.0, seam))

        # Small highlight
        hx, hy = nx + 0.22, ny + 0.24
        highlight = cover(math.hypot(hx, hy) - 0.10, 0.04) * ball * 0.35
        color = mix(color, WHITE, highlight)

    return color


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, size in (
        ("apple-touch-icon.png", 180),
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("favicon-32.png", 32),
    ):
        write_png(OUT / name, size, size, icon_pixel)
        print(f"wrote {OUT / name} ({size}x{size})")


if __name__ == "__main__":
    main()
