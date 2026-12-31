#!/usr/bin/env python3
"""Fetch Apex Legends pro player mouse settings & ALL hardware peripherals from Liquipedia.

Respects Liquipedia API Terms:
- Custom User-Agent header with repo URL & project contact
- Gzip compression
- Rate limiting: >= 2.2s between requests, >= 31s between action=parse requests
- Minimal batched requests (50 titles per query)
- Output preserves CC-BY-SA 3.0 attribution and per-player source URL & update date.
"""

from __future__ import annotations

import argparse
import datetime
import gzip
import html
import http.client
import json
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from email.utils import parsedate_to_datetime
from pathlib import Path

API_BASE = "https://liquipedia.net/apexlegends/api.php"
USER_AGENT = (
    "XiaoShuiGuaiLab/0.1 (open-source Apex config helper; "
    "https://github.com/KagurazakaLynnVision/A3phyx1a; A3phyx1a@gmail.com)"
)
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "presets" / "liquipedia_players.json"
BATCH_SIZE = 50
MAX_REVISION_CONTINUATIONS = 50
QUERY_INTERVAL_SEC = 2.2
PARSE_INTERVAL_SEC = 31.0

# Fail-closed gate: legacy Liquipedia scraping is disabled pending official API approval.
LEGACY_LIQUIPEDIA_SYNC_DISABLED = True
LEGACY_LIQUIPEDIA_DISABLED_REASON = (
    "Legacy Liquipedia sync is disabled (fail-closed) pending official Liquipedia API "
    "approval and separate maintainer review."
)


def assert_legacy_liquipedia_sync_allowed() -> None:
    if LEGACY_LIQUIPEDIA_SYNC_DISABLED:
        raise RuntimeError(LEGACY_LIQUIPEDIA_DISABLED_REASON)

_last_request_ts = 0.0
_last_parse_ts = 0.0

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
    if key in {
        "taiwan",
        "taiwan, province of china",
        "roc",
        "chinese taipei",
        "tpe",
        "tw",
        "台湾",
        "台灣",
        "中国台北",
        "chinese taipei (中国台北)",
    }:
        return "Chinese Taipei"
    if key in {"hong kong", "hong kong, china", "hkg", "hk", "香港", "中国香港", "hong kong, china (中国香港)"}:
        return "Hong Kong, China"
    if key in {"macau", "macao", "macau, china", "macao, china", "mac", "mo", "澳门", "中国澳门", "macau, china (中国澳门)"}:
        return "Macau, China"
    return "" if key in {"xx", "non-representing", "未标注"} else country


def map_country_to_region(country: str) -> str:
    return COUNTRY_TO_REGION.get(country.strip(), "其他")


# Kept as a fallback seed in case of redirect titles not returned directly by embeddedin.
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


def _polite_wait(action: str) -> None:
    global _last_request_ts, _last_parse_ts
    deadline = _last_request_ts + QUERY_INTERVAL_SEC
    if action == "parse":
        deadline = max(deadline, _last_parse_ts + PARSE_INTERVAL_SEC)
    wait = deadline - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    _last_request_ts = time.monotonic()
    if action == "parse":
        _last_parse_ts = _last_request_ts


def _retry_delay(exc: Exception, attempt: int) -> float:
    delay = 10 * (attempt + 1)
    if not isinstance(exc, urllib.error.HTTPError) or not exc.headers:
        return delay
    value = exc.headers.get("Retry-After", "").strip()
    if not value:
        return delay
    try:
        seconds = int(value) if value.isdigit() else parsedate_to_datetime(value).timestamp() - time.time()
    except (ValueError, TypeError, OverflowError):
        return delay
    if seconds > 120:
        raise RuntimeError(f"HTTP {exc.code}: Retry-After {value} exceeds retry budget") from exc
    return max(delay, seconds)


def api_get(params: dict) -> dict:
    assert_legacy_liquipedia_sync_allowed()
    action = str(params.get("action", "query"))
    url = f"{API_BASE}?{urllib.parse.urlencode(params)}"
    for attempt in range(3):
        _polite_wait(action)
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Encoding": "gzip",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding", "").lower() == "gzip":
                    raw = gzip.decompress(raw)
                try:
                    data = json.loads(raw.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise ValueError(f"{action}: invalid JSON from Liquipedia") from exc
            if isinstance(data, dict) and ("error" in data or "errors" in data):
                raise RuntimeError(f"{action}: Liquipedia API error: {data.get('error', data.get('errors'))}")
            if not isinstance(data, dict) or not isinstance(data.get(action), dict):
                raise ValueError(f"{action}: invalid Liquipedia response")
            return data
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.IncompleteRead) as exc:
            if isinstance(exc, urllib.error.HTTPError) and exc.code not in (429, 500, 502, 503, 504):
                raise
            if attempt == 2:
                raise
            delay = _retry_delay(exc, attempt)
            print(f"[WARN] {action}: {exc}, retrying in {delay:g}s", file=sys.stderr)
            time.sleep(delay)


def revision_contents(fetch, titles: list[str], optional=()) -> dict[str, tuple[str, str]]:
    """Collect the entire revision batch before checking each requested title."""
    params = {
        "action": "query", "titles": "|".join(titles), "prop": "revisions",
        "rvprop": "content", "rvslots": "main", "redirects": "1", "format": "json",
    }
    aliases = {}
    pages = {}
    cursors = set()
    continuation = {}
    while True:
        data = fetch({**params, **continuation})
        query = data["query"]
        for key in ("normalized", "redirects"):
            for item in query.get(key, []):
                if aliases.setdefault(item["from"], item["to"]) != item["to"]:
                    raise ValueError(f"Conflicting redirects for {item['from']}")
        for page in query["pages"].values():
            title = page["title"]
            # Continued responses can repeat titles without their revisions.
            existing = pages.get(title)
            if existing and ("missing" in existing) != ("missing" in page):
                raise ValueError(f"Conflicting revision status for {title}")
            if not existing or not existing.get("revisions"):
                pages[title] = page
        if "continue" not in data:
            break
        cursor = data["continue"]
        if not isinstance(cursor, dict) or not all(
            isinstance(cursor.get(k), str) and cursor[k].strip() for k in ("rvcontinue", "continue")
        ):
            raise ValueError("Invalid revision continuation")
        if cursor["rvcontinue"] in cursors or len(cursors) >= MAX_REVISION_CONTINUATIONS:
            raise ValueError("Repeated or excessive revision continuation")
        cursors.add(cursor["rvcontinue"])
        continuation = {k: cursor[k] for k in ("rvcontinue", "continue")}

    contents = {}
    for requested in titles:
        title = requested
        seen = set()
        while title in aliases:
            if title in seen:
                raise ValueError(f"Redirect loop for {requested}")
            seen.add(title)
            title = aliases[title]
        page = pages.get(title)
        if page and "missing" in page and requested in optional:
            continue  # Featured titles can be stale.
        if not page or not page.get("revisions"):
            raise ValueError(f"Missing revision for {requested}")
        content = page["revisions"][0]["slots"]["main"]["*"]
        if not isinstance(content, str) or not content.strip():
            raise ValueError(f"Empty revision for {requested}")
        contents[requested] = (title, content)
    return contents


@contextmanager
def staged_snapshot(path: Path, payload, *, compact=False):
    """Keep a complete, closed JSON file alongside its destination until publication."""
    options = {"separators": (",", ":")} if compact else {"indent": 2}
    text = json.dumps(payload, ensure_ascii=False, **options) + ("" if compact else "\n")
    tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    temp_path = Path(tmp.name)
    try:
        with tmp:
            tmp.write(text)
        temp_path.chmod(path.stat().st_mode if path.exists() else 0o644)
        yield temp_path
    finally:
        temp_path.unlink(missing_ok=True)


def write_snapshot(path: Path, payload, *, compact=False) -> None:
    with staged_snapshot(path, payload, compact=compact) as temp_path:
        temp_path.replace(path)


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


def strip_wiki_markup(text: str) -> str:
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S | re.I)
    text = re.sub(r"<ref[^/>]*/>", "", text, flags=re.I)
    text = re.sub(r"\[https?://[^\s\]]+\s*([^\]]*)\]", r"\1", text)
    text = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    return text.strip()


def parse_mouse_table(html_text: str) -> list[dict]:
    rows = re.findall(r"<tr[^>]*>.*?</tr>", html_text, re.S)
    players: list[dict] = []
    seen = set()

    for row in rows:
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        if len(cells) < 11:
            continue

        m_country = re.search(r'<span class="flag"><a[^>]*title="([^"]+)"', cells[0])
        country = normalize_country(html.unescape(m_country.group(1))) if m_country else ""
        region = map_country_to_region(country)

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
    # Clean refs & wikilinks BEFORE splitting on '|' so [[Target|Label]] does not break parsing.
    body = strip_wiki_markup(m.group(1))
    fields: dict[str, str] = {}
    for chunk in body.split("|"):
        if "=" not in chunk:
            continue
        k, v = chunk.split("=", 1)
        k = k.strip().lower()
        v = re.sub(r"\s+", " ", v).strip()
        if v in ("–", "-", "—", "?", "N/A"):
            v = ""
        fields[k] = v

    def join_bm(prefix: str) -> str:
        b = fields.get(f"{prefix}-brand", "").strip()
        mdl = fields.get(f"{prefix}-model", "").strip()
        desc = fields.get(f"{prefix}-desc", "").strip()
        if b and mdl and mdl.lower().startswith(b.lower() + " "):
            base = mdl
        else:
            base = f"{b} {mdl}".strip()
        if base and desc:
            return f"{base} ({desc})"
        return base or desc

    w, h = fields.get("w", ""), fields.get("h", "")
    res = f"{w}×{h}" if w and h else ""

    hw = {
        "hardwareUpdated": normalize_date(fields.get("date", "")),
        "mouse": join_bm("mouse"),
        "mousepad": join_bm("pad"),
        "keyboard": join_bm("keyboard"),
        "monitor": join_bm("monitor"),
        "headset": join_bm("headset"),
        "controller": join_bm("controller"),
        "resolution": res,
    }
    if not any(hw[k] for k in ("mouse", "mousepad", "keyboard", "monitor", "headset", "controller", "resolution")):
        return None
    return hw


def list_titles(fetch, params: dict, cursor: str):
    """Validate each listing before advancing the MediaWiki continuation."""
    key = params["list"]
    seen = set()
    while True:
        data = fetch(params)
        rows = data["query"][key]
        if not isinstance(rows, list) or not rows:
            raise ValueError(f"Empty or malformed {key} listing")
        for row in rows:
            title = row["title"].strip()
            if not title:
                raise ValueError(f"Empty title in {key}")
            yield title
        if "continue" not in data:
            break
        continuation = data["continue"]
        token = continuation[cursor]
        if not isinstance(token, str) or not token or token in seen:
            raise ValueError(f"Invalid {key} pagination")
        seen.add(token)
        params = {**params, cursor: token}
        if "continue" in continuation:
            params["continue"] = continuation["continue"]


def fetch_hardware_table_titles(max_pages: int = 0) -> list[str]:
    titles: list[str] = []
    seen: set[str] = set()
    params = {
        "action": "query",
        "list": "embeddedin",
        "eititle": "Template:Hardware table",
        "einamespace": "0",
        "eilimit": "500",
        "format": "json",
    }
    for t in list_titles(api_get, params, "eicontinue"):
        if t.lower() not in seen:
            seen.add(t.lower())
            titles.append(t)
        if max_pages > 0 and len(titles) >= max_pages:
            return titles

    # Ensure featured players are always included even if redirected.
    for t in FEATURED_HARDWARE_TITLES:
        if t.lower() not in seen:
            seen.add(t.lower())
            titles.append(t)

    return titles[:max_pages] if max_pages > 0 else titles


def parse_infobox_meta(wikitext: str) -> dict:
    """Extract lightweight status/born/input/team/country fields from Infobox player."""
    def grab(pattern: str) -> str:
        m = re.search(pattern, wikitext, re.I)
        if not m:
            return ""
        val = re.sub(r"\s+", " ", strip_wiki_markup(m.group(1))).strip()
        return "" if val in ("–", "-", "—", "?", "N/A") else val

    status = grab(r"\|\s*status\s*=\s*([^\n|]+)")
    born = grab(r"\|\s*birth_date\s*=\s*([^\n|]+)")
    # Normalize {{Birth date and age|YYYY|MM|DD}} if unstripped
    if not born or "birth date" in born.lower():
        m_b = re.search(r"birth date(?: and age)?\|(\d{4})\|(\d{1,2})\|(\d{1,2})", wikitext, re.I)
        born = f"{int(m_b.group(1)):04d}-{int(m_b.group(2)):02d}-{int(m_b.group(3)):02d}" if m_b else ""
    inp = grab(r"\|\s*input\s*=\s*([^\n|]+)")
    team = grab(r"\|\s*team\s*=\s*([^\n|]+)")
    country = normalize_country(grab(r"\|\s*country\s*=\s*([^\n|]+)"))
    return {
        "status": status,
        "born": born,
        "input": inp,
        "team": team,
        "country": country,
    }


def title_key(title: str) -> str:
    return title.replace("_", " ").strip().lower()


def enrich_hardware(players: list[dict], titles: list[str], prev_by_title: dict[str, dict]) -> int:
    redirects = {}
    enriched = set()
    hardware = {}
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime("%Y-%m-%d")

    total_batches = (len(titles) + BATCH_SIZE - 1) // BATCH_SIZE
    for i in range(0, len(titles), BATCH_SIZE):
        batch = titles[i : i + BATCH_SIZE]
        batch_idx = i // BATCH_SIZE + 1
        print(f"  Batch {batch_idx}/{total_batches} ({len(batch)} pages)...")
        pages = revision_contents(api_get, batch, FEATURED_HARDWARE_TITLES)
        for requested, (title, content) in pages.items():
            key = title_key(title)
            alias = title_key(requested)
            if alias != key:
                redirects[alias] = key
            if key in hardware:
                continue
            is_player = re.search(r"\{\{\s*Infobox\s+player\b", content, re.I)
            hw = parse_hardware_template(content) if is_player else None
            hardware[key] = (title, hw, parse_infobox_meta(content) if hw else None)

    # Redirects can arrive in later batches. Prefer a previously published
    # mouse row, then the first row in source order (main before Others).
    redirected = set(redirects.values())
    by_title = {}
    duplicates = set()
    for player in players:
        alias = title_key(player["wikiTitle"])
        key = redirects.get(alias, alias)
        current = by_title.get(key)
        if current and key in redirected:
            if alias not in prev_by_title or title_key(current["wikiTitle"]) in prev_by_title:
                duplicates.add(player["name"].lower())
                continue
            duplicates.add(current["name"].lower())
        by_title[key] = player
    if duplicates:
        players[:] = [p for p in players if p["name"].lower() not in duplicates]
    by_name = {p["name"].lower(): p for p in players}
    for alias, key in redirects.items():
        if alias in prev_by_title:
            prev_by_title.setdefault(key, prev_by_title[alias])

    for key, (title, hw, meta) in hardware.items():
        target = by_title.get(key) or by_name.get(key)
        target_key = title_key(target["wikiTitle"]) if target else key
        prev_row = prev_by_title.get(target_key) or prev_by_title.get(key)
        if prev_row:
            # A mouse row may still use the redirect while the last sync used its target.
            prev_by_title.setdefault(target_key, prev_row)
            old = prev_row.get("peripherals") or {}
            missing = [k for k in ("keyboard", "monitor", "headset", "controller", "resolution")
                       if old.get(k) and not (hw or {}).get(k)]
            if missing or (not hw and prev_row.get("hasFullHardware")):
                raise ValueError(f"Could not parse previous hardware source for {title}: {missing}")
        if not hw:
            continue

        w_country = meta["country"]
        w_team = meta["team"]

        if target is None:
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

        per = target["peripherals"]
        if not target.get("country") and w_country:
            target["country"] = w_country
            target["region"] = map_country_to_region(w_country)
        if not target.get("team") and w_team:
            target["team"] = w_team
        for key in ("mouse", "mousepad", "keyboard", "monitor", "headset", "controller", "resolution"):
            if hw.get(key):
                per[key] = hw[key]
        # Attach live Infobox bio metadata (status/born/input)
        bio_extra: dict[str, str] = {}
        for bk in ("status", "born", "input"):
            if meta.get(bk):
                bio_extra[bk] = meta[bk]
        if bio_extra:
            target["bio"] = {**(target.get("bio") or {}), **bio_extra}
        # Preserve & append gearHistory whenever a peripheral changes from previous sync.
        history = list((prev_row or {}).get("gearHistory") or [])
        if prev_row:
            prev_per = prev_row.get("peripherals") or {}
            for field in ("mouse", "mousepad", "keyboard", "monitor", "headset", "controller", "resolution"):
                old_v = str(prev_per.get(field) or "").strip()
                new_v = str(per.get(field) or "").strip()
                if old_v and new_v and old_v.lower() != new_v.lower():
                    entry = {"date": hw.get("hardwareUpdated") or today, "field": field, "from": old_v, "to": new_v}
                    if not any(h.get("field") == field and h.get("to") == new_v and h.get("from") == old_v for h in history):
                        history.insert(0, entry)
        if history:
            target["gearHistory"] = history[:20]
        target["hardwareUpdated"] = hw["hardwareUpdated"]
        enriched.add(target_key)

    # A nonempty discovery may still omit a known player. Keep the dated
    # hardware snapshot for that exact title without overwriting fresh mouse data.
    for player in players:
        key = title_key(player["wikiTitle"])
        previous = prev_by_title.get(key)
        per = player["peripherals"]
        if key not in enriched and previous:
            for field, value in (previous.get("peripherals") or {}).items():
                if value and not per.get(field):
                    per[field] = value
            for field in ("hardwareUpdated", "gearHistory"):
                if previous.get(field):
                    player[field] = previous[field]
        player["hasFullHardware"] = bool(per["keyboard"] or per["monitor"] or per["headset"] or per["controller"])
        player["lastUpdated"] = max(player.get("lastUpdated") or "", player.get("hardwareUpdated") or "")

    return len(enriched)


def main() -> int:
    assert_legacy_liquipedia_sync_allowed()
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-hw-pages", type=int, default=0, help="Limit hardware table pages (0 = fetch all)")
    ap.add_argument("--skip-others", action="store_true", help="Skip List_of_player_mouse_settings/Others")
    ap.add_argument("--dry-run", action="store_true", help="Print summary without writing JSON")
    args = ap.parse_args()

    players = []
    seen_ids = set()
    for suffix in ([""] if args.skip_others else ["", "/Others"]):
        page = "List_of_player_mouse_settings" + suffix
        print(f"Fetching Liquipedia {page}...")
        res = api_get({"action": "parse", "page": page, "prop": "text", "format": "json"})
        rows = parse_mouse_table(res["parse"]["text"]["*"])
        if not rows:
            raise ValueError(f"No mouse-settings entries parsed from {page}")
        for player in rows:
            key = player["name"].lower()
            if key not in seen_ids:
                seen_ids.add(key)
                players.append(player)
        print(f"Parsed {len(rows)} mouse-settings entries from {page}.")

    print("Discovering ALL player pages with Template:Hardware table...")
    hw_titles = fetch_hardware_table_titles(max_pages=args.max_hw_pages)
    print(f"Found {len(hw_titles)} candidate Hardware table pages.")

    prev_by_title: dict[str, dict] = {}
    if OUTPUT_PATH.exists():
        old_data = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        prev_by_title = {title_key(row["wikiTitle"]): row for row in old_data["players"]}

    print("Enriching players with full Hardware table peripherals...")
    enriched = enrich_hardware(players, hw_titles, prev_by_title)
    print(f"Enriched {enriched} player pages with hardware data.")

    if not enriched:
        raise ValueError("No hardware data parsed")
    # Preserve winnings until the subsequent sync confirms a new amount.
    for player in players:
        previous = prev_by_title.get(title_key(player["wikiTitle"]), {})
        winnings = (previous.get("bio") or {}).get("approxTotalWinnings")
        if winnings:
            player.setdefault("bio", {})["approxTotalWinnings"] = winnings

    players.sort(
        key=lambda p: (
            p.get("lastUpdated") or "0000-00-00",
            1 if p.get("hasFullHardware") else 0,
            p["name"].lower(),
        ),
        reverse=True,
    )

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    full_hw_total = sum(1 for p in players if p.get("hasFullHardware"))
    payload = {
        "source": "Liquipedia Apex Legends",
        "license": "CC-BY-SA 3.0",
        "sourceUrl": "https://liquipedia.net/apexlegends/List_of_player_mouse_settings",
        "fetchedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "total": len(players),
        "enrichedHardwareCount": full_hw_total,
        "players": players,
    }
    if args.dry_run:
        print(f"[DRY-RUN] Total={len(players)}, hasFullHardware={full_hw_total}, enrichedPages={enriched}")
        return 0

    write_snapshot(OUTPUT_PATH, payload)
    print(f"Wrote {OUTPUT_PATH} ({len(players)} players, {full_hw_total} with full hardware).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
