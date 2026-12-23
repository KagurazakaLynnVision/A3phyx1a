#!/usr/bin/env python3
"""Fetch Apex Legends pro player mouse settings & hardware peripherals from Liquipedia.

Respects Liquipedia API Terms:
- Custom User-Agent header
- Gzip compression
- Minimal batched requests (2 calls total per run)
- Output preserves CC-BY-SA attribution and per-player source URL & update date.
"""

from __future__ import annotations

import datetime
import gzip
import html
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

API_BASE = "https://liquipedia.net/apexlegends/api.php"
USER_AGENT = "ApexStudio/0.1 (open-source Apex config helper; https://github.com/apexstudio)"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "presets" / "liquipedia_players.json"

COUNTRY_TO_REGION = {
    # NA
    "United States": "NA",
    "Canada": "NA",
    "Mexico": "NA",
    # APAC-N
    "Japan": "APAC-N",
    "South Korea": "APAC-N",
    # APAC-S
    "China": "APAC-S",
    "Chinese Taipei": "APAC-S",
    "Macau, China": "APAC-S",
    "Hong Kong, China": "APAC-S",
    "Australia": "APAC-S",
    "New Zealand": "APAC-S",
    "Thailand": "APAC-S",
    "Indonesia": "APAC-S",
    "Malaysia": "APAC-S",
    "Singapore": "APAC-S",
    "Philippines": "APAC-S",
    "Vietnam": "APAC-S",
    "India": "APAC-S",
    # SA
    "Brazil": "SA",
    "Argentina": "SA",
    "Chile": "SA",
    "Peru": "SA",
    "Colombia": "SA",
    "Uruguay": "SA",
    "Venezuela": "SA",
    "Ecuador": "SA",
    # EMEA
    "United Kingdom": "EMEA",
    "Germany": "EMEA",
    "France": "EMEA",
    "Sweden": "EMEA",
    "Denmark": "EMEA",
    "Finland": "EMEA",
    "Norway": "EMEA",
    "Russia": "EMEA",
    "Ukraine": "EMEA",
    "Poland": "EMEA",
    "Netherlands": "EMEA",
    "Belgium": "EMEA",
    "Spain": "EMEA",
    "Italy": "EMEA",
    "Portugal": "EMEA",
    "Switzerland": "EMEA",
    "Austria": "EMEA",
    "Czechia": "EMEA",
    "Czech Republic": "EMEA",
    "Slovakia": "EMEA",
    "Hungary": "EMEA",
    "Romania": "EMEA",
    "Bulgaria": "EMEA",
    "Greece": "EMEA",
    "Turkey": "EMEA",
    "Israel": "EMEA",
    "South Africa": "EMEA",
    "Saudi Arabia": "EMEA",
    "United Arab Emirates": "EMEA",
    "Kazakhstan": "EMEA",
    "Belarus": "EMEA",
    "Latvia": "EMEA",
    "Lithuania": "EMEA",
    "Estonia": "EMEA",
    "Ireland": "EMEA",
    "Serbia": "EMEA",
    "Croatia": "EMEA",
    "Slovenia": "EMEA",
    "Bosnia and Herzegovina": "EMEA",
    "Iceland": "EMEA",
    "Morocco": "EMEA",
    "Egypt": "EMEA",
}


def normalize_country(raw: str) -> str:
    country = raw.strip()
    key = re.sub(r"\s*,\s*", ", ", " ".join(country.casefold().split()))
    if key in {"taiwan", "taiwan, province of china", "roc", "chinese taipei", "tpe",
               "tw", "台湾", "台灣", "中国台北", "chinese taipei (中国台北)"}:
        return "Chinese Taipei"
    if key in {"hong kong", "hong kong, china", "hkg", "hk", "香港", "中国香港", "hong kong, china (中国香港)"}:
        return "Hong Kong, China"
    if key in {"macau", "macao", "macau, china", "macao, china", "mac", "mo", "澳门", "中国澳门", "macau, china (中国澳门)"}:
        return "Macau, China"
    return "" if key in {"xx", "non-representing", "未标注"} else country


def map_country_to_region(country: str) -> str:
    return COUNTRY_TO_REGION.get(country.strip(), "其他")

FEATURED_HARDWARE_TITLES = [
    "ImperialHal",
    "Zer0",
    "YukaF",
    "HisWattson",
    "iiTzTimmy",
    "Mande",
    "Hakis",
    "Reps",
    "Albralelie",
    "Sweetdreams",
    "Ras",
    "Selly",
    "rpr",
    "Verhulst",
    "Genburten",
    "Koyful",
    "Gild",
    "Fuhhnq",
    "Xynew",
    "Wxltzy",
    "Effect",
    "Kswinniie",
    "Uxako",
    "Gnaske",
    "HardEcki",
    "9impulse",
    "Taskmaster",
    "Obly",
    "KaronPe",
    "SangJoon",
    "Meltstera",
    "Ftyan",
    "4rufa",
    "Lykq",
    "Roieee",
    "3Mz",
    "Pite",
    "Faide",
]


def api_get(params: dict) -> dict:
    url = f"{API_BASE}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept-Encoding": "gzip",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def strip_tags(val: str) -> str:
    txt = re.sub(r"<[^>]+>", "", val)
    txt = html.unescape(txt).replace("\xa0", " ").strip()
    if txt in ("–", "-", "—", "?", "N/A"):
        return ""
    return re.sub(r"\s+", " ", txt)


def normalize_date(s: str) -> str:
    s = s.strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return s


def parse_mouse_table(html_text: str) -> list[dict]:
    rows = re.findall(r"<tr[^>]*>.*?</tr>", html_text, re.S)
    players: list[dict] = []
    seen = set()

    for row in rows:
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        if len(cells) < 11:
            continue

        # Extract player country from flag link
        m_country = re.search(r'<span class="flag"><a[^>]*title="([^"]+)"', cells[0])
        country = normalize_country(html.unescape(m_country.group(1))) if m_country else ""
        region = map_country_to_region(country)

        # Extract player wiki href for exact title matching (skip Category: flag link)
        m_href = re.search(r'href="/apexlegends/(?!Category:)([^"#]+)"', cells[0])
        wiki_title = urllib.parse.unquote(m_href.group(1)).replace("_", " ") if m_href else ""
        wiki_url = f"https://liquipedia.net/apexlegends/{m_href.group(1)}" if m_href else ""

        name = strip_tags(cells[0])
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())

        team = strip_tags(cells[1])
        edpi = strip_tags(cells[2])
        dpi = strip_tags(cells[3])
        sens = strip_tags(cells[4])
        ads = strip_tags(cells[5])
        polling = strip_tags(cells[6])
        raw_input = strip_tags(cells[7])
        mouse = strip_tags(cells[8])
        mousepad = strip_tags(cells[9])
        last_updated = normalize_date(strip_tags(cells[10]))

        # Also attempt to grab team title from alt/title attribute if cell text is empty
        if not team:
            m_team = re.search(r'title="([^"]+)"', cells[1])
            if m_team:
                team = html.unescape(m_team.group(1)).strip()

        players.append(
            {
                "id": re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or name.lower(),
                "name": name,
                "wikiTitle": wiki_title or name,
                "team": team,
                "country": country,
                "region": region,
                "edpi": edpi,
                "dpi": dpi,
                "sensitivity": sens,
                "ads": ads,
                "pollingRate": polling,
                "rawInput": raw_input,
                "peripherals": {
                    "mouse": mouse,
                    "mousepad": mousepad,
                    "keyboard": "",
                    "monitor": "",
                    "headset": "",
                    "controller": "",
                    "resolution": "",
                },
                "hasFullHardware": False,
                "lastUpdated": last_updated,
                "hardwareUpdated": "",
                "sourceUrl": wiki_url or "https://liquipedia.net/apexlegends/List_of_player_mouse_settings",
            }
        )

    return players


def parse_hardware_template(wikitext: str) -> dict | None:
    m = re.search(r"\{\{\s*Hardware table\s*(.*?)\}\}", wikitext, re.S | re.I)
    if not m:
        return None
    body = m.group(1)
    fields: dict[str, str] = {}
    for line in body.split("|"):
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip().lower()
        v = re.sub(r"<!--.*?-->", "", v, flags=re.S).strip()
        # Clean wiki refs & links
        v = re.sub(r"<ref[^>]*>.*?</ref>", "", v, flags=re.S)
        v = re.sub(r"\[https?://[^\s\]]+\s*([^\]]*)\]", r"\1", v)
        fields[k] = v.strip()

    def join_bm(prefix: str) -> str:
        b = fields.get(f"{prefix}-brand", "").strip()
        mdl = fields.get(f"{prefix}-model", "").strip()
        return f"{b} {mdl}".strip()

    w, h = fields.get("w", ""), fields.get("h", "")
    res = f"{w}×{h}" if w and h else ""

    return {
        "hardwareUpdated": normalize_date(fields.get("date", "")),
        "mouse": join_bm("mouse"),
        "mousepad": join_bm("pad"),
        "keyboard": join_bm("keyboard"),
        "monitor": join_bm("monitor"),
        "headset": join_bm("headset"),
        "controller": join_bm("controller"),
        "resolution": res,
    }


def enrich_hardware(players: list[dict]) -> int:
    data = api_get(
        {
            "action": "query",
            "prop": "revisions",
            "rvprop": "content",
            "rvslots": "main",
            "redirects": "1",
            "format": "json",
            "titles": "|".join(FEATURED_HARDWARE_TITLES),
        }
    )
    pages = data.get("query", {}).get("pages", {})
    by_name = {p["name"].lower(): p for p in players}
    by_title = {p["wikiTitle"].lower(): p for p in players}
    enriched = 0

    for page in pages.values():
        title = page.get("title", "")
        revs = page.get("revisions") or []
        if not revs:
            continue
        content = revs[0].get("slots", {}).get("main", {}).get("*", "")
        hw = parse_hardware_template(content)
        if not hw:
            continue

        m_c = re.search(r"\|\s*country\s*=\s*([^\n|]+)", content, re.I)
        w_country = normalize_country(m_c.group(1)) if m_c else ""
        m_t = re.search(r"\|\s*team\s*=\s*([^\n|]+)", content, re.I)
        w_team = re.sub(r"\[\[([^\]|]+)(?:\|[^\]]*)?\]\]", r"\1", m_t.group(1).strip()) if m_t else ""

        target = by_title.get(title.lower()) or by_name.get(title.lower())
        if target is None:
            # Add featured controller/hardware-only pros (like ImperialHal / Genburten)
            target = {
                "id": re.sub(r"[^a-z0-9]+", "_", title.lower()).strip("_") or title.lower(),
                "name": title,
                "wikiTitle": title,
                "team": w_team,
                "country": w_country,
                "region": map_country_to_region(w_country),
                "edpi": "",
                "dpi": "",
                "sensitivity": "",
                "ads": "",
                "pollingRate": "",
                "rawInput": "",
                "peripherals": {
                    "mouse": "",
                    "mousepad": "",
                    "keyboard": "",
                    "monitor": "",
                    "headset": "",
                    "controller": "",
                    "resolution": "",
                },
                "hasFullHardware": False,
                "lastUpdated": hw["hardwareUpdated"],
                "hardwareUpdated": "",
                "sourceUrl": f"https://liquipedia.net/apexlegends/{urllib.parse.quote(title.replace(' ', '_'))}",
            }
            players.append(target)
            by_name[title.lower()] = target
            by_title[title.lower()] = target

        per = target["peripherals"]
        if not target.get("country") and w_country:
            target["country"] = w_country
            target["region"] = map_country_to_region(w_country)
        if not target.get("team") and w_team:
            target["team"] = w_team
        for key in ("mouse", "mousepad", "keyboard", "monitor", "headset", "controller", "resolution"):
            if hw.get(key):
                per[key] = hw[key]
        if hw.get("hardwareUpdated"):
            target["hardwareUpdated"] = hw["hardwareUpdated"]
            if hw["hardwareUpdated"] > (target.get("lastUpdated") or ""):
                target["lastUpdated"] = hw["hardwareUpdated"]
        target["hasFullHardware"] = bool(per["keyboard"] or per["monitor"] or per["headset"] or per["controller"])
        enriched += 1

    return enriched


def main() -> int:
    print("Fetching Liquipedia mouse settings list...")
    res = api_get(
        {
            "action": "parse",
            "page": "List_of_player_mouse_settings",
            "prop": "text",
            "format": "json",
        }
    )
    html_text = res.get("parse", {}).get("text", {}).get("*", "")
    if not html_text:
        print("Error: empty HTML from Liquipedia.", file=sys.stderr)
        return 1

    players = parse_mouse_table(html_text)
    print(f"Parsed {len(players)} mouse-settings entries.")

    print("Enriching featured players with full Hardware table peripherals...")
    enriched = enrich_hardware(players)
    print(f"Enriched {enriched} players with full hardware data.")

    # Sort by most recently updated first, keeping players with full hardware prioritized on ties
    players.sort(
        key=lambda p: (
            p.get("lastUpdated") or "0000-00-00",
            1 if p.get("hasFullHardware") else 0,
            p["name"].lower(),
        ),
        reverse=True,
    )

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "source": "Liquipedia Apex Legends",
        "license": "CC-BY-SA 3.0",
        "sourceUrl": "https://liquipedia.net/apexlegends/List_of_player_mouse_settings",
        "fetchedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "total": len(players),
        "enrichedHardwareCount": enriched,
        "players": players,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH} ({len(players)} players).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
