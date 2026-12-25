#!/usr/bin/env python3
"""
Sync daily public Twitch follower/30-day traffic stats and Bilibili follower counts
into presets/player_traffic.json.

Sources (zero-auth public endpoints):
- Twitch followers:  https://api.ivr.fi/v2/twitch/user?login=...
- Twitch 30d traffic: https://twitchtracker.com/<login> (public performance panel)
- Bilibili followers: https://api.bilibili.com/x/relation/stat?vmid=<uid>

No credentials, no CAPTCHA/challenge bypasses; any failed or inactive channel is
skipped gracefully so stale/missing fields are never overwritten with guesses.
"""

from __future__ import annotations

import json
import re
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "player_traffic.json"
UA = "Mozilla/5.0 (compatible; XiaoShuiGuaiLab-TrafficSync/1.0)"

# Verified public Twitch logins
TWITCH_LOGINS: dict[str, str] = {
    "iitztimmy": "iitztimmy",
    "faide": "faide",
    "imperialhal": "imperialhal__",
    "hiswattson": "hiswattson",
    "ras": "ras_sama",
    "mande": "mande",
    "sweetdreams": "sweetdreams",
    "selly": "selly55",
    "genburten": "genburten",
    "albralelie": "albralelie",
    "verhulst": "verhulst",
    "yukaf": "iq200yukaf",
    "zer0": "zer0",
    "reps": "tsm_reps",
    "lykq": "lykq8don",
    "roieee": "roieee",
    "hinson_xizhuang": "hinson1215_hk",
    "zuni": "zuni",
    "koyful": "koyful",
    "sacred": "sacred",
    "bubblegum": "bubblegum",
    "lily": "xlily_s",
    # High-traffic community / predator streamers requested by users
    "ssssshaoooo": "ssssshaoooo",  # 波風水雞 (波风水门) · S22 World #1 Predator
    "extesyy": "extesyy",
    "shivfps": "shivfps",
    "aceu": "aceu",
    "crylix": "crylixblooom",
    "euriece": "euriece",
    "monsoon": "monsoon",
    "funfps": "funfps",
    "wxltzy": "wxltzy",
    "gild": "gild",
    "sikezz": "sikezz",
}

# Verified public Bilibili UIDs
BILIBILI_UIDS: dict[str, int] = {
    "pite174": 13470007,
    "lqdud_laodiao": 404145981,
    "3mz": 38979291,
    "kasssa_kasha": 3493269266762688,
    "noname": 2059735707,
    "dandanshu": 1230315976,
    "apex_qq": 3461575992150130,
    "roieee": 1949623008,
    "xiaore": 339113283,
    "apex_jr": 174322669,
    "gugu_gusenpai": 1696269234,
    "xiaokai": 38820250,
    "hinson_xizhuang": 544368710,
}


def fetch_text(url: str, extra_headers: dict[str, str] | None = None) -> str:
    headers = {"User-Agent": UA}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=12) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def parse_int(raw: str | None) -> int | None:
    if not raw:
        return None
    cleaned = raw.strip().replace(",", "").replace(" ", "")
    if re.fullmatch(r"-?\d+", cleaned):
        return int(cleaned)
    return None


def main() -> None:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

    existing: dict[str, dict] = {}
    if OUT_PATH.is_file():
        try:
            old = json.loads(OUT_PATH.read_text(encoding="utf-8"))
            if isinstance(old.get("players"), dict):
                existing = old["players"]
        except Exception:
            existing = {}

    players: dict[str, dict] = {k: dict(v) for k, v in existing.items()}

    def ensure(pid: str) -> dict:
        if pid not in players:
            players[pid] = {}
        return players[pid]

    # 1. Batch Twitch exact followers via api.ivr.fi
    unique_logins = sorted(set(TWITCH_LOGINS.values()))
    login_to_pid = {v.lower(): k for k, v in TWITCH_LOGINS.items()}
    for i in range(0, len(unique_logins), 25):
        chunk = unique_logins[i : i + 25]
        url = "https://api.ivr.fi/v2/twitch/user?login=" + ",".join(chunk)
        try:
            arr = json.loads(fetch_text(url))
            if isinstance(arr, list):
                for u in arr:
                    login = str(u.get("login") or "").lower()
                    followers = u.get("followers")
                    pid = login_to_pid.get(login)
                    if pid and isinstance(followers, int) and followers > 0:
                        row = ensure(pid)
                        row["twitchLogin"] = login
                        row["twitchFollowers"] = followers
                        row["twitchFollowersDate"] = today
        except Exception as exc:
            print(f"[warn] ivr.fi chunk failed: {exc}")
        time.sleep(0.2)

    # 2. TwitchTracker last-30-days avg/peak/hours/gained
    for pid, login in TWITCH_LOGINS.items():
        try:
            html = fetch_text(f"https://twitchtracker.com/{login}")
            if "just a moment" in html.lower() and "performance-panel" not in html:
                print(f"[skip] twitchtracker challenge on {login}")
                continue
            pairs = re.findall(
                r'class="g-x-s-value[^"]*">([^<]+)</div>\s*<div[^>]*class="g-x-s-label[^"]*">([^<]+)',
                html,
            )
            stats = {lbl.strip(): val.strip() for val, lbl in pairs}
            avg_v = parse_int(stats.get("Average viewers"))
            peak_v = parse_int(stats.get("Peak viewers"))
            hrs = parse_int(stats.get("Hours streamed"))
            gained = parse_int(stats.get("Followers gained"))
            if avg_v is not None and avg_v > 0:
                row = ensure(pid)
                row["twitchLogin"] = login
                row["avgViewers30d"] = avg_v
                if peak_v is not None:
                    row["peakViewers30d"] = peak_v
                if hrs is not None:
                    row["hoursStreamed30d"] = hrs
                if gained is not None:
                    row["followersGained30d"] = gained
                row["twitchTrafficDate"] = today
        except Exception as exc:
            print(f"[warn] twitchtracker {login}: {exc}")
        time.sleep(0.35)

    # 3. Bilibili exact followers
    for pid, uid in BILIBILI_UIDS.items():
        try:
            data = json.loads(
                fetch_text(
                    f"https://api.bilibili.com/x/relation/stat?vmid={uid}",
                    {"Referer": "https://www.bilibili.com"},
                )
            )
            follower = data.get("data", {}).get("follower")
            if data.get("code") == 0 and isinstance(follower, int) and follower >= 0:
                row = ensure(pid)
                row["bilibiliUid"] = str(uid)
                row["bilibiliFollowers"] = follower
                row["bilibiliFollowersDate"] = today
        except Exception as exc:
            print(f"[warn] bilibili {pid} ({uid}): {exc}")
        time.sleep(0.2)

    payload = {
        "updatedAt": now_iso,
        "windowNote": "Twitch 流量指标取自 TwitchTracker 近 30 天公开统计面板；粉丝数来自 api.ivr.fi 与 B站公开 relation/stat。",
        "players": dict(sorted(players.items())),
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(players)} player traffic records to {OUT_PATH}")


if __name__ == "__main__":
    main()
