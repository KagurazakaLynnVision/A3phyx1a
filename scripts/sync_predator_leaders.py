#!/usr/bin/env python3
"""Fetch live Apex Legends PC Predator Top 10 from apexranked.com.

Preserves verified historical #1 Predator records and automatically archives
the previous season's #1 snapshot when the season rolls over.
"""

from __future__ import annotations

import datetime
import html
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

SOURCE_URL = "https://apexranked.com/?platform=PC"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "presets" / "predator_leaders.json"
UA = (
    "Mozilla/5.0 (compatible; XiaoShuiGuaiLab/0.1; "
    "+https://github.com/KagurazakaLynnVision/A3phyx1a)"
)

KNOWN_LEGENDS = (
    "Alter", "Ash", "Ballistic", "Bangalore", "Bloodhound", "Catalyst", "Caustic",
    "Conduit", "Crypto", "Fuse", "Gibraltar", "Horizon", "Lifeline", "Loba",
    "Mad Maggie", "Mirage", "Newcastle", "Octane", "Pathfinder", "Rampart",
    "Revenant", "Seer", "Sparrow", "Valkyrie", "Vantage", "Wattson", "Wraith",
)
LEGEND_RE = re.compile(r"Apex Predator\s+(" + "|".join(re.escape(l) for l in KNOWN_LEGENDS) + r")\b", re.I)


def fetch_html() -> str:
    req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def parse_live_top(page_html: str, limit: int = 10) -> tuple[str, str, list[dict]]:
    m_season = re.search(r"Season\s*(\d+)", page_html, re.I)
    season = f"S{m_season.group(1)}" if m_season else ""
    m_split = re.search(r"\bSplit\s*([12])\b", page_html, re.I)
    split = f"Split {m_split.group(1)}" if m_split else ""

    rows: list[dict] = []
    seen_ranks: set[int] = set()
    for m in re.finditer(r'<a[^>]*href="([^"]*)"[^>]*class="ar2-r[^"]*"[^>]*>(.*?)</a>|<a[^>]*class="ar2-r[^"]*"[^>]*href="([^"]*)"[^>]*>(.*?)</a>', page_html, re.S):
        href = m.group(1) or m.group(3) or ""
        inner = m.group(2) if m.group(1) is not None else (m.group(4) or "")
        txt = html.unescape(re.sub(r"<[^>]+>", " ", inner))
        txt = re.sub(r"\s+", " ", txt).strip()
        if not txt or "Apex Predator" not in txt:
            continue

        m_rank = re.match(r"^(\d{1,3})\s+(?:[A-Z]\s+)?(.+?)\s+Apex Predator", txt)
        if not m_rank:
            continue
        rank = int(m_rank.group(1))
        name = m_rank.group(2).strip()
        if rank < 1 or rank > limit or rank in seen_ranks:
            continue

        m_rp = re.search(r"(\d{1,3}(?:,\d{3})+)\s+[+-]", txt)
        rp = int(m_rp.group(1).replace(",", "")) if m_rp else 0
        m_leg = LEGEND_RE.search(txt)
        legend = m_leg.group(1) if m_leg else ""
        url = (
            f"https://apexranked.com{href}"
            if href.startswith("/")
            else (href if href.startswith("http") else SOURCE_URL)
        )

        seen_ranks.add(rank)
        rows.append(
            {
                "rank": rank,
                "name": name,
                "rp": rp,
                "legend": legend,
                "platform": "PC",
                "url": url,
            }
        )
        if len(rows) >= limit:
            break

    rows.sort(key=lambda r: r["rank"])
    return season, split, rows


def main() -> int:
    existing: dict = {}
    if OUTPUT_PATH.exists():
        try:
            existing = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}

    try:
        page_html = fetch_html()
    except (urllib.error.URLError, TimeoutError) as exc:
        print(f"[WARN] Failed to fetch {SOURCE_URL}: {exc}", file=sys.stderr)
        return 0

    season, split, live_top = parse_live_top(page_html)
    if not live_top:
        print("[WARN] No Predator rows parsed; keeping previous file.", file=sys.stderr)
        return 0

    historical: list[dict] = list(existing.get("historical") or [])
    prev_season = str(existing.get("currentSeason") or "")
    prev_split = str(existing.get("currentSplit") or "")
    prev_top = existing.get("liveTop") or []

    # Automatically archive the previous split/season #1 snapshot on rollover.
    # Apex seasons have Split 1 (上半) and Split 2 (下半), so key by (season, split, platform).
    rolled_over = (prev_season and season and prev_season != season) or (
        prev_season and season and prev_season == season and prev_split and split and prev_split != split
    )
    if rolled_over and prev_top:
        last_one = next((r for r in prev_top if r.get("rank") == 1), None)
        period_label = f"{prev_season} {prev_split}".strip()
        if last_one and not any(
            h.get("season") == prev_season
            and (h.get("split") or "") == prev_split
            and h.get("platform") == "PC"
            for h in historical
        ):
            historical.insert(
                0,
                {
                    "season": prev_season,
                    "split": prev_split,
                    "player": last_one["name"],
                    "aliases": [last_one["name"].lower()],
                    "platform": "PC",
                    "rp": last_one.get("rp") or 0,
                    "sourceUrl": last_one.get("url") or SOURCE_URL,
                    "note": f"自动归档：{period_label} 换段/换季前最后抓取 PC #1",
                },
            )

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "source": "ApexRanked (实时) + 已核验公开记录 (历史)",
        "sourceUrl": SOURCE_URL,
        "updatedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "currentSeason": season or prev_season,
        "currentSplit": split or prev_split,
        "liveTop": live_top,
        "historical": historical,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH}: {payload['currentSeason']} {payload['currentSplit']} liveTop={len(live_top)} historical={len(historical)}")
    for r in live_top[:5]:
        print(f"  #{r['rank']} {r['name']} ({r['rp']} RP · {r['legend']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
