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
import time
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

ZH_RE = re.compile(r"[\u4e00-\u9fff]")

# Pre-translation rules prevent literal machine-translation bloopers (e.g. "Akimbo" -> "双手叉腰").
PRE_TRANSLATE_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bAkimbo\s+Wingman\b", re.I), "dual-wield Wingman"),
    (re.compile(r"\bAkimbo\s+P2020\b", re.I), "dual-wield P2020"),
    (re.compile(r"\bAkimbo\s+Mozambique\b", re.I), "dual-wield Mozambique"),
    (re.compile(r"\bAkimbo\b", re.I), "dual-wield"),
    (re.compile(r"\bSolo\s+Ranked\b", re.I), "solo queue Ranked"),
    (re.compile(r"\bRumble\s+LTM\b", re.I), "Rumble limited-time brawl mode"),
    (re.compile(r"\bRP\s+Refund\b", re.I), "Ranked RP loss refund"),
    (re.compile(r"\bAssault\s+Class\b", re.I), "Assault Legend Class"),
    (re.compile(r"\bCare\s+Package\b", re.I), "Supply Drop"),
]

# Keep Apex Legends community terminology natural after machine translation.
APEX_GLOSSARY: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"双手叉腰的?\s*小帮手|双臂叉腰的?\s*小帮手|叉腰的?\s*小帮手"), "双持小帮手"),
    (re.compile(r"双手叉腰的?|双臂叉腰的?|叉腰的?"), "双持"),
    (re.compile(r"Apex\s*传奇|顶点传奇|顶点英雄", re.I), "Apex 英雄"),
    (re.compile(r"RP\s*退[款还]", re.I), "RP 返分"),
    (re.compile(r"排位赛?退[款还]|排名退[款还]"), "排位返分"),
    (re.compile(r"独奏排位赛?"), "单排排位"),
    (re.compile(r"限时隆隆模式|隆隆模式"), "限时乱斗模式"),
    (re.compile(r"全新?半程赛第\s*2\s*阶段|新赛季第\s*2\s*阶段"), "下半赛季（Split 2）"),
    (re.compile(r"突击兵职业"), "突击型传奇"),
    (re.compile(r"平线|平面线"), "平行步枪"),
    (re.compile(r"和平卫士|维和者"), "和平捍卫者"),
    (re.compile(r"双持翼人|双翼人"), "双持小帮手"),
    (re.compile(r"翼人|僚机"), "小帮手"),
    (re.compile(r"复仇女神号"), "复仇女神"),
    (re.compile(r"莫桑比克号"), "莫桑比克"),
    (re.compile(r"护理包|关怀包|补给箱"), "空投"),
    (re.compile(r"加密者|密码者|加密货币"), "密客 (Crypto)"),
    (re.compile(r"暴风雨新传奇|新传奇角色暴风"), "新传奇 Tempest"),
    (re.compile(r"传承武器|传家宝武器"), "传家宝"),
    (re.compile(r"重新着色|重新上色"), "换色"),
    (re.compile(r"冬季快车"), "冬季快车"),
]


def has_chinese(text: str) -> bool:
    return bool(ZH_RE.search(text or ""))


def preprocess_en_for_zh(text: str) -> str:
    out = text
    for pat, repl in PRE_TRANSLATE_RULES:
        out = pat.sub(repl, out)
    return out


def apply_apex_glossary(text: str) -> str:
    out = text
    for pat, repl in APEX_GLOSSARY:
        out = pat.sub(repl, out)
    return re.sub(r"[ \t]{2,}", " ", out).strip()


def translate_en_to_zh(text: str) -> str:
    clean = (text or "").strip()
    if not clean or has_chinese(clean):
        return clean
    query_text = preprocess_en_for_zh(clean)[:480]

    # Primary: MyMemory (free, zero API key, reliable across macOS & GitHub Actions).
    mm_url = (
        "https://api.mymemory.translated.net/get"
        f"?q={urllib.parse.quote(query_text)}&langpair=en|zh-CN"
    )
    try:
        req = urllib.request.Request(mm_url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        zh = str(payload.get("responseData", {}).get("translatedText") or "").strip()
        if zh and "MYMEMORY WARNING" not in zh.upper() and has_chinese(zh):
            return apply_apex_glossary(zh)
    except Exception as exc:
        print(f"[WARN] MyMemory translation failed ({exc})", file=sys.stderr)

    # Fallback: Google Translate gtx endpoint (if MyMemory fails or hits quota).
    gtx_url = (
        "https://translate.googleapis.com/translate_a/single"
        f"?client=gtx&sl=en&tl=zh-CN&dt=t&q={urllib.parse.quote(query_text)}"
    )
    try:
        req = urllib.request.Request(gtx_url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        if isinstance(payload, list) and payload and isinstance(payload[0], list):
            zh = "".join(str(part[0]) for part in payload[0] if part and part[0])
            zh = apply_apex_glossary(zh)
            if zh and has_chinese(zh):
                return zh
    except Exception as exc:
        print(f"[WARN] GTX translation skipped ({exc})", file=sys.stderr)
    return clean


def localize_item_to_zh(item: dict) -> bool:
    """Translate English-only title & summary to Chinese while preserving original English."""
    changed = False
    title = str(item.get("title") or "").strip()
    summary = str(item.get("summary") or "").strip()
    orig_parts: list[str] = []

    if title and not has_chinese(title):
        zh_title = translate_en_to_zh(title)
        if zh_title != title and has_chinese(zh_title):
            orig_parts.append(title)
            item["title"] = zh_title
            changed = True

    if summary and not has_chinese(summary) and summary.lower() != "#shorts":
        zh_summary = translate_en_to_zh(summary)
        if zh_summary != summary and has_chinese(zh_summary):
            orig_parts.append(summary)
            item["summary"] = zh_summary
            changed = True
    elif summary.lower() == "#shorts":
        item["summary"] = "短视频（Shorts），点击原文观看。"
        changed = True

    if orig_parts and not item.get("originalText"):
        item["originalText"] = "\n\n".join(orig_parts)
    if changed:
        time.sleep(0.25)
    return changed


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
    ap.add_argument("--translate-existing", action="store_true")
    ap.add_argument("--no-translate", action="store_true")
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

    if not fetched and not args.translate_existing:
        print("[OK] No new remote items fetched; keeping existing presets/news.json untouched.")
        return 0

    merged = merge_items(fetched, existing_items) if fetched else existing_items

    translated_count = 0
    if not args.no_translate:
        for item in merged:
            # Always translate newly fetched items; translate existing only if requested or missing Chinese.
            if not has_chinese(str(item.get("title") or "")) or (
                args.translate_existing and not has_chinese(str(item.get("summary") or ""))
            ):
                if localize_item_to_zh(item):
                    translated_count += 1

    existing_doc["items"] = merged
    existing_doc["updatedAt"] = datetime.datetime.now(
        datetime.timezone(datetime.timedelta(hours=8))
    ).strftime("%Y-%m-%d")

    if args.dry_run:
        print(f"[DRY-RUN] Would write {len(merged)} items (translated {translated_count}) to {NEWS_PATH}")
        return 0

    NEWS_PATH.write_text(json.dumps(existing_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[UPDATED] {NEWS_PATH} ({len(merged)} items, translated {translated_count})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
