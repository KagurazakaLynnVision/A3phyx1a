#!/usr/bin/env python3
"""Sync official ALGS team name changes & roster moves from algs.ea.com's API.

Source: https://algs.ea.com/en/transactions
Backend: https://prod-api.algstools.com/v1/players/approved-transactions
"""

from __future__ import annotations

import datetime
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "algs_transactions.json"
PLAYERS_PATH = ROOT / "presets" / "players.json"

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


def norm_key(s: str | None) -> str:
    if not s:
        return ""
    cleaned = re.sub(r"\([^()]*\)", "", s).lower()
    return re.sub(r"[^\w]", "", cleaned, flags=re.UNICODE)


def extract_lp_slug(url: str | None) -> str:
    if not url or "/apexlegends/" not in url:
        return ""
    tail = url.split("/apexlegends/", 1)[1].split("#", 1)[0].split("?", 1)[0]
    return urllib.parse.unquote(tail)


TEAM_KEY_ALIASES = {
    "vkg": "vkgaming",
    "wol": "wolvesesports",
    "guangzhouwolves": "wolvesesports",
    "gzwol": "wolvesesports",
    "df": "dreamfire",
    "dcg": "deepcrossgaming",
    "flcn": "teamfalcons",
    "tl": "teamliquid",
    "all": "alliance",
    "e36": "enterforce36",
    "zeta": "zetadivision",
    "tsmftx": "tsm",
    "dz": "darkzeroesports",
    "ssg": "spacestationgaming",
    "rrq": "rexregumqeon",
    "edg": "edwardgaming",
    "rc": "reject",
    "unl": "unlimit",
}


def canon_team(name: str | None) -> str:
    k = norm_key(name)
    return TEAM_KEY_ALIASES.get(k, k)


def reconcile_players_json(roster_moves: list[dict]) -> int:
    """Apply unambiguous official ALGS drop/add moves to presets/players.json."""
    if not PLAYERS_PATH.exists():
        return 0
    raw = json.loads(PLAYERS_PATH.read_text(encoding="utf-8"))
    players = raw if isinstance(raw, list) else raw.get("players", [])
    if not isinstance(players, list):
        return 0

    by_player: dict[str, list[dict]] = {}
    for mv in roster_moves:
        pk = norm_key(mv.get("playerName"))
        if pk:
            by_player.setdefault(pk, []).append(mv)

    changed = 0
    for p in players:
        bio = p.get("bio")
        if not isinstance(bio, dict):
            continue
        cur_team = str(bio.get("team") or "").strip()
        if not cur_team:
            continue
        cur_status = str(bio.get("status") or "").lower()
        if "retired" in cur_status:
            continue

        keys: set[str] = set()
        for a in (p.get("algsAliases") or []) + (bio.get("alternateIds") or []):
            ak = norm_key(a)
            if len(ak) >= 2:
                keys.add(ak)
        slug = norm_key(extract_lp_slug((p.get("links") or {}).get("liquipedia")))
        if len(slug) >= 2:
            keys.add(slug)
        pid = norm_key(p.get("id"))
        if len(pid) >= 3:
            keys.add(pid)
        for part in re.split(r"[·|/]", str(p.get("name") or "")):
            pk = norm_key(part)
            if len(pk) >= 3:
                keys.add(pk)

        matched: list[dict] = []
        seen_mv: set[int] = set()
        for k in keys:
            for mv in by_player.get(k, []):
                mid = mv.get("id")
                if mid not in seen_mv:
                    seen_mv.add(mid)
                    matched.append(mv)
        if not matched:
            continue

        matched.sort(key=lambda x: (str(x.get("resolvedAt") or x.get("date") or ""), int(x.get("id") or 0)), reverse=True)
        cur_ck = canon_team(cur_team)
        on_cur = [m for m in matched if canon_team(m.get("teamName")) == cur_ck]
        latest_on_cur = on_cur[0] if on_cur else None
        latest_add = next((m for m in matched if m.get("action") == "add"), None)
        cur_stamp = str(latest_on_cur.get("resolvedAt") or latest_on_cur.get("date") or "") if latest_on_cur else ""
        add_stamp = str(latest_add.get("resolvedAt") or latest_add.get("date") or "") if latest_add else ""

        dropped_cur = bool(latest_on_cur and latest_on_cur.get("action") == "drop")
        history = list(bio.get("teamHistory") or [])
        last_cur_hist = next((h for h in reversed(history) if canon_team(h.get("team")) == cur_ck), None)
        hist_start = ""
        if last_cur_hist:
            mdate = re.search(r"\d{4}-\d{2}-\d{2}", str(last_cur_hist.get("period") or ""))
            hist_start = mdate.group(0) if mdate else ""

        moved_other = bool(
            latest_add
            and canon_team(latest_add.get("teamName")) != cur_ck
            and add_stamp > cur_stamp
            and (not hist_start or str(latest_add.get("date") or "") > hist_start)
            and (dropped_cur or cur_stamp != "")
        )
        if not (dropped_cur or moved_other):
            continue

        drop_date = str(latest_on_cur.get("date") or "") if dropped_cur else str(latest_add.get("date") or "")
        new_hist = []
        for h in history:
            if canon_team(h.get("team")) == cur_ck:
                period = str(h.get("period") or "")
                note = str(h.get("note") or "").lower()
                if note == "inactive" and drop_date and period.strip() == drop_date:
                    continue
                if "present" in period.lower() and drop_date:
                    h = dict(h)
                    start_part = re.split(r"\s*[–-]\s*", period)[0].strip()
                    h["period"] = f"{start_part} – {drop_date}" if start_part != drop_date else drop_date
            new_hist.append(h)

        if latest_add and canon_team(latest_add.get("teamName")) != cur_ck and add_stamp >= cur_stamp:
            new_team = str(latest_add["teamName"]).strip()
            add_date = str(latest_add.get("date") or "")
            new_role = str(latest_add.get("role") or "player").lower()
            entry: dict[str, str] = {"period": f"{add_date} – Present", "team": new_team}
            if new_role in ("sub", "substitute"):
                entry["note"] = "Substitute"
            elif new_role == "coach":
                entry["note"] = "Coach"
            new_hist.append(entry)
            bio["team"] = new_team
            print(f"[reconcile] {p.get('id')}: {cur_team} -> {new_team} (add {add_date})")
        else:
            bio.pop("team", None)
            if cur_status == "active":
                bio["status"] = "Inactive"
            print(f"[reconcile] {p.get('id')}: dropped from {cur_team} ({drop_date})")

        bio["teamHistory"] = new_hist
        changed += 1

    if changed:
        PLAYERS_PATH.write_text(json.dumps(raw, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"reconcile_players_json: {changed} player(s) updated.")
    return changed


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
    reconcile_players_json(roster_moves)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
