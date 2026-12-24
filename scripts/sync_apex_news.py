#!/usr/bin/env python3
"""Sync official Apex Legends news (ALS API) & optional HYPERMYST YouTube RSS into presets/news.json."""

from __future__ import annotations

import argparse
import datetime
import hashlib
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

NEWS_PATH = Path(__file__).resolve().parent.parent / "presets" / "news.json"
MAX_ITEMS = 40
UA = "ApexStudio/0.1.10 (https://github.com/KagurazakaLynnVision/A3phyx1a)"
STEAM_APP_ID = 1172470

# Verified, active official YouTube Atom RSS feeds (free, zero API key).
# `require_apex_kw=True` filters out non-Apex videos for multi-game creators.
DEFAULT_YOUTUBE_SOURCES: list[dict] = [
    {
        "channel_id": "UCg3qoh3g1dyyPa6smptiZEQ",
        "source": "HYPERMYST (YouTube)",
        "author": "HYPERMYST",
        "handle": "@HYPERMYST",
        "avatar": "avatars/hypermyst.webp",
        "tag": "海外爆料",
        "limit": 6,
        "require_apex_kw": False,
    },
    {
        "channel_id": "UCpO6Jl1JPo1Mhqgv3z3NMuQ",
        "source": "Thordan Smash (YouTube)",
        "author": "Thordan Smash",
        "handle": "@ThordanSmash",
        "avatar": "",
        "tag": "海外爆料",
        "limit": 5,
        "require_apex_kw": True,
    },
    {
        "channel_id": "UCKB1_j8RLTcwreCqAOqX8Ug",
        "source": "RossTheeSquirrel (YouTube)",
        "author": "RossTheeSquirrel",
        "handle": "@RossTheeSquirrel",
        "avatar": "",
        "tag": "海外爆料",
        "limit": 5,
        "require_apex_kw": True,
    },
    {
        "channel_id": "UCz2_M6-NBgdiLvDOmlH074g",
        "source": "The Gaming Merchant (YouTube)",
        "author": "The Gaming Merchant",
        "handle": "@TheGamingMerchant",
        "avatar": "",
        "tag": "版本解读",
        "limit": 4,
        "require_apex_kw": True,
    },
]

APEX_TOPIC_RE = re.compile(
    r"apex|legend|heirloom|season|patch|split|mythic|ranked|algs|respawn|shop|sale|event|buff|nerf|leak|update|crypto|tempest|recolor|winter\s*express",
    re.I,
)


def remote_id(prefix: str, url: str) -> str:
    return f"{prefix}-{hashlib.sha256(url.encode()).hexdigest()[:12]}"


def clean_steam_text(raw: str) -> str:
    text = html.unescape(raw or "")
    # Strip Steam BBCode tags and clan image placeholders.
    text = re.sub(r"\{STEAM_CLAN_IMAGE\}/\S+", "", text)
    text = re.sub(r"\[img\].*?\[/img\]", "", text, flags=re.I | re.S)
    text = re.sub(r"\[url=[^\]]*\](.*?)\[/url\]", r"\1", text, flags=re.I | re.S)
    text = re.sub(r"\[/?[a-z0-9*]+(?:=[^\]]*)?\]", "", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > 220:
        text = text[:217].rstrip() + "…"
    return text


def classify_official_tag(title: str) -> str:
    low = title.lower()
    if any(k in low for k in ("anti-cheat", "anticheat", "ban", "enforcement")):
        return "反作弊"
    if any(k in low for k in ("patch", "update", "hotfix", "balance", "fix")):
        return "平衡补丁"
    if any(k in low for k in ("sale", "event", "collection", "store", "skin", "milestone", "mythic")):
        return "活动与皮肤"
    return "官方公告"


def extract_steam_gid(url: str) -> str:
    m = re.search(r"/(?:view|steam_community_announcements)/(\d{12,})", url or "")
    return m.group(1) if m else ""


def publication_date(raw: dict) -> str:
    for field in ("date", "timestamp", "published_at"):
        value = raw.get(field)
        try:
            if type(value) in (int, float) or (isinstance(value, str) and value.isdigit()):
                return datetime.datetime.fromtimestamp(float(value), datetime.timezone.utc).date().isoformat()
            if isinstance(value, str):
                return datetime.datetime.fromisoformat(value.replace("Z", "+00:00")).date().isoformat()
        except (ValueError, OverflowError, OSError):
            continue
    return datetime.datetime.now(datetime.timezone.utc).date().isoformat()


def merge_items(fetched: list[dict], existing: list[dict]) -> list[dict]:
    seen_ids, seen_urls, seen_gids = set(), set(), set()
    merged = []
    # Prefer existing hand-curated Chinese entries when the same Steam GID/URL already exists.
    for item in [*existing, *fetched]:
        key = str(item.get("id") or "").strip()
        url = str(item.get("url") or "").strip()
        gid = extract_steam_gid(url)
        if not key or key in seen_ids:
            continue
        if gid and gid in seen_gids:
            continue
        if key.startswith(("als-", "yt-", "steam-")) and url and url in seen_urls:
            continue
        seen_ids.add(key)
        if url:
            seen_urls.add(url)
        if gid:
            seen_gids.add(gid)
        merged.append(item)

    def sort_key(item: dict) -> tuple[str, str]:
        date = item.get("date") or ""
        return date[:7], date if len(date) >= 10 else f"{date}-00"

    return sorted(merged, key=sort_key, reverse=True)[:MAX_ITEMS]


def fetch_steam_official_news(count: int = 20) -> list[dict]:
    """Fetch official EA/Respawn Steam Community Announcements (feed_type=1, zero API key)."""
    url = (
        f"https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/"
        f"?appid={STEAM_APP_ID}&count={count}&maxlength=500&format=json"
    )
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    raw_items = data.get("appnews", {}).get("newsitems") or []
    items: list[dict] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        # feed_type == 1 strictly filters for official Steam Community Announcements (skips third-party blogs).
        if raw.get("feed_type") != 1:
            continue
        gid = str(raw.get("gid") or "").strip()
        title = str(raw.get("title") or "").strip()
        if not gid or not title:
            continue
        canonical_url = f"https://store.steampowered.com/news/app/{STEAM_APP_ID}/view/{gid}"
        summary = clean_steam_text(str(raw.get("contents") or "")) or "EA / Steam 官方 Apex Legends 公告，点击原文查看完整内容。"
        items.append(
            {
                "id": f"steam-{gid}",
                "title": title,
                "source": "EA / Steam 官方公告",
                "authorName": "PlayApex / EA",
                "authorHandle": "@PlayApex",
                "authorAvatar": "avatars/playapex.webp",
                "platform": "ea",
                "verified": True,
                "tag": classify_official_tag(title),
                "date": publication_date(raw),
                "summary": summary,
                "url": canonical_url,
            }
        )
    return items


def fetch_als_news(api_key: str) -> list[dict]:
    if not api_key:
        return []
    url = f"https://api.mozambiquehe.re/news?auth={urllib.parse.quote(api_key)}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, list):
        return []
    items: list[dict] = []
    for raw in data[:12]:
        if not isinstance(raw, dict):
            continue
        link = str(raw.get("link") or "").strip()
        title = str(raw.get("title") or "").strip()
        desc = str(raw.get("short_desc") or "").strip()
        if not title or not link:
            continue
        items.append(
            {
                "id": remote_id("als", link),
                "title": title,
                "source": "EA / ALS 官方新闻",
                "tag": "官方公告",
                "date": publication_date(raw),
                "summary": desc or "点击原文查看完整官方公告内容。",
                "url": link,
            }
        )
    return items


def fetch_youtube_rss(
    channel_id: str,
    source_name: str = "HYPERMYST (YouTube)",
    author_name: str = "HYPERMYST",
    author_handle: str = "@HYPERMYST",
    author_avatar: str = "",
    tag: str = "海外爆料",
    limit: int = 6,
    require_apex_kw: bool = False,
) -> list[dict]:
    if not channel_id:
        return []
    url = f"https://www.youtube.com/feeds/videos.xml?channel_id={urllib.parse.quote(channel_id)}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15) as resp:
        xml_bytes = resp.read()
    root = ET.fromstring(xml_bytes)
    ns = {
        "atom": "http://www.w3.org/2005/Atom",
        "yt": "http://www.youtube.com/xml/schemas/2015",
        "media": "http://search.yahoo.com/mrss/",
    }
    items: list[dict] = []
    for entry in root.findall("atom:entry", ns)[:12]:
        title = entry.findtext("atom:title", default="", namespaces=ns).strip()
        published = entry.findtext("atom:published", default="", namespaces=ns)[:10]
        link_el = entry.find("atom:link", ns)
        link = link_el.attrib.get("href", "") if link_el is not None else ""
        if not title or not link:
            continue
        if require_apex_kw and not APEX_TOPIC_RE.search(title):
            continue
        desc = entry.findtext("media:group/media:description", default="", namespaces=ns).strip()
        clean_desc = re.sub(r"https?://\S+", "", desc)
        clean_desc = re.sub(r"\s+", " ", clean_desc).strip()
        if len(clean_desc) > 180:
            clean_desc = clean_desc[:177].rstrip() + "…"
        item: dict = {
            "id": remote_id("yt", link),
            "title": title,
            "source": source_name,
            "authorName": author_name,
            "authorHandle": author_handle,
            "platform": "youtube",
            "verified": True,
            "tag": tag,
            "date": published or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
            "summary": clean_desc or f"来自 {author_name} YouTube 频道的最新 Apex 爆料/更新视频，点击原文直达。",
            "url": link,
        }
        if author_avatar:
            item["authorAvatar"] = author_avatar
        items.append(item)
        if len(items) >= limit:
            break
    return items


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    existing_doc: dict = {"updatedAt": "", "note": "", "sources": [], "items": []}
    if NEWS_PATH.exists():
        existing_doc = json.loads(NEWS_PATH.read_text(encoding="utf-8"))

    existing_items: list[dict] = list(existing_doc.get("items") or [])
    fetched: list[dict] = []

    try:
        fetched.extend(fetch_steam_official_news(20))
    except Exception as exc:
        print(f"[WARN] Steam official news fetch failed: {exc}", file=sys.stderr)

    als_key = os.environ.get("ALS_API_KEY", "").strip()
    if als_key:
        try:
            fetched.extend(fetch_als_news(als_key))
        except Exception as exc:
            print(f"[WARN] ALS news fetch failed: {exc}", file=sys.stderr)

    for cfg in DEFAULT_YOUTUBE_SOURCES:
        try:
            fetched.extend(
                fetch_youtube_rss(
                    channel_id=cfg["channel_id"],
                    source_name=cfg["source"],
                    author_name=cfg["author"],
                    author_handle=cfg["handle"],
                    author_avatar=cfg["avatar"],
                    tag=cfg["tag"],
                    limit=cfg["limit"],
                    require_apex_kw=cfg["require_apex_kw"],
                )
            )
        except Exception as exc:
            print(f"[WARN] YouTube RSS fetch failed ({cfg['source']}): {exc}", file=sys.stderr)

    extra_yt_channel = os.environ.get("HYPERMYST_CHANNEL_ID", "").strip()
    if extra_yt_channel and all(c["channel_id"] != extra_yt_channel for c in DEFAULT_YOUTUBE_SOURCES):
        try:
            fetched.extend(fetch_youtube_rss(extra_yt_channel))
        except Exception as exc:
            print(f"[WARN] Extra YouTube RSS fetch failed: {exc}", file=sys.stderr)

    if not fetched:
        print("[OK] No new remote items fetched; keeping existing presets/news.json untouched.")
        return 0

    merged = merge_items(fetched, existing_items)
    existing_doc["items"] = merged
    existing_doc["updatedAt"] = datetime.datetime.now(
        datetime.timezone(datetime.timedelta(hours=8))
    ).strftime("%Y-%m-%d")

    if args.dry_run:
        print(f"[DRY-RUN] Would write {len(merged)} items to {NEWS_PATH}")
        return 0

    NEWS_PATH.write_text(json.dumps(existing_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[UPDATED] {NEWS_PATH} ({len(merged)} items)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
