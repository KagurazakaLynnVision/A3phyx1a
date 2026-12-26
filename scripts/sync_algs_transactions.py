#!/usr/bin/env python3
"""Sync official ALGS team name changes & roster moves from algs.ea.com's API.

Source: https://algs.ea.com/en/transactions
Backend: https://prod-api.algstools.com/v1/players/approved-transactions
"""

from __future__ import annotations

import datetime
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "algs_transactions.json"

API_BASE = "https://prod-api.algstools.com/v1"
USER_AGENT = "XiaoShuiGuaiLab/0.1 (https://github.com/KagurazakaLynnVision/A3phyx1a)"
PAGE_LIMIT = 100
MAX_ROSTER_MOVES = 1500
REQUEST_DELAY_SEC = 0.25

REGION_MAP = {
    "asia-pacific-south": "APAC-S",
    "apac-south": "APAC-S",
    "apac south": "APAC-S",
    "apac s": "APAC-S",
    "asia-pacific-north": "APAC-N",
    "apac-north": "APAC-N",
    "apac north": "APAC-N",
    "apac n": "APAC-N",
    "europe-middle-east-and-africa": "EMEA",
    "emea": "EMEA",
    "americas": "Americas",
    "north-america": "NA",
    "south-america": "SA",
}


def api_get(url: str) -> dict | list:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def norm_region(raw: str | None) -> str:
    if not raw:
        return "Global"
    key = raw.strip().lower()
    return REGION_MAP.get(key, raw.strip())


def main() -> int:
    seasons_list = api_get(f"{API_BASE}/seasons")
    main_seasons = [
        s for s in (seasons_list if isinstance(seasons_list, list) else [])
        if str(s.get("name", "")).startswith("Year ")
    ]
    # Sort newest first (Year 6, Year 5, Year 4...)
    main_seasons.sort(key=lambda s: s.get("name", ""), reverse=True)

    team_name_changes: list[dict] = []
    roster_moves: list[dict] = []
    seen_ids: set[int] = set()
    season_stats: list[dict] = []

    for season in main_seasons:
        sid = season["id"]
        sname = season["name"]
        page = 1
        total = None
        s_renames = 0
        s_moves = 0
        while True:
            url = f"{API_BASE}/players/approved-transactions?page={page}&limit={PAGE_LIMIT}&seasonId={sid}"
            payload = api_get(url)
            txs = payload.get("transactions") or []
            if total is None:
                total = int((payload.get("meta") or {}).get("count") or len(txs))
            if not txs:
                break
            for tx in txs:
                tx_id = tx.get("id")
                if not isinstance(tx_id, int) or tx_id in seen_ids:
                    continue
                seen_ids.add(tx_id)
                tx_type = tx.get("type")
                team = tx.get("team") or {}
                resolved = str(tx.get("resolvedAt") or "")
                date_str = resolved[:10] if len(resolved) >= 10 else ""
                region = norm_region(team.get("region"))

                if tx_type == "teamNameChange":
                    old_name = str(team.get("currentTeamName") or "").strip()
                    new_name = str(team.get("newTeamName") or team.get("teamName") or "").strip()
                    if not old_name or not new_name or old_name.lower() == new_name.lower():
                        continue
                    item: dict[str, str | int] = {
                        "id": tx_id,
                        "season": sname,
                        "region": region,
                        "oldName": old_name,
                        "newName": new_name,
                        "date": date_str,
                        "resolvedAt": resolved,
                    }
                    logo_light = team.get("newTeamLogoLight") or team.get("oldTeamLogoLight")
                    logo_dark = team.get("newTeamLogoDark") or team.get("oldTeamLogoDark")
                    if logo_light:
                        item["logoLight"] = str(logo_light)
                    if logo_dark:
                        item["logoDark"] = str(logo_dark)
                    team_name_changes.append(item)
                    s_renames += 1
                elif tx_type == "teamRosterChange":
                    player = tx.get("player") or {}
                    pname = str(player.get("inGameName") or "").strip()
                    tname = str(team.get("teamName") or "").strip()
                    action = str(tx.get("action") or "").strip().lower()
                    role = str(player.get("role") or "player").strip().lower()
                    if not pname or not tname:
                        continue
                    mv: dict[str, str | int] = {
                        "id": tx_id,
                        "season": sname,
                        "region": region,
                        "eventName": str(team.get("eventName") or "").strip(),
                        "teamName": tname,
                        "action": "add" if action == "add" else "drop",
                        "role": role,
                        "playerName": pname,
                        "date": date_str,
                        "resolvedAt": resolved,
                    }
                    roster_moves.append(mv)
                    s_moves += 1

            print(f"[{sname}] page {page} fetched ({len(txs)}/{total})", flush=True)
            if page * PAGE_LIMIT >= total:
                break
            page += 1
            time.sleep(REQUEST_DELAY_SEC)

        season_stats.append(
            {
                "id": sid,
                "name": sname,
                "totalApproved": total or 0,
                "teamNameChanges": s_renames,
                "rosterMoves": s_moves,
            }
        )

    team_name_changes.sort(key=lambda x: (str(x["resolvedAt"]), int(x["id"])), reverse=True)
    roster_moves.sort(key=lambda x: (str(x["resolvedAt"]), int(x["id"])), reverse=True)
    kept_moves = roster_moves[:MAX_ROSTER_MOVES]

    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = {
        "source": "EA / ALGS Official (algs.ea.com)",
        "sourceUrl": "https://algs.ea.com/en/transactions",
        "apiBase": API_BASE,
        "fetchedAt": now,
        "seasons": season_stats,
        "teamNameChangesCount": len(team_name_changes),
        "totalRosterMovesScanned": len(roster_moves),
        "keptRosterMovesCount": len(kept_moves),
        "teamNameChanges": team_name_changes,
        "rosterMoves": kept_moves,
    }
    OUT_PATH.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(
        f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1024:.1f} KB): "
        f"{len(team_name_changes)} teamNameChanges, {len(kept_moves)}/{len(roster_moves)} rosterMoves."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
