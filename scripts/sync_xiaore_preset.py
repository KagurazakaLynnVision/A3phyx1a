#!/usr/bin/env python3
"""Fetch Xiaore's pinned Bilibili dynamic and sync presets/xiaore.json + presets/players.json."""

from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BILIBILI_UID = "339113283"
DEFAULT_OPUS_ID = "1184470423158390803"
XIAORE_PRESET_PATH = ROOT / "presets" / "xiaore.json"
PLAYERS_PATH = ROOT / "presets" / "players.json"
CST = datetime.timezone(datetime.timedelta(hours=8))

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": "https://www.bilibili.com/",
}


def fetch_json(url: str, referer: str = "https://www.bilibili.com/") -> dict:
    headers = dict(HEADERS, Referer=referer)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def find_pinned_opus_id(uid: str) -> str:
    """Discover the currently pinned dynamic id; fall back to DEFAULT_OPUS_ID if API blocks."""
    url = f"https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid={uid}"
    try:
        data = fetch_json(url, referer=f"https://space.bilibili.com/{uid}/dynamic")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] space feed unavailable, using default {DEFAULT_OPUS_ID}: {exc}", file=sys.stderr)
        return DEFAULT_OPUS_ID
    if data.get("code") != 0:
        print(
            f"[WARN] space feed code={data.get('code')}, using default {DEFAULT_OPUS_ID}",
            file=sys.stderr,
        )
        return DEFAULT_OPUS_ID
    for item in (data.get("data") or {}).get("items") or []:
        tag = (((item.get("modules") or {}).get("module_tag")) or {}).get("text") or ""
        if "置顶" in tag and item.get("id_str"):
            return str(item["id_str"])
    return DEFAULT_OPUS_ID


def fetch_dynamic(opus_id: str) -> tuple[str, str]:
    """Return (text, published_date_cst) for a Bilibili opus/dynamic."""
    url = f"https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id={opus_id}&features=itemOpusStyle"
    data = fetch_json(url, referer=f"https://www.bilibili.com/opus/{opus_id}")
    if data.get("code") != 0:
        raise RuntimeError(f"Bilibili API error: code={data.get('code')} msg={data.get('message')}")
    item = (data.get("data") or {}).get("item") or {}
    author = (item.get("modules") or {}).get("module_author") or {}
    pub_ts = author.get("pub_ts")
    if pub_ts:
        pub_date = datetime.datetime.fromtimestamp(int(pub_ts), tz=CST).strftime("%Y-%m-%d")
    else:
        pub_date = datetime.datetime.now(tz=CST).strftime("%Y-%m-%d")
    mod = (item.get("modules") or {}).get("module_dynamic") or {}
    desc = ((mod.get("desc") or {}).get("text") or "").strip()
    opus = (((mod.get("major") or {}).get("opus") or {}).get("summary") or {}).get("text") or ""
    return (desc or opus).strip(), pub_date


def format_ads(raw: str) -> str:
    """Normalize '1.0 2x1.2 1.2 1.3 1.3 1.4 1.4' into readable per-optic string."""
    tokens = [t.strip() for t in re.split(r"[\s/]+", raw.strip()) if t.strip()]
    vals: list[str] = []
    for t in tokens:
        m = re.match(r"^(?:\d+x)?([0-9]+(?:\.[0-9]+)?)$", t, re.I)
        if m:
            vals.append(m.group(1))
    scopes = ["1x", "2x", "3x", "4x", "6x", "8x", "10x"]
    if len(vals) == 7:
        return " / ".join(f"{s} {v}" for s, v in zip(scopes, vals))
    return raw.strip()


def parse_xiaore_dynamic(text: str) -> dict:
    parsed: dict = {}

    def grab(pattern: str) -> str | None:
        m = re.search(pattern, text, re.I)
        return m.group(1).strip() if m else None

    for key, label in (
        ("mouse", "鼠标"),
        ("keyboard", "键盘"),
        ("headset", "耳机"),
        ("monitor", "显示器"),
        ("mousepad", "鼠标垫"),
        ("sleeve", "冰袖"),
        ("skates", "脚贴"),
    ):
        val = grab(rf"(?:^|\n)\s*{label}\s*[：:]\s*([^\n]+)")
        if val:
            parsed[key] = val

    dpi = grab(r"DPI\s*[：:]\s*(\d{2,5})")
    sens = grab(r"灵敏度\s*[：:]\s*([0-9]+(?:\.[0-9]+)?)")
    if dpi and sens:
        dpi_i = int(dpi)
        sens_f = float(sens)
        parsed["sensitivity"] = {
            "dpi": dpi_i,
            "ingame": sens_f,
            "edpi": round(dpi_i * sens_f),
        }

    ads_raw = grab(r"ADS\s*[：:]\s*([^\n]+)")
    if ads_raw:
        parsed["adsRaw"] = ads_raw
        parsed["ads"] = format_ads(ads_raw)

    m_res = re.search(r"分辨率\s*(\d{3,4})\s*[xX×]\s*(\d{3,4})(?:\s*([0-9]+:[0-9]+))?", text)
    if m_res:
        w, h = int(m_res.group(1)), int(m_res.group(2))
        aspect = m_res.group(3) or ("4:3" if w * 3 == h * 4 else "16:9")
        parsed["resolution"] = {
            "width": w,
            "height": h,
            "aspect": aspect,
            "label": f"{w}×{h} ({aspect})",
        }

    fov = grab(r"FOV\s*[：:]?\s*(\d{2,3})")
    if fov:
        parsed["fov"] = int(fov)

    brightness = grab(r"游戏内亮度\s*[：:]?\s*(\d{1,3})")
    if brightness:
        parsed["brightness"] = int(brightness)

    playlist = grab(r"网易云歌单\s*[：:]?\s*([^\n]+)")
    if playlist:
        parsed["playlist"] = playlist

    return parsed


def build_snapshot(opus_id: str, pub_date: str, parsed: dict) -> dict:
    now = datetime.datetime.now(tz=CST)
    return {
        "version": pub_date,
        "source": {
            "author": "小惹 · Return",
            "uid": BILIBILI_UID,
            "opusId": opus_id,
            "url": f"https://www.bilibili.com/opus/{opus_id}",
            "publishedDate": pub_date,
            "checkedAt": now.isoformat(timespec="seconds"),
        },
        **parsed,
    }


def comparable(data: dict) -> dict:
    """Exclude checkedAt so git stays clean when nothing changed."""
    out = dict(data)
    if isinstance(out.get("source"), dict):
        src = dict(out["source"])
        src.pop("checkedAt", None)
        out["source"] = src
    return out


def sync_players_json(opus_id: str, pub_date: str, parsed: dict, dry_run: bool) -> bool:
    players = json.loads(PLAYERS_PATH.read_text(encoding="utf-8"))
    target = next((p for p in players if p.get("id") == "xiaore"), None)
    if target is None:
        print("[WARN] xiaore entry not found in presets/players.json", file=sys.stderr)
        return False

    before = json.dumps(target, ensure_ascii=False, sort_keys=True)
    opus_url = f"https://www.bilibili.com/opus/{opus_id}"
    target["sourceLabel"] = f"置顶动态 {opus_id}"
    target["sourceUrl"] = opus_url

    sens_meta = target.setdefault("sensitivityMeta", {})
    if "sensitivity" in parsed:
        sens_meta["dpi"] = parsed["sensitivity"]["dpi"]
        sens_meta["sens"] = parsed["sensitivity"]["ingame"]
        sens_meta["edpi"] = parsed["sensitivity"]["edpi"]
    if "ads" in parsed:
        sens_meta["ads"] = parsed["ads"]

    periph = target.setdefault("peripherals", {})
    for field in ("mouse", "keyboard", "headset", "monitor", "mousepad", "skates"):
        if field in parsed:
            periph[field] = parsed[field]
    if "resolution" in parsed:
        periph["resolution"] = parsed["resolution"]["label"]

    auto = target.setdefault("autoApply", {})
    if "resolution" in parsed:
        res = parsed["resolution"]
        stretch = " 拉伸" if res["aspect"] == "4:3" else ""
        auto["resolutionLabel"] = f"{res['width']}×{res['height']} ({res['aspect']}{stretch})"
    if "fov" in parsed:
        auto["fov"] = parsed["fov"]

    # Update matching manualInGame rows cleanly without wiping custom hints.
    manual = target.setdefault("manualInGame", [])
    def upsert_manual(label: str, category: str, value: str, path_hint: str) -> None:
        for row in manual:
            if row.get("label") == label:
                row["value"] = value
                return
        manual.append({"category": category, "label": label, "value": value, "pathHint": path_hint})

    if "sensitivity" in parsed and "ads" in parsed:
        s = parsed["sensitivity"]
        upsert_manual(
            "灵敏度 / 分倍镜 ADS",
            "游戏内设置",
            f"DPI {s['dpi']} × {s['ingame']}（eDPI {s['edpi']}）｜{parsed['ads']}",
            "设置 → 鼠标/键盘",
        )
    if "resolution" in parsed and "fov" in parsed:
        br = f" · 亮度 {parsed['brightness']}" if "brightness" in parsed else ""
        upsert_manual(
            "画面 / FOV",
            "游戏内设置",
            f"{parsed['resolution']['label']} 全屏 · FOV {parsed['fov']}{br}",
            "设置 → 视频",
        )
    if "sleeve" in parsed or "skates" in parsed:
        parts = []
        if "sleeve" in parsed:
            parts.append(f"冰袖：{parsed['sleeve']}")
        if "skates" in parsed:
            parts.append(f"脚贴：{parsed['skates']}")
        upsert_manual("冰袖 / 脚贴", "外设参考", " · ".join(parts), "B站置顶动态")
    if "playlist" in parsed:
        upsert_manual("网易云歌单", "外设参考", parsed["playlist"], "B站置顶动态")

    after = json.dumps(target, ensure_ascii=False, sort_keys=True)
    if before == after:
        return False

    # Only bump verifiedDate/updatedAt & append history when actual fields changed.
    now_date = datetime.datetime.now(tz=CST).strftime("%Y-%m-%d")
    target["verifiedDate"] = max(pub_date, now_date)
    periph["updatedAt"] = target["verifiedDate"]

    summary_parts = []
    if "sensitivity" in parsed:
        s = parsed["sensitivity"]
        summary_parts.append(f"DPI {s['dpi']} × {s['ingame']} (eDPI {s['edpi']})")
    if "ads" in parsed:
        summary_parts.append(f"ADS {parsed['ads']}")
    if "resolution" in parsed:
        summary_parts.append(parsed["resolution"]["label"])
    if "fov" in parsed:
        summary_parts.append(f"FOV {parsed['fov']}")
    for k, lbl in (("mouse", "鼠"), ("keyboard", "键"), ("monitor", "屏"), ("mousepad", "垫"), ("headset", "耳")):
        if k in parsed:
            summary_parts.append(f"{lbl}：{parsed[k]}")

    history = target.setdefault("history", [])
    if not history or history[0].get("sourceUrl") != opus_url or history[0].get("date") != target["verifiedDate"]:
        history.insert(
            0,
            {
                "date": target["verifiedDate"],
                "source": f"B站置顶动态 {opus_id}",
                "sourceUrl": opus_url,
                "summary": " / ".join(summary_parts),
                "note": "自动同步脚本检测到置顶动态变更",
            },
        )
        del history[12:]

    if not dry_run:
        PLAYERS_PATH.write_text(json.dumps(players, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return True


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="Print parsed diff without writing files")
    args = ap.parse_args()

    opus_id = find_pinned_opus_id(BILIBILI_UID)
    text, pub_date = fetch_dynamic(opus_id)
    parsed = parse_xiaore_dynamic(text)
    if not parsed:
        print("Warning: no valid fields parsed from Xiaore pinned dynamic.", file=sys.stderr)
        return 1

    next_snap = build_snapshot(opus_id, pub_date, parsed)
    prev_snap = json.loads(XIAORE_PRESET_PATH.read_text(encoding="utf-8")) if XIAORE_PRESET_PATH.exists() else None
    snap_changed = prev_snap is None or comparable(prev_snap) != comparable(next_snap)
    players_changed = sync_players_json(opus_id, pub_date, parsed, args.dry_run)

    if not snap_changed and not players_changed:
        print(f"[OK] No changes detected from Xiaore pinned dynamic ({opus_id}).")
        print(json.dumps(parsed, ensure_ascii=False, indent=2))
        return 0

    if args.dry_run:
        print(f"[DRY-RUN] opus={opus_id} snap_changed={snap_changed} players_changed={players_changed}")
        print(json.dumps(next_snap, ensure_ascii=False, indent=2))
        return 0

    if snap_changed:
        XIAORE_PRESET_PATH.write_text(json.dumps(next_snap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[UPDATED] {XIAORE_PRESET_PATH}")
    if players_changed:
        print(f"[UPDATED] {PLAYERS_PATH} (xiaore)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
