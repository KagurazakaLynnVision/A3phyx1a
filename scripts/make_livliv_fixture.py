"""Build the original geometric test character with Python's standard library."""
import json
import struct
import zipfile
import zlib
from pathlib import Path

output = Path(__file__).resolve().parents[1] / "src/lib/avatar/livliv/drop.livliv"
model = {
    "format": "livliv-model", "version": 4, "name": "小水滴 · 手制测试皮套",
    "meta": {"generator": {"name": "Apex Studio geometry fixture"}},
    "canvas": [256, 256], "profile": {"id": "mascot", "facing": "front", "eyelids": "open_shut"},
    "anchors": {
        "head": {"cx": 128, "cy": 132, "rx": 96, "ry": 96},
        "face": [32, 36, 224, 228], "neck_y": 216, "top_y": 12,
        "bottom_y": 227, "hair_root_y": 36,
        "eyes": [[66, 100, 112, 144], [144, 100, 190, 144]],
    },
    "expressions": [{"id": "smile", "label": {"zh": "笑"}}],
    "layers": [],
}
textures = {}
ink = "17324a"


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def paint(name, box, *ellipses):
    x, y, w, h = box
    pixels = bytearray()
    for row in range(h):
        pixels.append(0)
        for col in range(w):
            rgb = [0, 0, 0]
            hits = 0
            for dx in (.25, .75):
                for dy in (.25, .75):
                    for cx, cy, rx, ry, color in reversed(ellipses):
                        if ((x + col + dx - cx) / rx)**2 + ((y + row + dy - cy) / ry)**2 <= 1:
                            hits += 1
                            for i, value in enumerate(bytes.fromhex(color)):
                                rgb[i] += value
                            break
            pixels.extend([v // max(1, hits) for v in rgb] + [round(255 * hits / 4)])
    path = "textures/" + name + ".png"
    textures[path] = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                      + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))
    return path


def layer(name, box, *shapes, **settings):
    x, y, w, h = box
    model["layers"].append(dict(id=name, texture=paint(name, box, *shapes),
                                x=x, y=y, w=w, h=h, group="head", **settings))


layer("face", (28, 8, 200, 224),
      (128, 47, 23, 35, ink), (128, 47, 18, 30, "48d5d5"),
      (128, 132, 96, 96, ink), (128, 132, 90, 90, "48d5d5"),
      (128, 125, 84, 83, "85f1e5"), (92, 72, 25, 10, "d1fff6"))
for side, cx in [("L", 89), ("R", 167)]:
    box = (cx - 23, 100, 46, 44)
    pivot = [cx, 122]
    layer("lid_" + side, box, (cx, 122, 19, 4, ink), role="lid_" + side)
    layer("eye_" + side, box, (cx, 122, 22, 21, ink), (cx, 122, 19, 18, "ffffff"),
          role="eye_" + side, pivot=pivot, mask=paint("mask_" + side, box, (cx, 122, 19, 18, "ffffff")))
    layer("iris_" + side, box, (cx, 122, 11, 12, ink), (cx - 4, 117, 3, 3, "ffffff"),
          role="iris_" + side, pivot=pivot, clip="eye_" + side, range=[7, 5])
mouth = (100, 148, 56, 44)
closed = (128, 165, 18, 3, ink)
layer("mouth", mouth, closed, role="mouth", pivot=[128, 165], visemes=["closed", "half", "open"],
      frames=["textures/mouth.png", paint("half", mouth, (128, 165, 18, 8, ink)),
              paint("open", mouth, (128, 165, 19, 16, ink), (128, 174, 11, 5, "ff7a92"))])
layer("x_cheeks", (52, 146, 152, 22), (68, 157, 14, 8, "ff92a7"), (188, 157, 14, 8, "ff92a7"),
      role="blush", blush={"smile": 1})

with zipfile.ZipFile(output, "w") as archive:
    archive.writestr(zipfile.ZipInfo("model.json"), json.dumps(model, ensure_ascii=False).encode())
    for path, data in textures.items():
        archive.writestr(zipfile.ZipInfo(path), data)
