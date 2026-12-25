#!/usr/bin/env python3
"""Fetch current Apex Legends Level 2 / Level 3 perk choices & community pick % for all 28 legends.

Source: https://apexperks.com/en (public HTML, polite delay, attribution preserved).
Translates new/changed perk names & descriptions EN->ZH via free MyMemory API (cached across runs).
"""

from __future__ import annotations

import argparse
import datetime
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE_URL = "https://apexperks.com"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "presets" / "legend_perks.json"
UA = (
    "Mozilla/5.0 (compatible; XiaoShuiGuaiLab/0.1; "
    "+https://github.com/KagurazakaLynnVision/A3phyx1a)"
)

CLASS_TO_ZH = {
    "assaults": "突击",
    "skirmishers": "游击",
    "recons": "侦察",
    "supports": "支援",
    "controllers": "控制",
}

PERK_GLOSSARY = [
    ("突袭兵", "突击"),
    ("游击兵", "游击"),
    ("偵察", "侦察"),
    ("支援类", "支援型"),
    ("控制类", "控制型"),
    ("滑索枪", "滑索枪"),
    ("黑色市场", "黑市"),
    ("重击", "击倒"),
    ("冷却时间", "CD"),
    ("保护盾", "护盾"),
    ("希尔被动", "希尔被动"),
    ("技能", "技能"),
]


def fetch_html(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def html_to_lines(raw_html: str) -> list[str]:
    txt = re.sub(r"<script[^>]*>.*?</script>", " ", raw_html, flags=re.S | re.I)
    txt = re.sub(r"<style[^>]*>.*?</style>", " ", txt, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", "\n", txt)
    txt = html.unescape(txt)
    return [re.sub(r"\s+", " ", line).strip() for line in txt.splitlines() if line.strip()]


def parse_tier(lines: list[str], heading: str, stop_headings: tuple[str, ...]) -> list[dict]:
    start = -1
    for i, line in enumerate(lines):
        if line.lower() == heading.lower():
            start = i + 1
            break
    if start < 0:
        return []

    block: list[str] = []
    for line in lines[start:]:
        low = line.lower()
        if any(low.startswith(s.lower()) for s in stop_headings):
            break
        if line in ("◆", "Community Choice", "VOTE"):
            continue
        block.append(line)

    perks: list[dict] = []
    i = 0
    while i < len(block):
        if i + 1 < len(block) and re.fullmatch(r"\d{1,3}%", block[i + 1]):
            name = block[i]
            pct = int(block[i + 1].rstrip("%"))
            desc_parts: list[str] = []
            j = i + 2
            while j < len(block):
                if j + 1 < len(block) and re.fullmatch(r"\d{1,3}%", block[j + 1]):
                    break
                desc_parts.append(block[j])
                j += 1
            perks.append(
                {
                    "name": name,
                    "pct": pct,
                    "desc": " ".join(desc_parts).strip(),
                }
            )
            i = j
        else:
            i += 1

    if perks:
        top_pct = max(p["pct"] for p in perks)
        for p in perks:
            p["recommended"] = p["pct"] == top_pct and top_pct > 0
    return perks


def parse_legend_page(page_html: str) -> dict:
    lines = html_to_lines(page_html)
    stats_since = ""
    for line in lines:
        m = re.search(r"Statistics calculated from\s+(.+)", line, re.I)
        if m:
            stats_since = m.group(1).strip()
            break

    level2 = parse_tier(lines, "Level 2 Upgrades", ("Level 3 Upgrades", "Discover other"))
    level3 = parse_tier(lines, "Level 3 Upgrades", ("Discover other", "APEX PERKS"))
    return {
        "statsSince": stats_since,
        "level2": level2,
        "level3": level3,
    }


def translate_en_to_zh(text: str, cache: dict[str, str]) -> str:
    clean = text.strip()
    if not clean:
        return ""
    if clean in cache:
        return cache[clean]
    if not re.search(r"[A-Za-z]", clean):
        return clean
    url = (
        "https://api.mymemory.translated.net/get?q="
        + urllib.parse.quote(clean[:450])
        + "&langpair=en|zh-CN"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        out = str((data.get("responseData") or {}).get("translatedText") or "").strip()
        if out and "MYMEMORY WARNING" not in out.upper() and data.get("responseStatus") == 200:
            for src, dst in PERK_GLOSSARY:
                out = out.replace(src, dst)
            cache[clean] = out
            return out
    except Exception:
        pass
    return ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-translate", action="store_true", help="Skip MyMemory EN->ZH translation")
    args = ap.parse_args()

    existing_cache: dict[str, str] = {}
    if OUTPUT_PATH.exists():
        try:
            old = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
            for lg in (old.get("legends") or {}).values():
                for tier_key in ("level2", "level3"):
                    for p in lg.get(tier_key) or []:
                        if p.get("desc") and p.get("descZh"):
                            existing_cache[p["desc"]] = p["descZh"]
                        if p.get("name") and p.get("nameZh"):
                            existing_cache[p["name"]] = p["nameZh"]
        except Exception:
            pass

    print("Fetching legend index from apexperks.com/en ...")
    idx_html = fetch_html(f"{BASE_URL}/en")
    links = sorted(
        set(
            re.findall(
                r'href="(/en/(assaults|skirmishers|recons|supports|controllers)/([a-z0-9-]+))"',
                idx_html,
            )
        )
    )
    print(f"Found {len(links)} legend pages.")
    if not links:
        print("Error: no legend links found.", file=sys.stderr)
        return 1

    legends_out: dict[str, dict] = {}
    for i, (path, cls_en, slug) in enumerate(links):
        if i > 0:
            time.sleep(0.45)
        url = f"{BASE_URL}{path}"
        try:
            page_html = fetch_html(url)
            parsed = parse_legend_page(page_html)
        except (urllib.error.URLError, TimeoutError) as exc:
            print(f"[WARN] Failed {slug}: {exc}", file=sys.stderr)
            continue

        if not args.no_translate:
            for tier_key in ("level2", "level3"):
                for p in parsed[tier_key]:
                    desc_zh = translate_en_to_zh(p["desc"], existing_cache)
                    if desc_zh:
                        p["descZh"] = desc_zh
                    name_zh = translate_en_to_zh(p["name"], existing_cache)
                    if name_zh:
                        p["nameZh"] = name_zh
                    time.sleep(0.08)

        legends_out[slug] = {
            "id": slug,
            "classEn": cls_en.capitalize(),
            "classZh": CLASS_TO_ZH.get(cls_en, cls_en),
            "statsSince": parsed["statsSince"],
            "sourceUrl": url,
            "level2": parsed["level2"],
            "level3": parsed["level3"],
        }
        l2_top = next((p["name"] for p in parsed["level2"] if p.get("recommended")), "-")
        l3_top = next((p["name"] for p in parsed["level3"] if p.get("recommended")), "-")
        print(f"  [{i+1:02d}/{len(links)}] {slug:12s} | L2: {l2_top} | L3: {l3_top}")

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "sourceName": "Apex Perks",
        "sourceUrl": f"{BASE_URL}/en",
        "updatedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "total": len(legends_out),
        "legends": legends_out,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH} ({len(legends_out)} legends).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
