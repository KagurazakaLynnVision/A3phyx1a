#!/usr/bin/env python3
"""Fetch iHateTheWorld's pinned Bilibili dynamic and update presets/noname.json."""

import argparse
import datetime
import json
import re
import sys
import urllib.request
from pathlib import Path

OPUS_ID = "1048231075476668425"
API_URL = f"https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id={OPUS_ID}&features=itemOpusStyle"
PRESET_PATH = Path(__file__).resolve().parent.parent / "presets" / "noname.json"


def fetch_dynamic_text() -> str:
    req = urllib.request.Request(
        API_URL,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Referer": "https://www.bilibili.com/",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if data.get("code") != 0:
        raise RuntimeError(f"Bilibili API error: code={data.get('code')} msg={data.get('message')}")
    mod = data.get("data", {}).get("item", {}).get("modules", {}).get("module_dynamic", {})
    desc = (mod.get("desc") or {}).get("text", "")
    opus = ((mod.get("major") or {}).get("opus") or {}).get("summary", {}).get("text", "")
    return desc or opus


def parse_dynamic(text: str) -> dict:
    parsed: dict = {}

    m_res = re.search(r"分辨率\s*(\d{3,4})\s*[xX×]\s*(\d{3,4})\s*([0-9]+:[0-9]+)?", text)
    if m_res:
        w, h = int(m_res.group(1)), int(m_res.group(2))
        aspect = m_res.group(3) or ("4:3" if w * 3 == h * 4 else "16:9")
        parsed["resolution"] = {"width": w, "height": h, "aspect": aspect, "label": f"{w}x{h} ({aspect})"}

    m_fov = re.search(r"(?i)Fov\s*(\d{2,3})", text)
    if m_fov:
        fov = int(m_fov.group(1))
        parsed["fov"] = fov
        if 110 <= fov <= 120:
            parsed["fovScale"] = f"{1.55 + (fov - 110) * 0.01375:.6f}"

    m_ch = re.search(r"准心颜色\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})", text)
    if m_ch:
        parsed["crosshair"] = {"r": int(m_ch.group(1)), "g": int(m_ch.group(2)), "b": int(m_ch.group(3))}

    m_launch = re.search(r"启动项\s*([^\n]+)", text)
    if m_launch:
        opts = m_launch.group(1).strip()
        if "-novid" in opts or "+fps_max" in opts or "+cl_" in opts:
            parsed["launchOptions"] = opts

    m_sens = re.search(r"灵敏度\s*(\d+)\s+([0-9.]+)", text)
    if m_sens:
        parsed["sensitivity"] = {"dpi": int(m_sens.group(1)), "ingame": float(m_sens.group(2)), "ads": 1.0}

    return parsed


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="Print parsed diff without writing file")
    args = ap.parse_args()

    text = fetch_dynamic_text()
    parsed = parse_dynamic(text)
    if not parsed:
        print("Warning: no valid fields parsed; keeping existing preset untouched.", file=sys.stderr)
        return 1

    current = json.loads(PRESET_PATH.read_text(encoding="utf-8"))
    changed = False
    for key in ("resolution", "fov", "fovScale", "crosshair", "launchOptions", "sensitivity"):
        if key in parsed and current.get(key) != parsed[key]:
            print(f"[CHANGE] {key}: {current.get(key)} -> {parsed[key]}")
            current[key] = parsed[key]
            changed = True

    if not changed:
        print("[OK] No changes detected from iHateTheWorld pinned dynamic.")
        print(json.dumps(parsed, ensure_ascii=False, indent=2))
        return 0

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    current["version"] = now.strftime("%Y-%m-%d")
    current.setdefault("source", {})["updatedAt"] = now.isoformat(timespec="seconds")

    if args.dry_run:
        print("[DRY-RUN] Would update presets/noname.json:")
        print(json.dumps(parsed, ensure_ascii=False, indent=2))
        return 0

    PRESET_PATH.write_text(json.dumps(current, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[UPDATED] {PRESET_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
