#!/usr/bin/env python3
"""Sync ALGS S-Tier Majors (2019 -> present/upcoming) & 2020-2021 online Championships from Liquipedia.

Respects Liquipedia API Terms:
- Custom User-Agent with repo contact
- Gzip compression
- Polite >= 2.2s delay between batched action=query requests (no action=parse)
"""

from __future__ import annotations

import argparse
import datetime
import gzip
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "algs_majors.json"
API_BASE = "https://liquipedia.net/apexlegends/api.php"
UA = (
    "XiaoShuiGuaiLab/0.1 (open-source Apex config helper; "
    "https://github.com/KagurazakaLynnVision/A3phyx1a; A3phyx1a@gmail.com)"
)

# Fail-closed gate: legacy Liquipedia scraping is disabled pending official API approval.
LEGACY_LIQUIPEDIA_SYNC_DISABLED = True
LEGACY_LIQUIPEDIA_DISABLED_REASON = (
    "Legacy Liquipedia ALGS majors sync is disabled (fail-closed) pending official "
    "Liquipedia API approval and separate maintainer review."
)


def assert_legacy_liquipedia_sync_allowed() -> None:
    if LEGACY_LIQUIPEDIA_SYNC_DISABLED:
        raise RuntimeError(LEGACY_LIQUIPEDIA_DISABLED_REASON)

CURATED_TITLES = [
    # 2019
    "Apex Legends Invitational/Preseason",
    "EXP/Invitational/Apex Legends at X Games Minneapolis",
    # 2020 online Summer Circuit Playoffs (no global LAN due to COVID-19)
    "Apex Legends Global Series/Summer Circuit Playoffs/Americas",
    "Apex Legends Global Series/Summer Circuit Playoffs/EMEA",
    "Apex Legends Global Series/Summer Circuit Playoffs/APAC North",
    "Apex Legends Global Series/Summer Circuit Playoffs/APAC South",
    # 2021 online Championships (regional finals due to COVID-19)
    "Apex Legends Global Series/Championship/North America/2021",
    "Apex Legends Global Series/Championship/EMEA/2021",
    "Apex Legends Global Series/Championship/APAC North/2021",
    "Apex Legends Global Series/Championship/APAC South/2021",
    "Apex Legends Global Series/Championship/South America/2021",
    # 2022–2026+ LAN S-Tier Majors
    "Apex Legends Global Series/2022/Split 2/Playoffs",
    "Apex Legends Global Series/2022/Championship",
    "Apex Legends Global Series/2023/Split 1/Playoffs",
    "Apex Legends Global Series/2023/Split 2/Playoffs",
    "Apex Legends Global Series/2023/Championship",
    "Apex Legends Global Series/2024/Split 1/Playoffs",
    "Esports World Cup/2024",
    "Apex Legends Global Series/2024/Split 2/Playoffs",
    "Apex Legends Global Series/2025/Championship",
    "Apex Legends Global Series/2025/Open",
    "Apex Legends Global Series/2025/Midseason Playoffs",
    "Apex Legends Global Series/2026/Championship",
    "Apex Legends Global Series/2026/Split 1/Playoffs",
    "Apex Legends Global Series/2026/Split 2/Playoffs",
]

# Verified Chinese notes & exact finals match points (Liquipedia stores game points on /Finals subpages).
MANUAL_OVERRIDES: dict[str, dict] = {
    "Apex Legends Global Series/2026/Split 2/Playoffs": {
        "title": "ALGS 2026 Split 2 Playoffs",
        "location": "美国拉斯维加斯 (Orleans Arena)",
        "note": "9 局赛点总决赛；Zer0 达成职业生涯第 100 场 ALGS 胜利里程碑。",
        "points": {1: "91 分", 2: "80 分", 3: "76 分", 4: "71 分"},
        "roster": ["Zer0", "Sikezz", "Panic"],
        "mvp": {"player": "Sikezz", "team": "Team Liquid"},
    },
    "Apex Legends Global Series/2026/Split 1/Playoffs": {
        "title": "ALGS 2026 Split 1 Playoffs (EWC)",
        "location": "法国巴黎",
        "note": "与 Esports World Cup 联合举办，赛点制 20 队总决赛。",
        "points": {1: "93 分", 2: "87 分", 3: "83 分", 4: "76 分", 5: "69 分"},
        "roster": ["Peace", "Yulariman", "Xtsuvi"],
        "mvp": {"player": "Peace", "team": "UNLIMIT"},
    },
    "Apex Legends Global Series/2026/Championship": {
        "title": "ALGS Year 5 Championship (2026)",
        "location": "日本札幌 (Daiwa House PREMIST DOME)",
        "note": "无赞助黑马 Oblivion 从 LCQ 一路突围，9 局赛点总决赛夺冠。",
        "points": {1: "86 分", 2: "75 分", 3: "75 分"},
        "roster": ["Monsoon", "FunFPS", "Blinkzr"],
        "mvp": {"player": "Blinkzr", "team": "Oblivion"},
    },
    "Apex Legends Global Series/2025/Midseason Playoffs": {
        "title": "ALGS 2025 Midseason Playoffs (EWC)",
        "location": "沙特利雅得 (Qiddiya Arena)",
        "note": "中国战队 VK Gaming 夺得 EWC 2025 冠军，QQ 斩获赛事 MVP。",
        "mvp": {"player": "QQ", "team": "VK Gaming"},
    },
    "Apex Legends Global Series/2025/Open": {
        "title": "ALGS 2025 Open",
        "location": "美国新奥尔良",
        "note": "160 队大型公开线下赛，Team Falcons 从败者组一路突围夺冠。",
    },
    "Apex Legends Global Series/2025/Championship": {
        "title": "ALGS Year 4 Championship (2025)",
        "location": "日本札幌 (Daiwa House PREMIST DOME)",
        "note": "EMEA 黑马 GoNext Esports 夺冠；亚军 Alliance 的 Effect 获赛事 MVP。",
    },
    "Esports World Cup/2024": {
        "title": "Esports World Cup 2024",
        "location": "沙特利雅得",
        "note": "首届电竞世界杯 Apex 项目，Alliance 赛点夺冠，Hakis 获 MVP。",
    },
    "Apex Legends Invitational/Preseason": {
        "title": "Apex Legends Preseason Invitational",
        "location": "波兰克拉科夫",
        "note": "Apex 历史上首届官方大型国际线下邀请赛，TSM 11 局赛点夺冠。",
    },
}

COUNTRY_ZH = {
    "United States": "美国",
    "United Kingdom": "英国",
    "Japan": "日本",
    "France": "法国",
    "Germany": "德国",
    "Sweden": "瑞典",
    "Poland": "波兰",
    "Saudi Arabia": "沙特",
    "Australia": "澳大利亚",
    "South Korea": "韩国",
    "Canada": "加拿大",
    "China": "中国",
}


def api_query(params: dict) -> dict:
    assert_legacy_liquipedia_sync_allowed()
    q = dict(params, format="json")
    url = f"{API_BASE}?{urllib.parse.urlencode(q)}"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
    return json.loads(raw.decode("utf-8"))


def discover_future_titles(base_titles: list[str]) -> list[str]:
    seen = set(base_titles)
    out = list(base_titles)
    try:
        data = api_query({
            "action": "query",
            "list": "categorymembers",
            "cmtitle": "Category:S-Tier_Tournaments",
            "cmlimit": "150",
        })
        for m in (data.get("query") or {}).get("categorymembers") or []:
            title = str(m.get("title") or "")
            if title in seen:
                continue
            if re.match(r"^Apex Legends Global Series/202[6-9]/(Championship|Open|Midseason Playoffs|Split [12]/Playoffs)$", title):
                out.append(title)
                seen.add(title)
            elif re.match(r"^Esports World Cup/202[5-9]$", title):
                out.append(title)
                seen.add(title)
    except Exception as exc:
        print(f"[WARN] Category discovery failed: {exc}", file=sys.stderr)
    return out


def parse_infobox(wikitext: str) -> dict[str, str]:
    m = re.search(r"\{\{Infobox league\b", wikitext, re.I)
    if not m:
        return {}
    start = m.start()
    depth = 0
    end = len(wikitext)
    i = start
    while i < len(wikitext) - 1:
        pair = wikitext[i : i + 2]
        if pair == "{{":
            depth += 1
            i += 2
            continue
        if pair == "}}":
            depth -= 1
            i += 2
            if depth == 0:
                end = i
                break
            continue
        i += 1
    block = wikitext[start:end]
    info: dict[str, str] = {}
    for line in block.splitlines():
        mm = re.match(r"^\|\s*([a-zA-Z0-9_-]+)\s*=\s*(.*)$", line)
        if mm:
            info[mm.group(1).lower()] = mm.group(2).strip()
    return info


def clean_wiki_text(val: str) -> str:
    val = re.sub(r"<!--[\s\S]*?-->", "", val)
    val = re.sub(r"\{\{[^}]*\}\}", "", val)
    val = re.sub(r"\[\[[^|\]]*\|([^\]]+)\]\]", r"\1", val)
    val = re.sub(r"\[\[([^\]]+)\]\]", r"\1", val)
    val = val.replace("'''", "").replace("''", "")
    return re.sub(r"\s+", " ", val).strip()


def format_prize(raw: str) -> str:
    num = re.sub(r"[^0-9]", "", raw or "")
    if not num:
        return ""
    return f"${int(num):,}"


def extract_team_prize_pool(wikitext: str) -> list[dict]:
    """Parse modern {{TeamPrizePool}} or legacy {{prize pool slot team}} entries (top 20)."""
    entries: list[dict] = []
    # Modern template: {{Slot|...|usdprize=...|{{Opponent|Team Name...}}}}
    pp_match = re.search(r"\{\{TeamPrizePool\b([\s\S]*?)\n\}\}", wikitext, re.I)
    if pp_match:
        body = pp_match.group(1)
        rank = 0
        for line in body.splitlines():
            if not re.match(r"^\|\s*\{\{Slot\b", line, re.I):
                continue
            opp = re.search(r"\{\{Opponent\|([^|}\n]+)", line, re.I)
            if not opp:
                continue
            team = clean_wiki_text(opp.group(1))
            if not team or team.upper() == "TBD":
                continue
            rank += 1
            m_prize = re.search(r"usdprize\s*=\s*([0-9,]+)", line, re.I)
            prize = format_prize(m_prize.group(1)) if m_prize else ""
            entries.append({"rank": rank, "team": team, "prize": prize})
            if len(entries) >= 20:
                break
        if entries:
            return entries

    # Legacy template: {{prize pool slot team |place=1 |usdprize=105,000|team solomid}}
    for m in re.finditer(r"\{\{prize pool slot team\b([^\n}]+)\}\}", wikitext, re.I):
        raw = m.group(1)
        m_place = re.search(r"place\s*=\s*([0-9]+)", raw, re.I)
        if not m_place:
            continue
        rank = int(m_place.group(1))
        m_prize = re.search(r"usdprize\s*=\s*([0-9,]+)", raw, re.I)
        prize = format_prize(m_prize.group(1)) if m_prize else ""
        # Last positional argument is the team name
        parts = [p.strip() for p in raw.split("|") if p.strip() and "=" not in p]
        if not parts:
            continue
        team = clean_wiki_text(parts[-1])
        if not team or team.upper() == "TBD":
            continue
        entries.append({"rank": rank, "team": team, "prize": prize})
        if len(entries) >= 20:
            break
    entries.sort(key=lambda x: x["rank"])
    return entries[:20]


def extract_mvp(wikitext: str) -> dict | None:
    """Parse tournament MVP award from {{AwardPrizePool}}."""
    # Support both {{Opponent|...}} and {{SoloOpponent|...}} (e.g. Esports World Cup 2024).
    candidates = re.findall(
        r"\{\{Slot\|[^\n]*award=([^\n|}]*MVP[^\n|}]*)[^\n]*\{\{(?:Solo)?Opponent\|([^|}\n]+)(?:\|[^\n}]*?team=([^|}\n]+))?",
        wikitext,
        re.I,
    )
    if not candidates:
        return None
    for award, player, team in candidates:
        p = clean_wiki_text(player)
        t = clean_wiki_text(team) if team else ""
        if p and p.upper() != "TBD":
            return {"player": p, "team": t, "award": clean_wiki_text(award)}
    return None


def _norm_team_key(name: str) -> str:
    k = re.sub(r"[^a-z0-9]", "", clean_wiki_text(name).lower())
    return {"teamsolomid": "tsm", "nrgesports": "nrg", "furiaesports": "furia", "rejectwinnity": "reject"}.get(k, k)


def extract_team_roster(wikitext: str, team_name: str) -> list[str]:
    """Find the active 3-player roster for the champion team inside ==Participants==."""
    if not team_name:
        return []
    target = _norm_team_key(team_name)

    # Format 1: {{TeamCard |team=... |p1=... |p2=... |p3=...}}
    for card in re.split(r"\{\{TeamCard\b", wikitext, flags=re.I)[1:]:
        chunk = card.split("\n}}", 1)[0]
        mt = re.search(r"^\|\s*team\s*=\s*([^\n|]+)", chunk, re.I | re.M)
        if not mt:
            continue
        if _norm_team_key(mt.group(1)) != target:
            continue
        players: list[str] = []
        for idx in ("p1", "p2", "p3"):
            mp = re.search(rf"^\|\s*{idx}\s*=\s*([^\n|]+)", chunk, re.I | re.M)
            if mp:
                pname = clean_wiki_text(mp.group(1))
                if pname and pname.upper() != "TBD" and pname not in players:
                    players.append(pname)
        if players:
            return players

    # Format 2: {{Opponent|Team Name ... |players={{Persons |{{Person|...}} }} }}
    for b in re.split(r"\{\{Opponent\|", wikitext, flags=re.I)[1:]:
        head = b.split("\n", 1)[0].split("|", 1)[0].strip()
        if _norm_team_key(head) != target:
            continue
        chunk = b[:1400]
        if "players=" not in chunk and "{{Persons" not in chunk:
            continue
        pm = re.search(r"\{\{Persons\b([\s\S]{0,900}?)\n\s*\}\}", chunk)
        src = pm.group(1) if pm else chunk
        players = []
        for per in re.finditer(r"\{\{Person\|([^|}\n]+)([^\n}]*)\}\}", src):
            pname = clean_wiki_text(per.group(1))
            meta = per.group(2).lower()
            if any(k in meta for k in ("type=staff", "role=coach", "role=analyst", "role=manager", "role=sub", "position=coach", "position=sub", "position=manager")):
                continue
            if pname and pname.upper() != "TBD" and pname not in players:
                players.append(pname)
            if len(players) == 3:
                return players
        if players:
            return players
    return []


def classify_tier(title: str, info: dict[str, str]) -> str:
    ev_type = (info.get("type") or "").lower()
    t = title.lower()
    if ev_type == "online":
        if "championship" in t:
            return "线上总决赛"
        return "线上季后赛"
    if "championship" in t:
        return "冠军赛"
    if "open" in t:
        return "公开赛"
    if "invitational" in t or "x games" in t:
        return "邀请赛"
    return "季后赛"


def format_date(sdate: str, edate: str) -> str:
    if not sdate:
        return ""
    if not edate or edate == sdate:
        return sdate
    if sdate[:4] == edate[:4]:
        return f"{sdate} – {edate[5:]}"
    return f"{sdate} – {edate}"


def slugify_id(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")


def normalize_team_name(name: str) -> str:
    """Title-case legacy all-lowercase team keys nicely without breaking acronyms."""
    low = name.strip().lower()
    exact = {
        "team solomid": "TSM",
        "tsm": "TSM",
        "nrg": "NRG",
        "nrg esports": "NRG",
        "furia esports": "FURIA Esports",
        "darkzero esports": "DarkZero Esports",
        "spacestation gaming": "Spacestation Gaming",
        "counter logic gaming": "Counter Logic Gaming",
        "natus vincere": "Natus Vincere",
        "blackbird ventus": "BlackBird Ventus",
        "fennel korea": "FENNEL Korea",
        "scarz europe": "SCARZ Europe",
        "reignite": "Reignite",
        "reject": "REJECT",
    }
    if low in exact:
        return exact[low]
    if name == name.lower() and len(name) > 4:
        return " ".join(w.upper() if w in ("tsm", "nrg", "gmt", "exo", "aym", "clg", "k1ck", "g2", "vp", "rrq") else w.capitalize() for w in name.split())
    return name


def parse_event(title: str, wikitext: str) -> dict | None:
    info = parse_infobox(wikitext)
    if not info:
        return None
    sdate = info.get("sdate") or info.get("date") or ""
    edate = info.get("edate") or sdate
    year_m = re.match(r"(\d{4})", sdate or edate)
    if not year_m:
        # fallback to title
        year_m = re.search(r"(20\d{2})", title)
    if not year_m:
        return None
    year = int(year_m.group(1))
    ov = MANUAL_OVERRIDES.get(title, {})

    city = clean_wiki_text(info.get("city") or "")
    country = clean_wiki_text(info.get("country") or "")
    country_zh = COUNTRY_ZH.get(country, country)
    if ov.get("location"):
        location = ov["location"]
    elif city and country_zh:
        location = f"{country_zh} · {city}"
    else:
        location = country_zh or city or ("线上（分赛区）" if (info.get("type") or "").lower() == "online" else "")

    prize = format_prize(info.get("prizepoolusd") or "")
    raw_standings = extract_team_prize_pool(wikitext)
    pts_map: dict[int, str] = ov.get("points") or {}
    champ_name = normalize_team_name(raw_standings[0]["team"]) if raw_standings else ""
    roster = ov.get("roster") or (extract_team_roster(wikitext, raw_standings[0]["team"]) if raw_standings else [])
    mvp = ov.get("mvp") or extract_mvp(wikitext)

    standings = []
    for row in raw_standings:
        r = row["rank"]
        team = normalize_team_name(row["team"])
        detail_parts = []
        if r in pts_map:
            detail_parts.append(pts_map[r])
        if row["prize"]:
            detail_parts.append(row["prize"])
        item = {"rank": r, "team": team, "detail": " · ".join(detail_parts) or f"第 {r} 名"}
        if r == 1 and roster:
            item["roster"] = roster
        standings.append(item)

    today = datetime.date.today().isoformat()
    status = "upcoming" if (sdate and sdate > today) or not standings else "completed"
    display_title = ov.get("title") or clean_wiki_text(info.get("name") or title).replace("Apex Legends Global Series: ", "ALGS ").replace("ALGS: ", "ALGS ")
    url = f"https://liquipedia.net/apexlegends/{urllib.parse.quote(title.replace(' ', '_'), safe='/()')}"

    ev = {
        "id": slugify_id(title),
        "year": year,
        "tier": classify_tier(title, info),
        "title": display_title,
        "date": format_date(sdate, edate),
        "sortDate": sdate or f"{year}-01-01",
        "location": location,
        "prize": prize or "待公布",
        "status": status,
        "url": url,
        "standings": standings,
    }
    if mvp:
        ev["mvp"] = {"player": mvp["player"], "team": normalize_team_name(mvp["team"]) if mvp.get("team") else champ_name}
    if ov.get("note"):
        ev["note"] = ov["note"]
    elif status == "upcoming":
        ev["note"] = "赛事尚未开赛，赛果将在 Liquipedia 更新后自动同步。"
    return ev


def main() -> int:
    assert_legacy_liquipedia_sync_allowed()
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    titles = discover_future_titles(CURATED_TITLES)
    print(f"Fetching {len(titles)} ALGS tournament pages from Liquipedia...")

    events: list[dict] = []
    batch_size = 12
    for i in range(0, len(titles), batch_size):
        if i > 0:
            time.sleep(2.3)
        chunk = titles[i : i + batch_size]
        try:
            data = api_query({
                "action": "query",
                "titles": "|".join(chunk),
                "prop": "revisions",
                "rvprop": "content",
                "rvslots": "main",
                "redirects": "1",
            })
        except Exception as exc:
            print(f"[WARN] Batch {i} failed: {exc}", file=sys.stderr)
            continue
        pages = (data.get("query") or {}).get("pages") or {}
        for page in pages.values():
            if "missing" in page or "revisions" not in page:
                print(f"[SKIP] Missing: {page.get('title')}", file=sys.stderr)
                continue
            revs = page["revisions"]
            wikitext = revs[0].get("slots", {}).get("main", {}).get("*", "")
            t = page.get("title", "")
            ev = parse_event(t, wikitext)
            if ev:
                events.append(ev)
                print(f"  [OK] {ev['year']} {ev['tier']:5s} {ev['title']} (teams={len(ev['standings'])}, roster={ev['standings'][0].get('roster') if ev['standings'] else []}, mvp={ev.get('mvp')})")

    if not events:
        print("Error: no events fetched; keeping existing file untouched.", file=sys.stderr)
        return 1

    events.sort(key=lambda e: e["sortDate"], reverse=True)
    years = sorted({e["year"] for e in events}, reverse=True)
    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "updatedAt": now.strftime("%Y-%m-%d"),
        "source": "Liquipedia (CC-BY-SA 3.0)",
        "years": years,
        "events": events,
    }

    if args.dry_run:
        print(f"[DRY-RUN] Would write {len(events)} events across years {years}")
        return 0

    prev = json.loads(OUT_PATH.read_text(encoding="utf-8")) if OUT_PATH.exists() else None
    if prev and prev.get("events") == events:
        print("[OK] No changes detected in ALGS majors.")
        return 0

    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[UPDATED] {OUT_PATH} ({len(events)} events, years={years})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
