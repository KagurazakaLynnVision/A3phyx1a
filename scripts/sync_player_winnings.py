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
import json
import re
import shutil
import tempfile
import urllib.parse
from contextlib import ExitStack
from decimal import Decimal
from pathlib import Path

if __package__:
    from .sync_liquipedia_players import api_get, assert_legacy_liquipedia_sync_allowed, staged_snapshot
else:
    from sync_liquipedia_players import api_get, assert_legacy_liquipedia_sync_allowed, staged_snapshot

ROOT = Path(__file__).resolve().parent.parent
PLAYERS_PATH = ROOT / "presets" / "players.json"
LP_PLAYERS_PATH = ROOT / "presets" / "liquipedia_players.json"
WIKI_CATALOG_PATH = ROOT / "presets" / "wiki_catalog.json"

BATCH_SIZE = 40


def lp_expand(text: str) -> str:
    params = {
        "action": "expandtemplates",
        "title": "Main Page",
        "text": text,
        "prop": "wikitext",
        "format": "json",
    }
    return api_get(params)["expandtemplates"]["wikitext"]


def format_usd(raw_val: str) -> str | None:
    s = raw_val.strip()
    if not re.fullmatch(r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", s):
        raise ValueError(f"Invalid winnings amount: {s[:50]!r}")
    val = Decimal(s.replace(",", ""))
    if val == 0:
        return None
    return f"${round(val):,}"


def normalize_title(title: str) -> str:
    title = urllib.parse.unquote(title).replace('_', ' ')
    # Avoid template-breaking characters inside {{#invoke:...}}
    return title.replace("|", "").replace("{", "").replace("}", "").replace("\n", " ").strip()


def fetch_winnings_map(titles: list[str], limit: int = 0) -> dict[str, str | None]:
    clean_unique = []
    seen = set()
    for t in titles:
        st = normalize_title(t)
        if not st:
            continue
        k = st.lower()
        if k in seen:
            continue
        seen.add(k)
        clean_unique.append(st)
        if len(clean_unique) == limit:
            break

    if not clean_unique:
        raise ValueError("No player titles to query")
    result: dict[str, str | None] = {}
    total_batches = (len(clean_unique) + BATCH_SIZE - 1) // BATCH_SIZE
    for bi in range(total_batches):
        chunk = clean_unique[bi * BATCH_SIZE : (bi + 1) * BATCH_SIZE]
        expr = "\n".join(
            f"__K{i}__={{{{#invoke:Earnings|calculateForPlayer|player={t}}}}}"
            for i, t in enumerate(chunk)
        )
        print(f"Fetching winnings batch {bi + 1}/{total_batches}...", flush=True)
        out = lp_expand(expr)
        pending = {f"__K{i}__": title for i, title in enumerate(chunk)}
        matched = 0
        for line in out.splitlines():
            if not line.strip():
                continue
            key, sep, val = line.partition("=")
            title = pending.pop(key, None)
            if not title or not sep:
                raise ValueError(f"Invalid winnings result in batch {bi + 1} for {key[:30]}")
            formatted = format_usd(val)
            result[title.lower()] = formatted
            if formatted:
                matched += 1
        if pending:
            raise ValueError(f"Missing {len(pending)} winnings results in batch {bi + 1}")
        print(
            f"[{bi + 1}/{total_batches}] queried {len(chunk)} titles -> {matched} with >$0 winnings",
            flush=True,
        )
    return result


def publish_snapshots(changes: list[tuple[Path, object, bool]]) -> None:
    """Stage all outputs and byte-for-byte backups before replacing any file."""
    with ExitStack() as stack:
        staged = []
        for path, payload, compact in changes:
            new = stack.enter_context(staged_snapshot(path, payload, compact=compact))
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
                backup = Path(tmp.name)
            cleanup = stack.enter_context(ExitStack())
            cleanup.callback(backup.unlink, missing_ok=True)
            shutil.copy2(path, backup)
            staged.append((path, new, backup, cleanup))

        published = []
        try:
            for path, new, backup, cleanup in staged:
                new.replace(path)
                published.append((path, backup, cleanup))
        except BaseException as error:
            failures = []
            for path, backup, cleanup in reversed(published):
                try:
                    backup.replace(path)
                except OSError:
                    cleanup.pop_all()  # Keep the original available for manual recovery.
                    failures.append(f"{path} from {backup}")
            if failures:
                raise OSError("Failed to restore " + ", ".join(failures)) from error
            raise


def curated_title(player: dict) -> str:
    link = (player.get("links") or {}).get("liquipedia") or ""
    return urllib.parse.urlsplit(link).path.rstrip("/").split("/")[-1]


def wiki_title(player: dict) -> str:
    return str(player.get("wikiTitle") or player.get("name") or "")


def update_winnings(rows, title_for, totals: dict[str, str | None]) -> int:
    changed = 0
    for player in rows:
        key = normalize_title(title_for(player)).lower()
        if key not in totals:
            continue
        amount = totals[key]
        bio = player.get("bio") or {}
        if amount is None:
            if "approxTotalWinnings" not in bio:
                continue
            del bio["approxTotalWinnings"]
        elif bio.get("approxTotalWinnings") != amount:
            bio["approxTotalWinnings"] = amount
            player["bio"] = bio
        else:
            continue
        changed += 1
    return changed


def main() -> int:
    assert_legacy_liquipedia_sync_allowed()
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

    if not args.curated_only:
        if LP_PLAYERS_PATH.exists():
            lp_data = json.loads(LP_PLAYERS_PATH.read_text(encoding="utf-8"))
            lp_list = lp_data.get("players") or []
        if WIKI_CATALOG_PATH.exists():
            wiki_list = json.loads(WIKI_CATALOG_PATH.read_text(encoding="utf-8"))

    titles = [curated_title(p) for p in curated_list]
    titles.extend(wiki_title(p) for p in lp_list)
    titles.extend(wiki_title(p) for p in wiki_list)
    wmap = fetch_winnings_map(titles, args.limit)
    print(f"Resolved {len(wmap)} Liquipedia winnings totals.")
    if args.dry_run:
        return 0

    c_upd = update_winnings(curated_list, curated_title, wmap)
    l_upd = update_winnings(lp_list, wiki_title, wmap)
    w_upd = update_winnings(wiki_list, wiki_title, wmap)
    changes = []
    if c_upd:
        changes.append((PLAYERS_PATH, curated_data, False))
    if l_upd:
        changes.append((LP_PLAYERS_PATH, lp_data, False))
    if w_upd:
        changes.append((WIKI_CATALOG_PATH, wiki_list, True))
    publish_snapshots(changes)
    print(f"Updated winnings: curated={c_upd}, Liquipedia={l_upd}, catalog={w_upd}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
