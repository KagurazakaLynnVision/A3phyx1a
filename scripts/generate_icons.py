#!/usr/bin/env python3
"""Generate Apple-style squircle black-and-white Apex-'?' Tauri 2 desktop icons."""

import shutil
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src-tauri" / "icons"
SIZE = 2048  # 2x supersampled master, downscaled to 1024 and smaller


def find_bold_font(px: int) -> ImageFont.FreeTypeFont:
    candidates = [
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        p = Path(path)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), px)
            except Exception:
                continue
    return ImageFont.load_default()


def draw_master_icon() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Apple-style rounded square background
    pad = int(SIZE * 0.04)
    radius = int(SIZE * 0.225)
    draw.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=radius, fill=(11, 11, 13, 255))
    draw.rounded_rectangle(
        [pad + 4, pad + 4, SIZE - pad - 4, SIZE - pad - 4],
        radius=radius - 4,
        outline=(56, 56, 62, 255),
        width=8,
    )

    s = lambda v: v * SIZE / 256.0

    # Iconic Apex Legends A-frame with angled inner foot bevels
    apex_poly = [
        (s(128), s(38)),
        (s(212), s(198)),
        (s(177), s(208)),
        (s(165), s(186)),
        (s(179), s(186)),
        (s(128), s(84)),
        (s(77), s(186)),
        (s(91), s(186)),
        (s(79), s(208)),
        (s(44), s(198)),
    ]
    draw.polygon(apex_poly, fill=(255, 255, 255, 255))

    # Silky-smooth bold white '?' centered cleanly inside the negative space
    font = find_bold_font(int(s(86)))
    bbox = draw.textbbox((0, 0), "?", font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (SIZE - tw) / 2.0 - bbox[0]
    ty = s(156) - th / 2.0 - bbox[1]
    draw.text((tx, ty), "?", font=font, fill=(255, 255, 255, 255))

    return img


def main() -> int:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    master = draw_master_icon()

    master.resize((1024, 1024), Image.LANCZOS).save(ICONS_DIR / "icon.png", format="PNG")
    master.resize((256, 256), Image.LANCZOS).save(ICONS_DIR / "128x128@2x.png", format="PNG")
    master.resize((128, 128), Image.LANCZOS).save(ICONS_DIR / "128x128.png", format="PNG")
    master.resize((32, 32), Image.LANCZOS).save(ICONS_DIR / "32x32.png", format="PNG")

    icon_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    master.resize((256, 256), Image.LANCZOS).save(
        ICONS_DIR / "icon.ico", format="ICO", sizes=icon_sizes
    )

    if shutil.which("iconutil"):
        iconset = ICONS_DIR / "AppIcon.iconset"
        if iconset.exists():
            shutil.rmtree(iconset)
        iconset.mkdir(parents=True)
        specs = [
            ("icon_16x16.png", 16),
            ("icon_16x16@2x.png", 32),
            ("icon_32x32.png", 32),
            ("icon_32x32@2x.png", 64),
            ("icon_128x128.png", 128),
            ("icon_128x128@2x.png", 256),
            ("icon_256x256.png", 256),
            ("icon_256x256@2x.png", 512),
            ("icon_512x512.png", 512),
            ("icon_512x512@2x.png", 1024),
        ]
        for fname, px in specs:
            master.resize((px, px), Image.LANCZOS).save(iconset / fname, format="PNG")
        subprocess.run(
            ["iconutil", "-c", "icns", str(iconset), "-o", str(ICONS_DIR / "icon.icns")],
            check=True,
        )
        shutil.rmtree(iconset)

    print("Regenerated crisp icons in", ICONS_DIR)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
