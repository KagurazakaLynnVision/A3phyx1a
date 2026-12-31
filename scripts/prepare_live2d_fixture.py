#!/usr/bin/env python3
"""Generate deterministic synthetic geometric Live2D intermediate layers offline.

Uses ONLY existing local system Python3 + Pillow + NumPy (zero network, zero installs).
Produces:
  - source/front.png + 15 semantic RGBA layer PNGs + source/parts.json
  - layers/parts/*.png (1px-padded tight crops) + composite.png + overlap.png
  - layers/layout.json (psd2live-layout v1 schema)
  - registration_report.json (verified IoU, RGB MAE, overlap count, SHA-256 digests)

NOTE: This prepares verifiable intermediate layers only. It does NOT generate or fake a .moc3 file.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ID_PATTERN = re.compile(r"^[a-z][a-z0-9_-]*$")


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def generate_geometric_source(source_dir: Path) -> dict:
    """Create a 768x1024 original geometric mascot character split into 15 semantic PNG layers."""
    source_dir.mkdir(parents=True, exist_ok=True)
    canvas_w, canvas_h = 768, 1024
    ref = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    ink = "#20334a"
    layers = []

    def add_shape(
        layer_id: str,
        tags: list[str],
        bounds: tuple[int, int, int, int],
        fill: str,
        *,
        rounded: bool = False,
        outline_width: int = 5,
    ) -> None:
        layer = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(layer)
        if rounded:
            draw.rounded_rectangle(bounds, radius=28, fill=fill, outline=ink, width=outline_width)
        else:
            draw.ellipse(bounds, fill=fill, outline=ink, width=outline_width)
        out_file = f"{layer_id}.png"
        layer.save(source_dir / out_file, format="PNG")
        ref.alpha_composite(layer)
        layers.append({"id": layer_id, "file": out_file, "tags": tags})

    # Painter order: strictly back-to-front (back hair -> neck -> torso -> face -> eyes/brows -> nose -> mouth -> fringe)
    add_shape("back", ["hair", "back"], (140, 92, 628, 720), "#46688a")
    add_shape("neck", ["neck"], (326, 476, 442, 704), "#f4c8b4", rounded=True)
    add_shape("torso", ["top"], (176, 602, 592, 968), "#5bb8c2", rounded=True)
    add_shape("face", ["face"], (164, 120, 604, 566), "#ffe8d6")
    for side, cx in (("right", 288), ("left", 480)):
        add_shape(f"white_{side}", ["eye", "white", side], (cx - 58, 288, cx + 58, 392), "#ffffff")
        add_shape(f"iris_{side}", ["eye", "iris", side], (cx - 36, 294, cx + 36, 386), "#1f7e8a")
        add_shape(f"lash_{side}", ["eye", "lash", side], (cx - 62, 280, cx + 62, 300), ink)
        add_shape(f"brow_{side}", ["brow", side], (cx - 52, 242, cx + 52, 254), ink, outline_width=2)
    add_shape("nose", ["nose"], (378, 410, 390, 420), ink, outline_width=1)
    add_shape("mouth", ["mouth", "open"], (344, 456, 424, 504), "#e97b84")
    add_shape("fringe", ["hair", "front"], (156, 78, 612, 218), "#6890b5")

    ref.save(source_dir / "front.png", format="PNG")
    parts_plan = {
        "name": "apex_geometric_live2d_prep",
        "reference": "front.png",
        "layers": layers,
    }
    (source_dir / "parts.json").write_text(
        json.dumps(parts_plan, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return parts_plan


def _load_safe_png(base: Path, rel: str) -> Image.Image:
    base_resolved = base.resolve()
    target = (base_resolved / rel).resolve()
    try:
        target.relative_to(base_resolved)
    except ValueError as exc:
        raise ValueError(f"Unsafe path outside plan directory: {rel}") from exc
    if target.suffix.lower() != ".png":
        raise ValueError(f"Expected .png file: {rel}")
    with Image.open(target, formats=["PNG"]) as im:
        return im.convert("RGBA")


def register_layers(parts_json: Path, layers_dir: Path) -> dict:
    """Register layered PNGs into a verified psd2live-layout v1 folder with IoU & RGB MAE checks."""
    plan = json.loads(parts_json.read_text(encoding="utf-8"))
    base = parts_json.resolve().parent
    ref = _load_safe_png(base, plan["reference"])
    composite = Image.new("RGBA", ref.size, (0, 0, 0, 0))
    coverage = np.zeros((ref.height, ref.width), dtype=np.uint16)

    layout_layers = []
    cropped_images = {}
    for item in plan["layers"]:
        layer_id = item["id"]
        if not isinstance(layer_id, str) or not ID_PATTERN.fullmatch(layer_id):
            raise ValueError(f"Invalid layer id: {layer_id!r}")
        if len(layer_id.encode("ascii")) > 64:
            raise ValueError(f"Layer id exceeds 64-byte Cubism limit: {layer_id!r}")
        if layer_id in cropped_images:
            raise ValueError(f"Duplicate layer id: {layer_id!r}")
        src = _load_safe_png(base, item["file"])
        if "origin" not in item and src.size != ref.size:
            raise ValueError(f"{layer_id} requires an explicit integer origin when size differs from reference")
        ox, oy = item.get("origin", [0, 0])
        if (
            not isinstance(ox, int)
            or not isinstance(oy, int)
            or ox < 0
            or oy < 0
            or ox > ref.width - src.width
            or oy > ref.height - src.height
        ):
            raise ValueError(f"{layer_id} origin ({ox}, {oy}) out of canvas bounds")
        bbox = src.getbbox()
        if not bbox:
            raise ValueError(f"{layer_id} is completely transparent")
        tags = item.get("tags", ["object"])
        if not isinstance(tags, list) or not all(isinstance(t, str) and t for t in tags):
            raise ValueError(f"{layer_id} tags must be a list of non-empty strings")

        left, top, right, bottom = bbox
        left = max(0, left - 1)
        top = max(0, top - 1)
        right = min(src.width, right + 1)
        bottom = min(src.height, bottom + 1)
        crop = src.crop((left, top, right, bottom))
        cropped_images[layer_id] = crop

        cx, cy = ox + left, oy + top
        alpha = np.asarray(crop.getchannel("A"))
        coverage[cy : cy + crop.height, cx : cx + crop.width] += (alpha >= 128).astype(np.uint16)
        composite.alpha_composite(crop, (cx, cy))
        layout_layers.append(
            {
                "id": layer_id,
                "name": layer_id,
                "tags": tags,
                "visible": True,
                "opacity": 1.0,
                "image": {"path": f"parts/{layer_id}.png", "width": crop.width, "height": crop.height},
                "rect": {"left": cx, "top": cy, "width": crop.width, "height": crop.height},
            }
        )

    ref_arr = np.asarray(ref)
    comp_arr = np.asarray(composite)
    src_mask = ref_arr[:, :, 3] >= 128
    comp_mask = comp_arr[:, :, 3] >= 128
    if not src_mask.any() or not comp_mask.any():
        raise ValueError("Reference or composite has zero opaque pixels (alpha >= 128)")
    union = src_mask | comp_mask

    def premul_rgb(arr: np.ndarray) -> np.ndarray:
        sel = arr[union].astype(np.float32)
        return sel[:, :3] * (sel[:, 3:] / 255.0)

    iou = float((src_mask & comp_mask).sum() / union.sum())
    rgb_mae = float(np.abs(premul_rgb(ref_arr) - premul_rgb(comp_arr)).mean())
    covered_pixels = int((coverage > 1).sum())

    parts_out = layers_dir / "parts"
    parts_out.mkdir(parents=True, exist_ok=True)
    file_hashes = {}
    for layer_id, crop in cropped_images.items():
        p = parts_out / f"{layer_id}.png"
        crop.save(p, format="PNG")
        file_hashes[f"parts/{layer_id}.png"] = {"bytes": p.stat().st_size, "sha256": sha256_file(p)}

    comp_path = layers_dir / "composite.png"
    overlap_path = layers_dir / "overlap.png"
    layout_path = layers_dir / "layout.json"
    composite.save(comp_path, format="PNG")
    Image.fromarray((coverage > 1).astype(np.uint8) * 255).save(overlap_path, format="PNG")

    layout = {
        "format": "psd2live-layout",
        "version": 1,
        "name": plan.get("name", "avatar"),
        "canvas": {"width": ref.width, "height": ref.height},
        "layers": layout_layers,
    }
    layout_path.write_text(json.dumps(layout, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    file_hashes["composite.png"] = {"bytes": comp_path.stat().st_size, "sha256": sha256_file(comp_path)}
    file_hashes["overlap.png"] = {"bytes": overlap_path.stat().st_size, "sha256": sha256_file(overlap_path)}
    file_hashes["layout.json"] = {"bytes": layout_path.stat().st_size, "sha256": sha256_file(layout_path)}

    return {
        "schema": "apex-live2d-intermediate-report",
        "version": 1,
        "python": sys.version.split()[0],
        "pillow": getattr(Image, "__version__", "unknown"),
        "numpy": np.__version__,
        "name": layout["name"],
        "canvas": layout["canvas"],
        "layer_count": len(layout_layers),
        "metrics": {
            "iou": iou,
            "rgb_mae": rgb_mae,
            "covered_pixels": covered_pixels,
        },
        "moc3_generated": False,
        "moc3_status": "blocked_missing_psd2live_and_cubism",
        "files": file_hashes,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_dir", type=Path, help="Output directory for source/ and layers/")
    args = parser.parse_args(argv)
    out = args.output_dir.resolve()
    source_dir = out / "source"
    layers_dir = out / "layers"
    generate_geometric_source(source_dir)
    report = register_layers(source_dir / "parts.json", layers_dir)
    report_path = out / "registration_report.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["metrics"]["iou"] == 1.0 and report["metrics"]["rgb_mae"] == 0.0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
