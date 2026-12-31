#!/usr/bin/env python3
"""Fetch live Apex Legends PC Predator Top 10 + per-game RP tapes from apexranked.com.

Preserves verified historical #1 Predator records, split cutoff snapshots, and
automatically archives the previous split's #1 snapshot when the split rolls over.
"""

from __future__ import annotations

import datetime
import html
import json
import re
import socket
import sys
import time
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
LEGEND_RE = re.compile(
    r"Apex Predator\s+(" + "|".join(re.escape(l) for l in KNOWN_LEGENDS) + r")\b",
    re.I,
)
TWITCH_NAME_RE = re.compile(r"(?:twitch\.tv/|twitch\s+)([a-zA-Z0-9_]{3,32})", re.I)


def fetch_html(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=12) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def extract_twitch_url(name: str) -> str | None:
    m = TWITCH_NAME_RE.search(name)
    if not m:
        return None
    handle = m.group(1).strip()
    if handle.lower() in {"tv", "live"}:
        return None
    return f"https://www.twitch.tv/{handle}"


def parse_live_top(page_html: str, limit: int = 10) -> tuple[str, str, list[dict]]:
    m_season = re.search(r"Season\s*(\d+)", page_html, re.I)
    season = f"S{m_season.group(1)}" if m_season else ""
    m_split = re.search(r"\bSplit\s*([12])\b", page_html, re.I)
    split = f"Split {m_split.group(1)}" if m_split else ""

    rows: list[dict] = []
    seen_ranks: set[int] = set()
    pattern = re.compile(
        r'<a[^>]*href="([^"]*)"[^>]*class="ar2-r[^"]*"[^>]*>(.*?)</a>'
        r'|<a[^>]*class="ar2-r[^"]*"[^>]*href="([^"]*)"[^>]*>(.*?)</a>',
        re.S,
    )
    for m in pattern.finditer(page_html):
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

        entry: dict = {
            "rank": rank,
            "name": name,
            "rp": rp,
            "legend": legend,
            "platform": "PC",
            "url": url,
        }
        twitch = extract_twitch_url(name)
        if twitch:
            entry["twitchUrl"] = twitch

        seen_ranks.add(rank)
        rows.append(entry)
        if len(rows) >= limit:
            break

    rows.sort(key=lambda r: r["rank"])
    return season, split, rows


def parse_profile_details(page_html: str) -> tuple[dict, int | None]:
    txt = html.unescape(re.sub(r"<script.*?</script>|<style.*?</style>", " ", page_html, flags=re.S))
    txt = re.sub(r"<[^>]+>", " | ", txt)
    txt = re.sub(r"\s+", " ", txt)

    def grab_int(pat: str) -> int | None:
        m = re.search(pat, txt, re.I)
        if not m:
            return None
        try:
            return int(m.group(1).replace(",", "").replace("+", ""))
        except ValueError:
            return None

    current_rp = grab_int(r"CURRENT RP\s*\|\s*\|\s*([\d,]+)")
    delta24h = grab_int(r"24H RP\s*\|\s*\|\s*([+-]?[\d,]+)")
    games7d = grab_int(r"7D GAMES\s*\|\s*\|\s*([\d,]+)")
    net_rp7d = grab_int(r"7D NET RP\s*\|\s*\|\s*([+-]?[\d,]+)")
    best_game7d = grab_int(r"BEST GAME\s*\|\s*\|\s*([+-]?[\d,]+)")
    worst_game7d = grab_int(r"WORST GAME\s*\|\s*\|\s*([+-]?[\d,]+)")
    level = grab_int(r"ACCOUNT LEVEL\s*\|\s*\|\s*([\d,]+)")
    cutoff_rp = grab_int(r"vs current PC Predator cutoff \(([\d,]+)\s*RP\)")

    avg_rp7d = round(net_rp7d / games7d, 1) if (net_rp7d is not None and games7d) else None

    pos_rate7d: float | None = None
    pos_games7d: int | None = None
    neg_games7d: int | None = None
    m_sess = re.search(
        r"RECORDED SESSIONS\s*\|\s*\|\s*\d+\s*·\s*[^|]+?·\s*(\d+)\s*RP-positive\s*/\s*(\d+)\s*RP-negative",
        txt,
        re.I,
    )
    if m_sess:
        pos_games7d = int(m_sess.group(1))
        neg_games7d = int(m_sess.group(2))
        total_games = pos_games7d + neg_games7d
        if total_games > 0:
            pos_rate7d = round(pos_games7d * 100.0 / total_games, 1)

    m_last_leg = re.search(r"Last tracked legend:\s*\|\s*([^|]+?)\s*\|", txt, re.I)
    last_legend = m_last_leg.group(1).strip() if m_last_leg else None

    m_obs = re.search(r"Last observed\s+([^|]+?)\s*\|", txt, re.I)
    last_observed = m_obs.group(1).strip() if m_obs else None

    tape: list[dict] = []
    for m in re.finditer(r'pl2-tape__b\s+(?:is-up|is-dn|is-fl)[^>]*title="([^"]+)"', page_html):
        title = html.unescape(m.group(1))
        mt = re.match(r"^(.*?)\s*·\s*([+-]?\d[\d,]*)\s*·\s*(\d[\d,]*)\s*RP$", title)
        if mt:
            tape.append(
                {
                    "time": mt.group(1).strip(),
                    "delta": int(mt.group(2).replace(",", "")),
                    "rp": int(mt.group(3).replace(",", "")),
                }
            )

    splits: list[dict] = []
    for m in re.finditer(
        r"Season\s*(\d+)\s*·\s*Split\s*([12])\s*\|\s*\|\s*\|\s*([\d,]+)\s*\|\s*\|\s*(#[\d,]+|—)",
        txt,
    ):
        splits.append(
            {
                "season": f"S{m.group(1)}",
                "split": f"Split {m.group(2)}",
                "rp": int(m.group(3).replace(",", "")),
                "rank": m.group(4).replace(",", ""),
            }
        )

    details: dict = {}
    if current_rp is not None:
        details["rp"] = current_rp
    if delta24h is not None:
        details["delta24h"] = delta24h
    if games7d is not None:
        details["games7d"] = games7d
    if net_rp7d is not None:
        details["netRp7d"] = net_rp7d
    if avg_rp7d is not None:
        details["avgRp7d"] = avg_rp7d
    if best_game7d is not None:
        details["bestGame7d"] = best_game7d
    if worst_game7d is not None:
        details["worstGame7d"] = worst_game7d
    if pos_rate7d is not None:
        details["posRate7d"] = pos_rate7d
    if pos_games7d is not None:
        details["posGames7d"] = pos_games7d
    if neg_games7d is not None:
        details["negGames7d"] = neg_games7d
    if level is not None:
        details["level"] = level
    if last_legend:
        details["legend"] = last_legend
    if last_observed:
        details["lastObserved"] = last_observed
    if tape:
        details["recentTape"] = tape[-36:]
    if splits:
        details["splitFinishes"] = splits[:6]
    return details, cutoff_rp


def main() -> int:
    existing: dict = {}
    if OUTPUT_PATH.exists():
        try:
            existing = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}

    try:
        page_html = fetch_html(SOURCE_URL)
    except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
        print(f"[WARN] Failed to fetch {SOURCE_URL}: {exc}", file=sys.stderr)
        return 0

    season, split, live_top = parse_live_top(page_html)
    if not live_top:
        print("[WARN] No Predator rows parsed; keeping previous file.", file=sys.stderr)
        return 0

    cutoff_rp: int | None = existing.get("cutoffRp")
    prev_by_name = {
        str(r.get("name") or "").lower(): r
        for r in (existing.get("liveTop") or [])
        if isinstance(r, dict)
    }
    for row in live_top:
        profile_url = row.get("url")
        if not profile_url or profile_url == SOURCE_URL:
            continue
        try:
            prof_html = fetch_html(profile_url)
            details, found_cutoff = parse_profile_details(prof_html)
            # Only update legend if live page didn't provide a legend
            if row.get("legend") and "legend" in details:
                details["legend"] = details["legend"] or row["legend"]
            row.update(details)
            if found_cutoff is not None:
                cutoff_rp = found_cutoff
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            print(f"[WARN] Profile fetch failed for {row['name']}: {exc}", file=sys.stderr)
            prev_row = prev_by_name.get(row["name"].lower())
            if prev_row:
                for k in ("delta24h", "games7d", "netRp7d", "avgRp7d", "bestGame7d", "worstGame7d", "posRate7d", "posGames7d", "negGames7d", "level", "lastObserved", "recentTape", "splitFinishes"):
                    if k in prev_row and k not in row:
                        row[k] = prev_row[k]
        time.sleep(0.2)

    historical: list[dict] = list(existing.get("historical") or [])
    prev_season = str(existing.get("currentSeason") or "")
    prev_split = str(existing.get("currentSplit") or "")
    prev_top = existing.get("liveTop") or []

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
    payload: dict = {
        "source": "ApexRanked（PC 当前榜与 S29 起赛段存档）+ Apex Legends Status（#750）+ B站 BV1JYQ6BCEMw（S2–S28）",
        "sourceUrl": SOURCE_URL,
        "updatedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "currentSeason": season or prev_season,
        "currentSplit": split or prev_split,
        "cutoffRp": cutoff_rp,
        "liveTop": live_top,
        "historical": historical,
    }
    if existing.get("splitCutoffs"):
        payload["splitCutoffs"] = existing["splitCutoffs"]

    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {OUTPUT_PATH}: {payload['currentSeason']} {payload['currentSplit']} "
        f"cutoff={cutoff_rp} liveTop={len(live_top)} historical={len(historical)}"
    )
    for r in live_top:
        tape_n = len(r.get("recentTape") or [])
        print(
            f"  #{r['rank']} {r['name']} ({r['rp']} RP · 24h {r.get('delta24h')} · "
            f"7d {r.get('games7d')}g avg {r.get('avgRp7d')} · tape={tape_n})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
