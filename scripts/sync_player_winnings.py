#!/usr/bin/env python3
"""Sync exact Liquipedia Approx. Total Winnings (USD) via polite API queries.

Uses `action=expandtemplates` with `{{#invoke:Earnings|calculateForPlayer|player=...}}`,
respecting Liquipedia API Terms:
- Custom User-Agent header with repo URL & contact
- Gzip compression
- >= 2.2s between requests
- Batched calls (40 players per request)

Updates:
- presets/players.json (curated players with links.liquipedia)
- presets/liquipedia_players.json (bio.approxTotalWinnings)
- presets/wiki_catalog.json (bio.approxTotalWinnings)
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLAYERS_PATH = ROOT / "presets" / "players.json"
LP_PLAYERS_PATH = ROOT / "presets" / "liquipedia_players.json"
WIKI_CATALOG_PATH = ROOT / "presets" / "wiki_catalog.json"

API_BASE = "https://liquipedia.net/apexlegends/api.php"
USER_AGENT = (
    "XiaoShuiGuaiLab/0.1 (open-source Apex config helper; "
    "https://github.com/KagurazakaLynnVision/A3phyx1a; A3phyx1a@gmail.com)"
)
BATCH_SIZE = 40
REQUEST_INTERVAL_SEC = 2.2

_last_req_ts = 0.0


def lp_expand(text: str) -> str:
    global _last_req_ts
    wait = REQUEST_INTERVAL_SEC - (time.monotonic() - _last_req_ts)
    if wait > 0:
        time.sleep(wait)
    params = {
        "action": "expandtemplates",
        "title": "Main Page",
        "text": text,
        "prop": "wikitext",
        "format": "json",
    }
    url = API_BASE + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
    )
    _last_req_ts = time.monotonic()
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        data = json.loads(raw.decode("utf-8"))
    return str(data.get("expandtemplates", {}).get("wikitext", ""))


def format_usd(raw_val: str) -> str | None:
    s = raw_val.strip().replace(",", "")
    if not s or not s.replace(".", "", 1).isdigit():
        return None
    val = int(round(float(s)))
    if val <= 0:
        return None
    return f"${val:,}"


def sanitize_title(title: str) -> str:
    # Avoid template-breaking characters inside {{#invoke:...}}
    return title.replace("|", "").replace("{", "").replace("}", "").replace("\n", " ").strip()


def fetch_winnings_map(titles: list[str]) -> dict[str, str]:
    clean_unique = []
    seen = set()
    for t in titles:
        st = sanitize_title(urllib.parse.unquote(t))
        if not st:
            continue
        k = st.lower()
        if k in seen:
            continue
        seen.add(k)
        clean_unique.append(st)

    result: dict[str, str] = {}
    total_batches = (len(clean_unique) + BATCH_SIZE - 1) // BATCH_SIZE
    for bi in range(total_batches):
        chunk = clean_unique[bi * BATCH_SIZE : (bi + 1) * BATCH_SIZE]
        expr = "\n".join(
            f"__K{i}__={{{{#invoke:Earnings|calculateForPlayer|player={t}}}}}"
            for i, t in enumerate(chunk)
        )
        try:
            out = lp_expand(expr)
        except Exception as exc:
            print(f"[WARN] Batch {bi + 1}/{total_batches} failed: {exc}", file=sys.stderr)
            continue
        matched = 0
        for line in out.splitlines():
            if not line.startswith("__K") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            idx_str = key.removeprefix("__K").removesuffix("__")
            if not idx_str.isdigit():
                continue
            idx = int(idx_str)
            if 0 <= idx < len(chunk):
                formatted = format_usd(val)
                if formatted:
                    result[chunk[idx].lower()] = formatted
                    matched += 1
        print(
            f"[{bi + 1}/{total_batches}] queried {len(chunk)} titles -> {matched} with >$0 winnings",
            flush=True,
        )
    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--curated-only", action="store_true", help="Only sync presets/players.json")
    ap.add_argument("--limit", type=int, default=0, help="Limit total unique wiki titles (0 = all)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    curated_data = json.loads(PLAYERS_PATH.read_text(encoding="utf-8"))
    curated_list = curated_data["players"] if isinstance(curated_data, dict) else curated_data
    lp_data = None
    lp_list = []
    wiki_list = []

    titles: list[str] = []
    for p in curated_list:
        lq = (p.get("links") or {}).get("liquipedia") or ""
        if lq:
            titles.append(lq.rstrip("/").split("/")[-1].replace("_", " "))

    if not args.curated_only:
        if LP_PLAYERS_PATH.exists():
            lp_data = json.loads(LP_PLAYERS_PATH.read_text(encoding="utf-8"))
            lp_list = lp_data.get("players") or []
            for p in lp_list:
                wt = p.get("wikiTitle") or p.get("name") or ""
                if wt:
                    titles.append(str(wt).replace("_", " "))
        if WIKI_CATALOG_PATH.exists():
            wiki_list = json.loads(WIKI_CATALOG_PATH.read_text(encoding="utf-8"))
            for p in wiki_list:
                wt = p.get("wikiTitle") or p.get("name") or ""
                if wt:
                    titles.append(str(wt).replace("_", " "))

    if args.limit > 0:
        dedup = []
        seen = set()
        for t in titles:
            k = t.strip().lower()
            if k and k not in seen:
                seen.add(k)
                dedup.append(t)
        titles = dedup[: args.limit]

    wmap = fetch_winnings_map(titles)
    print(f"Resolved {len(wmap)} players with >$0 Liquipedia winnings.")

    if args.dry_run:
        return 0

    c_upd = 0
    for p in curated_list:
        lq = (p.get("links") or {}).get("liquipedia") or ""
        if not lq:
            continue
        t = urllib.parse.unquote(lq.rstrip("/").split("/")[-1]).replace("_", " ").lower()
        w = wmap.get(t)
        if w:
            bio = p.setdefault("bio", {})
            if bio.get("approxTotalWinnings") != w:
                bio["approxTotalWinnings"] = w
                c_upd += 1
    if c_upd:
        PLAYERS_PATH.write_text(json.dumps(curated_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"presets/players.json updated: {c_upd}")

    if not args.curated_only and lp_data is not None:
        l_upd = 0
        for p in lp_list:
            wt = str(p.get("wikiTitle") or p.get("name") or "").replace("_", " ").lower()
            w = wmap.get(wt)
            if w:
                bio = p.setdefault("bio", {})
                if bio.get("approxTotalWinnings") != w:
                    bio["approxTotalWinnings"] = w
                    l_upd += 1
        if l_upd:
            LP_PLAYERS_PATH.write_text(json.dumps(lp_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"presets/liquipedia_players.json updated: {l_upd}")

    if not args.curated_only and wiki_list:
        w_upd = 0
        for p in wiki_list:
            wt = str(p.get("wikiTitle") or p.get("name") or "").replace("_", " ").lower()
            w = wmap.get(wt)
            if w:
                bio = p.setdefault("bio", {})
                if bio.get("approxTotalWinnings") != w:
                    bio["approxTotalWinnings"] = w
                    w_upd += 1
        if w_upd:
            # Keep compact formatting matching existing wiki_catalog.json
            WIKI_CATALOG_PATH.write_text(json.dumps(wiki_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"presets/wiki_catalog.json updated: {w_upd}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
