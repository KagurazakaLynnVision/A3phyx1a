#!/usr/bin/env python3
"""Sync official ALGS Year 6 weapon & legend competitive stats from algs.ea.com.

Backend: https://prod-api.algstools.com/v1/stats/{weapons,characters}
Note: Legend perk selection order is NOT exposed by algstools; that lives on
apexlegendsstatus.com/algs/competitive-meta (Cloudflare-gated).
"""

from __future__ import annotations

import datetime
import json
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "algs_meta.json"

API_BASE = "https://prod-api.algstools.com/v1"
USER_AGENT = "XiaoShuiGuaiLab/0.1 (https://github.com/KagurazakaLynnVision/A3phyx1a)"


def api_get(url: str) -> dict | list:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def normalize_weapons(payload: dict | list) -> list[dict]:
    arr = payload.get("stats", payload) if isinstance(payload, dict) else payload
    if not isinstance(arr, list):
        return []
    out = []
    for row in arr:
        w = str(row.get("weapon") or "").strip()
        if not w:
            continue
        out.append(
            {
                "weapon": w,
                "ammoType": str(row.get("ammoType") or ""),
                "gunType": str(row.get("gunType") or ""),
                "kills": int(row.get("kills") or 0),
                "image": str(row.get("image") or ""),
            }
        )
    out.sort(key=lambda x: x["kills"], reverse=True)
    return out


def normalize_characters(payload: dict | list) -> list[dict]:
    arr = payload.get("characters") if isinstance(payload, dict) else payload
    if not arr and isinstance(payload, dict):
        stats = payload.get("stats")
        if isinstance(stats, dict):
            arr = stats.get("characters")
        elif isinstance(stats, list):
            arr = stats
    if not isinstance(arr, list):
        return []
    out = []
    for row in arr:
        name = str(row.get("characterName") or row.get("name") or "").strip()
        if not name:
            continue
        item: dict[str, str | int | float] = {
            "name": name,
            "kills": int(row.get("kills") or 0),
            "damage": int(row.get("damage") or 0),
            "image": str(row.get("image") or ""),
        }
        for opt in ("pickRate", "picks", "matches", "assists", "knockdowns", "wins"):
            if row.get(opt) is not None:
                item[opt] = row[opt]
        out.append(item)
    out.sort(key=lambda x: (int(x["kills"]), int(x["damage"])), reverse=True)
    return out


def main() -> int:
    structure = api_get(f"{API_BASE}/seasons/structure")
    seasons = [s for s in structure.get("seasons", []) if s.get("name") == "Year 6"]
    if not seasons:
        raise RuntimeError("Year 6 season not found in algstools /seasons/structure")
    y6 = seasons[0]
    sid = y6["id"]

    # Season-wide weapons
    season_weapons = normalize_weapons(api_get(f"{API_BASE}/stats/weapons?seasonId={sid}"))
    print(f"[Year 6 Total] weapons={len(season_weapons)}", flush=True)

    # Pick key tournaments: Split 2 Playoffs, Split 1 Playoffs, Split 2 PL, Split 1 PL
    WANTED_TOURNAMENTS = {"Split 2 Playoffs", "Split 1 Playoffs", "Split 2", "Split 1"}
    events_out: list[dict] = []

    for tour in y6.get("tournaments", []):
        tname = str(tour.get("name") or "")
        if tname not in WANTED_TOURNAMENTS:
            continue
        for ev in tour.get("events", []):
            eid = ev.get("id")
            if not eid:
                continue
            region_obj = ev.get("region") or {}
            region = str(region_obj.get("shortName") or "Global")
            label = f"{tname}" if region == "Global" else f"{tname} · {region}"
            slug = str(ev.get("slug") or eid)
            try:
                w = normalize_weapons(api_get(f"{API_BASE}/stats/weapons?eventId={eid}"))
                time.sleep(0.15)
                c = normalize_characters(api_get(f"{API_BASE}/stats/characters?eventId={eid}"))
                time.sleep(0.15)
            except Exception as exc:
                print(f"[WARN] {label}: {exc}", flush=True)
                continue
            if not w and not c:
                continue
            # Also aggregate kill share (%) for convenience
            tot_c_kills = sum(int(x["kills"]) for x in c) or 1
            for x in c:
                x["killSharePct"] = round(int(x["kills"]) * 100.0 / tot_c_kills, 1)
            events_out.append(
                {
                    "id": eid,
                    "slug": slug,
                    "label": label,
                    "tournament": tname,
                    "region": region,
                    "startDate": str(ev.get("startDate") or "")[:10],
                    "weapons": w,
                    "legends": c,
                }
            )
            print(f"[{label}] weapons={len(w)}, legends={len(c)}", flush=True)

    # Sort: Global Playoffs first (Split 2 before Split 1), then Split 2 regions, then Split 1 regions
    def sort_key(e: dict) -> tuple[int, int, str]:
        t = e["tournament"]
        rank_t = 0 if t == "Split 2 Playoffs" else 1 if t == "Split 1 Playoffs" else 2 if t == "Split 2" else 3
        rank_r = 0 if e["region"] == "Global" else 1
        return (rank_t, rank_r, e["region"])

    events_out.sort(key=sort_key)

    # Aggregate Year 6 legends across Split 2 & Split 1 Playoffs + Pro League (no double-counting with season total)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = {
        "source": "EA / ALGS Official (algs.ea.com)",
        "sourceUrl": "https://algs.ea.com/en",
        "season": "Year 6 (2026)",
        "fetchedAt": now,
        "seasonWeapons": season_weapons,
        "events": events_out,
        "perkOrderNote": "EA ALGS 官方接口未开放比赛天赋选择顺序，如需补充请参考 apexlegendsstatus.com/algs/competitive-meta。",
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1024:.1f} KB): {len(events_out)} events, {len(season_weapons)} total weapons.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
