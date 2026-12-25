#!/usr/bin/env python3
"""Build an authoritative ALGS Challenger Circuit (CC) & PLQ roster index from Liquipedia.

Respects Liquipedia API Terms:
- Custom User-Agent header with repo URL & contact
- Gzip compression
- >= 2.2s between requests
- Uses `action=query` (`list=allpages` + batched `prop=revisions`, up to 50 pages/call)

Outputs:
- presets/cc_roster_index.json (lower-case player handle -> list of CC/PLQ entries)

Matching rule:
- Strict exact case-insensitive match against player `algsAliases`, `liquipedia` slug,
  and `bio.alternateIds` (no fuzzy guessing).
"""

from __future__ import annotations

import argparse
import datetime
import gzip
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "presets" / "cc_roster_index.json"
PLAYERS_PATH = ROOT / "presets" / "players.json"

API_BASE = "https://liquipedia.net/apexlegends/api.php"
USER_AGENT = (
    "XiaoShuiGuaiLab/0.1 (open-source Apex config helper; "
    "https://github.com/KagurazakaLynnVision/A3phyx1a; A3phyx1a@gmail.com)"
)
REQUEST_INTERVAL_SEC = 2.2
BATCH_SIZE = 40
YEARS = ("2026", "2025", "2024", "2023")

CC_PAGE_RE = re.compile(
    r"^Apex Legends Global Series/(202[3-6])/(Split [12])/Challenger Circuit (\d+)/"
    r"(APAC South|APAC North|Americas|North America|South America|EMEA)$"
)
PLQ_PAGE_RE = re.compile(
    r"^Apex Legends Global Series/(202[3-6])/(Split [12])/Pro League/Qualifiers/"
    r"(APAC South|APAC North|Americas|North America|South America|EMEA)$"
)

TEAMCARD_RE = re.compile(r"\{\{TeamCard\b(.*?)\n\}\}", re.S | re.I)
OPPONENT_HEAD_RE = re.compile(r"\{\{Opponent\|([^|\n}]+)", re.I)
PERSONS_HEAD_RE = re.compile(r"\|\s*players\s*=\s*\{\{Persons\b", re.I)
PERSON_RE = re.compile(r"\{\{Person\|([^|\n}]+)(?:\|[^}]*)?\}\}", re.I)

_last_req_ts = 0.0


def lp_query(params: dict[str, str]) -> dict:
    global _last_req_ts
    wait = REQUEST_INTERVAL_SEC - (time.monotonic() - _last_req_ts)
    if wait > 0:
        time.sleep(wait)
    url = API_BASE + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
    )
    _last_req_ts = time.monotonic()
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def list_cc_titles(years: tuple[str, ...]) -> list[str]:
    titles: list[str] = []
    for yr in years:
        cont: str | None = None
        while True:
            params = {
                "action": "query",
                "list": "allpages",
                "apprefix": f"Apex Legends Global Series/{yr}/",
                "aplimit": "500",
                "format": "json",
            }
            if cont:
                params["apcontinue"] = cont
            data = lp_query(params)
            for pg in data.get("query", {}).get("allpages", []):
                t = pg.get("title", "")
                if CC_PAGE_RE.match(t) or PLQ_PAGE_RE.match(t):
                    titles.append(t)
            nxt = data.get("continue", {}).get("apcontinue")
            if not nxt:
                break
            cont = nxt
    return sorted(set(titles))


def parse_kv(block: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in block.splitlines():
        line = line.strip()
        if not line.startswith("|") or "=" not in line:
            continue
        for part in line.split("|"):
            if "=" not in part:
                continue
            k, v = part.split("=", 1)
            out[k.strip().lower()] = v.strip()
    return out


def clean_handle(raw: str) -> str:
    s = re.sub(r"\[\[([^|\]]+\|)?([^\]]+)\]\]", r"\2", raw)
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    return s.strip()


def extract_balanced_block(text: str, start_idx: int) -> tuple[str, int]:
    """Return content inside {{ ... }} starting at `start_idx` (pointing at '{{')."""
    depth = 0
    i = start_idx
    n = len(text)
    while i < n - 1:
        two = text[i : i + 2]
        if two == "{{":
            depth += 1
            i += 2
            continue
        if two == "}}":
            depth -= 1
            i += 2
            if depth == 0:
                return text[start_idx + 2 : i - 2], i
            continue
        i += 1
    return text[start_idx + 2 :], n


def extract_rosters(title: str, wikitext: str) -> list[dict[str, str]]:
    m_cc = CC_PAGE_RE.match(title)
    m_plq = PLQ_PAGE_RE.match(title)
    if m_cc:
        yr, split, num, region = m_cc.groups()
        event_short = f"{yr} {split} CC #{num}"
        kind = "CC"
    elif m_plq:
        yr, split, region = m_plq.groups()
        event_short = f"{yr} {split} PLQ"
        kind = "PLQ"
    else:
        return []

    source_url = "https://liquipedia.net/apexlegends/" + urllib.parse.quote(title.replace(" ", "_"), safe="/:")
    records: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()

    def push(player: str, team: str, placement: str = "") -> None:
        pl = clean_handle(player)
        if not pl or len(pl) > 48 or "{" in pl or "}" in pl:
            return
        tm = clean_handle(team)
        key = (pl.lower(), tm.lower())
        if key in seen:
            return
        seen.add(key)
        rec: dict[str, str] = {
            "player": pl,
            "kind": kind,
            "event": event_short,
            "region": region,
            "split": f"{yr} {split}",
            "team": tm,
            "sourceUrl": source_url,
        }
        if placement:
            rec["placement"] = placement
        records.append(rec)

    for m in TEAMCARD_RE.finditer(wikitext):
        kv = parse_kv(m.group(1))
        team = kv.get("team", "")
        placement = kv.get("placement", "")
        for pkey in ("p1", "p2", "p3", "p4", "p5", "p6"):
            if kv.get(pkey):
                push(kv[pkey], team, placement)

    for m in OPPONENT_HEAD_RE.finditer(wikitext):
        team = m.group(1).strip()
        opp_body, _ = extract_balanced_block(wikitext, m.start())
        pm_head = PERSONS_HEAD_RE.search(opp_body)
        if not pm_head:
            continue
        brace_pos = opp_body.find("{{", pm_head.start())
        if brace_pos == -1:
            continue
        persons_block, _ = extract_balanced_block(opp_body, brace_pos)
        for pm in PERSON_RE.finditer(persons_block):
            push(pm.group(1), team)

    return records


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", default="2026,2025,2024,2023")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--check-players", action="store_true", help="Report exact matches for presets/players.json")
    args = ap.parse_args()

    years = tuple(y.strip() for y in args.years.split(",") if y.strip())
    titles = list_cc_titles(years)
    print(f"Discovered {len(titles)} CC / PLQ Liquipedia pages for {','.join(years)}.", flush=True)

    index: dict[str, list[dict[str, str]]] = {}
    batches = (len(titles) + BATCH_SIZE - 1) // BATCH_SIZE
    for bi in range(batches):
        chunk = titles[bi * BATCH_SIZE : (bi + 1) * BATCH_SIZE]
        data = lp_query(
            {
                "action": "query",
                "titles": "|".join(chunk),
                "prop": "revisions",
                "rvprop": "content",
                "rvslots": "main",
                "format": "json",
            }
        )
        added = 0
        for pg in data.get("query", {}).get("pages", {}).values():
            revs = pg.get("revisions")
            if not revs:
                continue
            t = pg.get("title", "")
            wikitext = revs[0]["slots"]["main"]["*"]
            for rec in extract_rosters(t, wikitext):
                handle = rec.pop("player")
                key = handle.lower()
                bucket = index.setdefault(key, [])
                if not any(b["event"] == rec["event"] and b["team"] == rec["team"] for b in bucket):
                    bucket.append(rec)
                    added += 1
        print(f"[{bi + 1}/{batches}] parsed {len(chunk)} pages -> +{added} roster entries", flush=True)

    # Sort each player's history newest first
    for k in index:
        index[k].sort(key=lambda r: (r["split"], r["event"]), reverse=True)

    # Compact output: store unique source URLs once in `pages` and reference via integer `p`.
    pages_list: list[str] = []
    page_idx_map: dict[str, int] = {}
    compact_rosters: dict[str, list[dict[str, str | int]]] = {}
    for k, entries in index.items():
        compact_entries: list[dict[str, str | int]] = []
        for e in entries:
            url = e["sourceUrl"]
            pidx = page_idx_map.get(url)
            if pidx is None:
                pidx = len(pages_list)
                page_idx_map[url] = pidx
                pages_list.append(url)
            ce: dict[str, str | int] = {
                "k": e["kind"],
                "e": e["event"],
                "r": e["region"],
                "s": e["split"],
                "t": e["team"],
                "p": pidx,
            }
            if e.get("placement"):
                ce["pl"] = e["placement"]
            compact_entries.append(ce)
        compact_rosters[k] = compact_entries

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "source": "Liquipedia Apex Legends (ALGS Challenger Circuit & PLQ)",
        "license": "CC-BY-SA 3.0",
        "fetchedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "years": list(years),
        "pagesScanned": len(titles),
        "uniquePlayers": len(compact_rosters),
        "pages": pages_list,
        "rosters": compact_rosters,
    }

    if not args.dry_run:
        OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote {OUT_PATH} ({len(index)} unique CC/PLQ players).")

    if args.check_players:
        curated = json.loads(PLAYERS_PATH.read_text(encoding="utf-8"))
        plist = curated["players"] if isinstance(curated, dict) else curated
        print("\n=== Exact curated player CC/PLQ matches ===")
        for p in plist:
            aliases = set()
            for a in (p.get("algsAliases") or []):
                aliases.add(str(a).strip().lower())
            lq = (p.get("links") or {}).get("liquipedia") or ""
            if lq:
                aliases.add(urllib.parse.unquote(lq.rstrip("/").split("/")[-1]).replace("_", " ").lower())
            for a in ((p.get("bio") or {}).get("alternateIds") or []):
                aliases.add(str(a).strip().lower())
            hits = []
            for a in sorted(aliases):
                if a in index:
                    hits.extend(index[a])
            if hits:
                # dedup
                uniq = {(h["event"], h["team"]): h for h in hits}.values()
                summary = "; ".join(f"{h['event']} ({h['region']}, {h['team']})" for h in list(uniq)[:4])
                print(f"  {p['id']:20} | isCC={str(p.get('isCC')):5} | hits={len(uniq):2} | {summary}")
            elif p.get("isCC"):
                print(f"  {p['id']:20} | isCC=True  | hits= 0 | (NO CC/PLQ MATCH -> likely 主播/former PRO)")

        print("\n=== Extra spot-checks ===")
        for probe in ("lizhi", "shizunara", "shizuyukinon"):
            print(f"  {probe:15}: {len(index.get(probe, []))} entries -> {index.get(probe, [])[:3]}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
