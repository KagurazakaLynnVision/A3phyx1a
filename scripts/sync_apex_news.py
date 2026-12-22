#!/usr/bin/env python3
"""Sync official Apex Legends news (ALS API) & optional HYPERMYST YouTube RSS into presets/news.json."""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

NEWS_PATH = Path(__file__).resolve().parent.parent / "presets" / "news.json"
MAX_ITEMS = 40
UA = "ApexStudio/0.1.4 (https://github.com/KagurazakaLynnVision/A3phyx1a)"


def remote_id(prefix: str, url: str) -> str:
    return f"{prefix}-{hashlib.sha256(url.encode()).hexdigest()[:12]}"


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
    seen_ids, remote_urls = set(), set()
    merged = []
    for item in [*fetched, *existing]:
        key = str(item.get("id") or "").strip()
        url = str(item.get("url") or "").strip()
        if not key or key in seen_ids:
            continue
        if key.startswith(("als-", "yt-")) and url:
            if url in remote_urls:
                continue
            remote_urls.add(url)
        seen_ids.add(key)
        merged.append(item)

    def sort_key(item: dict) -> tuple[str, str]:
        date = item.get("date") or ""
        return date[:7], date if len(date) >= 10 else f"{date}-00"

    return sorted(merged, key=sort_key, reverse=True)[:MAX_ITEMS]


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


def fetch_youtube_rss(channel_id: str, source_name: str = "HYPERMYST (YouTube)") -> list[dict]:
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
    }
    items: list[dict] = []
    for entry in root.findall("atom:entry", ns)[:8]:
        title = entry.findtext("atom:title", default="", namespaces=ns).strip()
        published = entry.findtext("atom:published", default="", namespaces=ns)[:10]
        link_el = entry.find("atom:link", ns)
        link = link_el.attrib.get("href", "") if link_el is not None else ""
        if not title or not link:
            continue
        items.append(
            {
                "id": remote_id("yt", link),
                "title": title,
                "source": source_name,
                "tag": "海外爆料",
                "date": published or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
                "summary": "来自 HYPERMYST 频道的最新 Apex 更新 / 爆料视频，点击原文直达。",
                "url": link,
            }
        )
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

    als_key = os.environ.get("ALS_API_KEY", "").strip()
    if als_key:
        try:
            fetched.extend(fetch_als_news(als_key))
        except Exception as exc:
            print(f"[WARN] ALS news fetch failed: {exc}", file=sys.stderr)

    yt_channel = os.environ.get("HYPERMYST_CHANNEL_ID", "").strip()
    if yt_channel:
        try:
            fetched.extend(fetch_youtube_rss(yt_channel))
        except Exception as exc:
            print(f"[WARN] HYPERMYST RSS fetch failed: {exc}", file=sys.stderr)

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
