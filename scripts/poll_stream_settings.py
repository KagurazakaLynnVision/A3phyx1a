#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PLAYERS_PATH = REPO_ROOT / "presets" / "players.json"
DEFAULT_FEATURED_PATH = REPO_ROOT / "src" / "data" / "streamerTraffic.ts"

SUPPORTED_PLATFORMS = ("bilibili", "twitch")
UNSUPPORTED_PLATFORMS = ("youtube", "douyu", "huya", "douyin")
LIVE_LINK_KEYS = (
    "twitch",
    "youtube",
    "bilibiliUid",
    "bilibili",
    "liveRoomUrl",
    "douyu",
    "huya",
    "douyin",
)

FEATURED_ARRAY_PATTERN = re.compile(
    r"export\s+const\s+FEATURED_LIVE_CHANNELS\s*=\s*\[(?P<body>[\s\S]*?)\]\s*as\s+const\s*;"
)
OBJECT_LITERAL_PATTERN = re.compile(r"\{(?P<fields>[^{}]*)\}")
FIELD_ENTRY_PATTERN = re.compile(
    r"(?P<key>[A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:'(?P<single>(?:\\.|[^'\\])*)'|\"(?P<double>(?:\\.|[^\"\\])*)\")"
)
DIGITS_ONLY_PATTERN = re.compile(r"^\d+$")
TWITCH_LOGIN_PATTERN = re.compile(r"^[a-z0-9_]+$")
ALLOWED_URL_SCHEMES = frozenset({"http", "https"})
DEFAULT_PORTS_BY_SCHEME = {"http": 80, "https": 443}
TWITCH_ALLOWED_HOSTS = frozenset(
    {
        ".".join(("twitch", "tv")),
        ".".join(("www", "twitch", "tv")),
        ".".join(("m", "twitch", "tv")),
    }
)
TWITCH_RESERVED_PATHS = frozenset(
    {
        "videos",
        "directory",
        "popout",
        "moderator",
        "downloads",
        "jobs",
        "p",
        "settings",
        "subscriptions",
        "search",
        "login",
        "signup",
        "logout",
        "activate",
        "inventory",
        "drops",
        "wallet",
        "turbo",
        "prime",
        "store",
        "friends",
        "messages",
        "notifications",
        "following",
        "browse",
        "clips",
        "clip",
        "embed",
        "u",
        "user",
        "team",
        "teams",
        "broadcast",
        "dashboard",
        "creatorcamp",
        "safety",
        "legal",
        "about",
        "press",
        "security",
        "help",
    }
)


def unescape_ts_string(raw_value: str) -> str:
    return (
        raw_value.replace("\\'", "'")
        .replace('\\"', '"')
        .replace("\\\\", "\\")
        .strip()
    )


def _parse_safe_http_url(raw_url: str) -> tuple[str, str, str] | None:
    if not isinstance(raw_url, str):
        return None
    trimmed = raw_url.strip()
    if not trimmed:
        return None
    if any(ch <= " " or ch == "\x7f" or ch == "\\" for ch in trimmed):
        return None
    try:
        parts = urlsplit(trimmed)
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    if scheme not in ALLOWED_URL_SCHEMES:
        return None
    if "@" in parts.netloc or parts.username is not None or parts.password is not None:
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    if port is not None and port != DEFAULT_PORTS_BY_SCHEME[scheme]:
        return None
    host = (parts.hostname or "").lower()
    if not host:
        return None
    return scheme, host, parts.path


def clean_url(raw_url: str) -> str:
    parsed = _parse_safe_http_url(raw_url)
    if not parsed:
        return ""
    scheme, host, path = parsed
    cleaned_path = path.rstrip("/")
    return urlunsplit((scheme, host, cleaned_path, "", ""))


def normalized_host(raw_url: str) -> str:
    parsed = _parse_safe_http_url(raw_url)
    return parsed[1] if parsed else ""


def path_segments(raw_url: str) -> list[str]:
    parsed = _parse_safe_http_url(raw_url)
    if not parsed:
        return []
    return [segment for segment in parsed[2].split("/") if segment]


def extract_bilibili_uid_from_url(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host != "space.bilibili.com" and not host.endswith(".space.bilibili.com"):
        return None
    segments = path_segments(raw_url)
    if segments and DIGITS_ONLY_PATTERN.match(segments[0]):
        return segments[0]
    return None


def extract_bilibili_room_id(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host != "live.bilibili.com" and not host.endswith(".live.bilibili.com"):
        return None
    segments = path_segments(raw_url)
    if segments and DIGITS_ONLY_PATTERN.match(segments[0]):
        return segments[0]
    return None


def extract_twitch_login(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host not in TWITCH_ALLOWED_HOSTS:
        return None
    segments = path_segments(raw_url)
    if not segments:
        return None
    login = segments[0].lower()
    if login in TWITCH_RESERVED_PATHS or not TWITCH_LOGIN_PATTERN.match(login):
        return None
    return login


def extract_youtube_account_id(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if (
        host != "youtube.com"
        and not host.endswith(".youtube.com")
        and host != "youtu.be"
    ):
        return None
    segments = path_segments(raw_url)
    if not segments:
        return None
    first = segments[0]
    if first.startswith("@"):
        return first
    if first in {"channel", "c", "user"} and len(segments) >= 2:
        return f"{first}:{segments[1]}"
    return "/".join(segments)


def extract_douyu_room_id(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host != "douyu.com" and not host.endswith(".douyu.com"):
        return None
    segments = path_segments(raw_url)
    if not segments:
        return None
    return segments[0]


def extract_huya_room_id(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host != "huya.com" and not host.endswith(".huya.com"):
        return None
    segments = path_segments(raw_url)
    if not segments:
        return None
    return segments[0]


def extract_douyin_identifier(raw_url: str) -> tuple[str | None, str, str | None]:
    host = normalized_host(raw_url)
    segments = path_segments(raw_url)
    if host == "live.douyin.com" and segments:
        room_id = segments[0]
        return f"room:{room_id}", "live_room", room_id
    if (host == "douyin.com" or host.endswith(".douyin.com")) and segments:
        if segments[0] == "user" and len(segments) >= 2:
            return f"user:{segments[1]}", "profile", None
        return "/".join(segments), "profile", None
    return None, "profile", None


def detect_platform_from_url(raw_url: str) -> str | None:
    host = normalized_host(raw_url)
    if host == "live.bilibili.com" or host == "space.bilibili.com" or host.endswith(".bilibili.com"):
        return "bilibili"
    if host == "twitch.tv" or host.endswith(".twitch.tv"):
        return "twitch"
    if host == "youtube.com" or host.endswith(".youtube.com") or host == "youtu.be":
        return "youtube"
    if host == "douyu.com" or host.endswith(".douyu.com"):
        return "douyu"
    if host == "huya.com" or host.endswith(".huya.com"):
        return "huya"
    if host == "douyin.com" or host.endswith(".douyin.com"):
        return "douyin"
    return None


def parse_featured_live_channels(ts_content: str) -> list[dict[str, str]]:
    block_match = FEATURED_ARRAY_PATTERN.search(ts_content)
    if not block_match:
        raise ValueError("FEATURED_LIVE_CHANNELS static array not found")
    body_lines = [
        line
        for line in block_match.group("body").splitlines()
        if not line.lstrip().startswith("//")
    ]
    body = "\n".join(body_lines)
    channels: list[dict[str, str]] = []
    for obj_match in OBJECT_LITERAL_PATTERN.finditer(body):
        record: dict[str, str] = {}
        for field_match in FIELD_ENTRY_PATTERN.finditer(obj_match.group("fields")):
            key = field_match.group("key")
            raw_val = (
                field_match.group("single")
                if field_match.group("single") is not None
                else field_match.group("double") or ""
            )
            record[key] = unescape_ts_string(raw_val)
        if record:
            channels.append(record)
    return channels


def load_players(players_path: Path) -> list[dict[str, Any]]:
    data = json.loads(players_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("players.json must contain a JSON array")
    return data


def build_account_record(
    *,
    player_id: str,
    player_name: str,
    platform: str,
    account_id: str,
    account_kind: str,
    url: str,
    source: str,
    bilibili_uid: str | None = None,
    room_id: str | None = None,
    space_url: str | None = None,
    live_room_url: str | None = None,
    twitch_login: str | None = None,
    featured_id: str | None = None,
    featured_name: str | None = None,
) -> dict[str, Any]:
    is_supported = platform in SUPPORTED_PLATFORMS
    record: dict[str, Any] = {
        "playerId": player_id,
        "playerName": player_name,
        "platform": platform,
        "accountId": account_id,
        "accountKind": account_kind,
        "supported": is_supported,
        "supportStatus": "supported" if is_supported else "unsupported_platform",
        "url": url,
        "sources": [source],
    }
    if bilibili_uid:
        record["bilibiliUid"] = bilibili_uid
    if room_id:
        record["roomId"] = room_id
    if space_url:
        record["spaceUrl"] = space_url
    if live_room_url:
        record["liveRoomUrl"] = live_room_url
    if twitch_login:
        record["twitchLogin"] = twitch_login
    if featured_id:
        record["featuredId"] = featured_id
    if featured_name:
        record["featuredName"] = featured_name
    return record


def merge_account_records(
    existing: dict[str, Any],
    incoming: dict[str, Any],
    anomalies: list[dict[str, Any]],
) -> None:
    for source_name in incoming["sources"]:
        if source_name not in existing["sources"]:
            existing["sources"].append(source_name)
    existing["sources"].sort()

    for field_name in (
        "bilibiliUid",
        "roomId",
        "spaceUrl",
        "liveRoomUrl",
        "twitchLogin",
        "featuredId",
        "featuredName",
    ):
        incoming_value = incoming.get(field_name)
        if not incoming_value:
            continue
        existing_value = existing.get(field_name)
        if not existing_value:
            existing[field_name] = incoming_value
        elif existing_value != incoming_value and field_name in {"roomId", "liveRoomUrl"}:
            anomalies.append(
                {
                    "type": "conflicting_room_binding",
                    "playerId": existing["playerId"],
                    "platform": existing["platform"],
                    "accountId": existing["accountId"],
                    "field": field_name,
                    "existing": existing_value,
                    "incoming": incoming_value,
                }
            )

    if existing.get("liveRoomUrl"):
        existing["url"] = existing["liveRoomUrl"]
        existing["accountKind"] = "live_room"
    elif not existing.get("url") and incoming.get("url"):
        existing["url"] = incoming["url"]


def build_manifest(
    players: list[dict[str, Any]],
    featured_channels: list[dict[str, str]],
    *,
    players_source: str = "presets/players.json",
    featured_source: str = "src/data/streamerTraffic.ts",
) -> dict[str, Any]:
    accounts_by_key: dict[tuple[str, str, str], dict[str, Any]] = {}
    anomalies: list[dict[str, Any]] = []
    deduplicated_merges = 0

    player_index: dict[str, dict[str, Any]] = {}
    player_non_live_links: dict[str, list[str]] = {}
    ordered_player_ids: list[str] = []

    def register_account(record: dict[str, Any]) -> None:
        nonlocal deduplicated_merges
        dedup_key = (record["playerId"], record["platform"], record["accountId"])
        if dedup_key in accounts_by_key:
            deduplicated_merges += 1
            merge_account_records(accounts_by_key[dedup_key], record, anomalies)
            return
        if record["platform"] == "bilibili" and record.get("roomId"):
            room_match_key = next(
                (
                    existing_key
                    for existing_key, existing_rec in accounts_by_key.items()
                    if existing_key[0] == record["playerId"]
                    and existing_key[1] == "bilibili"
                    and existing_rec.get("roomId") == record["roomId"]
                ),
                None,
            )
            if room_match_key is not None:
                deduplicated_merges += 1
                existing_rec = accounts_by_key[room_match_key]
                merge_account_records(existing_rec, record, anomalies)
                canonical_uid = existing_rec.get("bilibiliUid")
                if canonical_uid and existing_rec["accountId"] != canonical_uid:
                    del accounts_by_key[room_match_key]
                    existing_rec["accountId"] = canonical_uid
                    accounts_by_key[(record["playerId"], "bilibili", canonical_uid)] = existing_rec
                return
        accounts_by_key[dedup_key] = record

    for player in players:
        player_id = str(player.get("id", "")).strip()
        player_name = str(player.get("name", "")).strip()
        if not player_id:
            anomalies.append({"type": "missing_player_id", "playerName": player_name})
            continue
        if player_id not in player_index:
            ordered_player_ids.append(player_id)
        player_index[player_id] = {"id": player_id, "name": player_name}

        links = player.get("links") if isinstance(player.get("links"), dict) else {}
        player_non_live_links[player_id] = sorted(
            key for key in links.keys() if key not in LIVE_LINK_KEYS
        )

        twitch_raw = links.get("twitch")
        if isinstance(twitch_raw, str) and twitch_raw.strip():
            cleaned_twitch = clean_url(twitch_raw)
            twitch_login = extract_twitch_login(cleaned_twitch)
            if twitch_login:
                register_account(
                    build_account_record(
                        player_id=player_id,
                        player_name=player_name,
                        platform="twitch",
                        account_id=twitch_login,
                        account_kind="live_channel",
                        url=cleaned_twitch,
                        source="players.json",
                        twitch_login=twitch_login,
                    )
                )
            else:
                anomalies.append(
                    {
                        "type": "unparsed_link",
                        "playerId": player_id,
                        "field": "twitch",
                        "url": cleaned_twitch,
                    }
                )

        youtube_raw = links.get("youtube")
        if isinstance(youtube_raw, str) and youtube_raw.strip():
            cleaned_youtube = clean_url(youtube_raw)
            youtube_id = extract_youtube_account_id(cleaned_youtube)
            if youtube_id:
                register_account(
                    build_account_record(
                        player_id=player_id,
                        player_name=player_name,
                        platform="youtube",
                        account_id=youtube_id,
                        account_kind="channel",
                        url=cleaned_youtube,
                        source="players.json",
                    )
                )
            else:
                anomalies.append(
                    {
                        "type": "unparsed_link",
                        "playerId": player_id,
                        "field": "youtube",
                        "url": cleaned_youtube,
                    }
                )

        douyu_raw = links.get("douyu")
        if isinstance(douyu_raw, str) and douyu_raw.strip():
            cleaned_douyu = clean_url(douyu_raw)
            douyu_id = extract_douyu_room_id(cleaned_douyu)
            if douyu_id:
                register_account(
                    build_account_record(
                        player_id=player_id,
                        player_name=player_name,
                        platform="douyu",
                        account_id=douyu_id,
                        account_kind="live_room",
                        url=cleaned_douyu,
                        source="players.json",
                        room_id=douyu_id,
                    )
                )

        huya_raw = links.get("huya")
        if isinstance(huya_raw, str) and huya_raw.strip():
            cleaned_huya = clean_url(huya_raw)
            huya_id = extract_huya_room_id(cleaned_huya)
            if huya_id:
                register_account(
                    build_account_record(
                        player_id=player_id,
                        player_name=player_name,
                        platform="huya",
                        account_id=huya_id,
                        account_kind="live_room",
                        url=cleaned_huya,
                        source="players.json",
                        room_id=huya_id,
                    )
                )

        douyin_raw = links.get("douyin")
        if isinstance(douyin_raw, str) and douyin_raw.strip():
            cleaned_douyin = clean_url(douyin_raw)
            douyin_id, douyin_kind, douyin_room_id = extract_douyin_identifier(cleaned_douyin)
            if douyin_id:
                register_account(
                    build_account_record(
                        player_id=player_id,
                        player_name=player_name,
                        platform="douyin",
                        account_id=douyin_id,
                        account_kind=douyin_kind,
                        url=cleaned_douyin,
                        source="players.json",
                        room_id=douyin_room_id,
                        live_room_url=cleaned_douyin if douyin_kind == "live_room" else None,
                    )
                )

        raw_bili_uid = links.get("bilibiliUid")
        explicit_bili_uid = (
            raw_bili_uid.strip()
            if isinstance(raw_bili_uid, str) and DIGITS_ONLY_PATTERN.match(raw_bili_uid.strip())
            else None
        )
        raw_bili_space = links.get("bilibili")
        cleaned_bili_space = (
            clean_url(raw_bili_space)
            if isinstance(raw_bili_space, str) and raw_bili_space.strip()
            else None
        )
        space_uid = (
            extract_bilibili_uid_from_url(cleaned_bili_space)
            if cleaned_bili_space
            else None
        )
        if explicit_bili_uid and space_uid and explicit_bili_uid != space_uid:
            anomalies.append(
                {
                    "type": "bilibili_uid_mismatch",
                    "playerId": player_id,
                    "bilibiliUid": explicit_bili_uid,
                    "spaceUrlUid": space_uid,
                }
            )
        resolved_bili_uid = explicit_bili_uid or space_uid

        raw_live_room = links.get("liveRoomUrl")
        cleaned_live_room = (
            clean_url(raw_live_room)
            if isinstance(raw_live_room, str) and raw_live_room.strip()
            else None
        )
        bili_live_room_url: str | None = None
        bili_room_id: str | None = None

        if cleaned_live_room:
            live_platform = detect_platform_from_url(cleaned_live_room)
            if live_platform == "bilibili":
                bili_room_id = extract_bilibili_room_id(cleaned_live_room)
                if bili_room_id:
                    bili_live_room_url = cleaned_live_room
                else:
                    anomalies.append(
                        {
                            "type": "unparsed_live_room_url",
                            "playerId": player_id,
                            "url": cleaned_live_room,
                        }
                    )
            elif live_platform == "douyin":
                douyin_id, douyin_kind, douyin_room_id = extract_douyin_identifier(cleaned_live_room)
                if douyin_id:
                    register_account(
                        build_account_record(
                            player_id=player_id,
                            player_name=player_name,
                            platform="douyin",
                            account_id=douyin_id,
                            account_kind=douyin_kind,
                            url=cleaned_live_room,
                            source="players.json",
                            room_id=douyin_room_id,
                            live_room_url=cleaned_live_room,
                        )
                    )
                anomalies.append(
                    {
                        "type": "non_bilibili_live_room_url",
                        "playerId": player_id,
                        "detectedPlatform": "douyin",
                        "url": cleaned_live_room,
                    }
                )
            elif live_platform == "douyu":
                douyu_id = extract_douyu_room_id(cleaned_live_room)
                if douyu_id:
                    register_account(
                        build_account_record(
                            player_id=player_id,
                            player_name=player_name,
                            platform="douyu",
                            account_id=douyu_id,
                            account_kind="live_room",
                            url=cleaned_live_room,
                            source="players.json",
                            room_id=douyu_id,
                            live_room_url=cleaned_live_room,
                        )
                    )
            elif live_platform == "huya":
                huya_id = extract_huya_room_id(cleaned_live_room)
                if huya_id:
                    register_account(
                        build_account_record(
                            player_id=player_id,
                            player_name=player_name,
                            platform="huya",
                            account_id=huya_id,
                            account_kind="live_room",
                            url=cleaned_live_room,
                            source="players.json",
                            room_id=huya_id,
                            live_room_url=cleaned_live_room,
                        )
                    )
            else:
                anomalies.append(
                    {
                        "type": "unparsed_live_room_url",
                        "playerId": player_id,
                        "url": cleaned_live_room,
                    }
                )

        if resolved_bili_uid or bili_room_id:
            canonical_space = (
                cleaned_bili_space
                or (f"https://space.bilibili.com/{resolved_bili_uid}" if resolved_bili_uid else None)
            )
            bili_account_id = resolved_bili_uid if resolved_bili_uid else f"room:{bili_room_id}"
            bili_primary_url = bili_live_room_url or canonical_space or ""
            bili_kind = (
                "live_room"
                if bili_live_room_url
                else ("space" if cleaned_bili_space else "uid_only")
            )
            register_account(
                build_account_record(
                    player_id=player_id,
                    player_name=player_name,
                    platform="bilibili",
                    account_id=bili_account_id,
                    account_kind=bili_kind,
                    url=bili_primary_url,
                    source="players.json",
                    bilibili_uid=resolved_bili_uid,
                    room_id=bili_room_id,
                    space_url=cleaned_bili_space,
                    live_room_url=bili_live_room_url,
                )
            )

    for featured in featured_channels:
        featured_player_id = featured.get("playerId", "").strip()
        featured_platform = featured.get("platform", "").strip().lower()
        featured_url = clean_url(featured.get("url", ""))
        featured_id = featured.get("id", "").strip() or None
        featured_name = featured.get("name", "").strip() or None

        if not featured_player_id:
            anomalies.append({"type": "featured_missing_player_id", "featuredId": featured_id})
            continue
        if featured_player_id not in player_index:
            anomalies.append(
                {
                    "type": "featured_unknown_player_id",
                    "playerId": featured_player_id,
                    "featuredId": featured_id,
                    "featuredName": featured_name,
                }
            )
            continue

        player_name = player_index[featured_player_id]["name"]

        if featured_platform == "bilibili":
            raw_uid = featured.get("bilibiliUid", "").strip()
            explicit_uid = raw_uid if DIGITS_ONLY_PATTERN.match(raw_uid) else None
            room_id = extract_bilibili_room_id(featured_url) if featured_url else None
            account_id = explicit_uid if explicit_uid else (f"room:{room_id}" if room_id else None)
            if not account_id:
                anomalies.append(
                    {
                        "type": "featured_missing_bilibili_id",
                        "playerId": featured_player_id,
                        "featuredId": featured_id,
                    }
                )
                continue
            register_account(
                build_account_record(
                    player_id=featured_player_id,
                    player_name=player_name,
                    platform="bilibili",
                    account_id=account_id,
                    account_kind="live_room" if room_id else "uid_only",
                    url=featured_url or f"https://space.bilibili.com/{explicit_uid}",
                    source="streamerTraffic.ts",
                    bilibili_uid=explicit_uid,
                    room_id=room_id,
                    live_room_url=featured_url if room_id else None,
                    featured_id=featured_id,
                    featured_name=featured_name,
                )
            )
        elif featured_platform == "twitch":
            twitch_login = (
                featured.get("twitchLogin", "").strip().lower()
                or (extract_twitch_login(featured_url) if featured_url else None)
            )
            if not twitch_login:
                anomalies.append(
                    {
                        "type": "featured_missing_twitch_login",
                        "playerId": featured_player_id,
                        "featuredId": featured_id,
                    }
                )
                continue
            register_account(
                build_account_record(
                    player_id=featured_player_id,
                    player_name=player_name,
                    platform="twitch",
                    account_id=twitch_login,
                    account_kind="live_channel",
                    url=featured_url or f"https://www.twitch.tv/{twitch_login}",
                    source="streamerTraffic.ts",
                    twitch_login=twitch_login,
                    featured_id=featured_id,
                    featured_name=featured_name,
                )
            )
        else:
            anomalies.append(
                {
                    "type": "featured_unsupported_platform",
                    "playerId": featured_player_id,
                    "platform": featured_platform,
                    "featuredId": featured_id,
                }
            )

    all_accounts = list(accounts_by_key.values())
    accounts_by_player: dict[str, list[dict[str, Any]]] = {
        player_id: [] for player_id in ordered_player_ids
    }
    for account in all_accounts:
        accounts_by_player[account["playerId"]].append(account)

    supported_accounts = [account for account in all_accounts if account["supported"]]
    unsupported_accounts = [account for account in all_accounts if not account["supported"]]

    player_summaries: list[dict[str, Any]] = []
    missing_entry_players: list[dict[str, Any]] = []
    players_with_supported = 0
    players_only_unsupported = 0

    for player_id in ordered_player_ids:
        player_meta = player_index[player_id]
        player_accounts = accounts_by_player[player_id]
        player_supported = [account for account in player_accounts if account["supported"]]
        player_unsupported = [account for account in player_accounts if not account["supported"]]

        if player_supported:
            status = "supported"
            players_with_supported += 1
        elif player_unsupported:
            status = "unsupported_only"
            players_only_unsupported += 1
        else:
            status = "no_live_entry"
            missing_entry_players.append(
                {
                    "playerId": player_id,
                    "playerName": player_meta["name"],
                    "reason": "no_live_entry",
                    "nonLiveLinks": player_non_live_links.get(player_id, []),
                }
            )

        player_summaries.append(
            {
                "playerId": player_id,
                "playerName": player_meta["name"],
                "status": status,
                "accountCount": len(player_accounts),
                "supportedAccounts": player_supported,
                "unsupportedAccounts": player_unsupported,
            }
        )

    platform_counts: dict[str, int] = {}
    for account in all_accounts:
        platform_name = account["platform"]
        platform_counts[platform_name] = platform_counts.get(platform_name, 0) + 1

    return {
        "mode": "offline_manifest",
        "sources": {
            "players": players_source,
            "featuredChannels": featured_source,
        },
        "summary": {
            "totalPlayers": len(ordered_player_ids),
            "playersWithSupportedAccounts": players_with_supported,
            "playersWithOnlyUnsupportedAccounts": players_only_unsupported,
            "playersWithoutLiveEntries": len(missing_entry_players),
            "totalAccounts": len(all_accounts),
            "supportedAccountCount": len(supported_accounts),
            "unsupportedAccountCount": len(unsupported_accounts),
            "featuredChannelsParsed": len(featured_channels),
            "deduplicatedMerges": deduplicated_merges,
            "platformCounts": dict(sorted(platform_counts.items())),
        },
        "supportedAccounts": supported_accounts,
        "unsupportedAccounts": unsupported_accounts,
        "missingEntryPlayers": missing_entry_players,
        "players": player_summaries,
        "anomalies": anomalies,
    }


def filter_manifest_by_player(manifest: dict[str, Any], player_id: str) -> dict[str, Any]:
    target = player_id.strip()
    matched_players = [
        entry for entry in manifest["players"] if entry["playerId"] == target
    ]
    if not matched_players:
        raise KeyError(f"Player not found: {target}")
    player_entry = matched_players[0]
    supported_accounts = player_entry["supportedAccounts"]
    unsupported_accounts = player_entry["unsupportedAccounts"]
    missing_entries = [
        entry
        for entry in manifest["missingEntryPlayers"]
        if entry["playerId"] == target
    ]
    filtered_anomalies = [
        entry for entry in manifest["anomalies"] if entry.get("playerId") == target
    ]
    platform_counts: dict[str, int] = {}
    for account in [*supported_accounts, *unsupported_accounts]:
        platform_name = account["platform"]
        platform_counts[platform_name] = platform_counts.get(platform_name, 0) + 1

    return {
        "mode": manifest["mode"],
        "filter": {"playerId": target},
        "sources": manifest["sources"],
        "summary": {
            "totalPlayers": 1,
            "playersWithSupportedAccounts": 1 if supported_accounts else 0,
            "playersWithOnlyUnsupportedAccounts": (
                1 if (not supported_accounts and unsupported_accounts) else 0
            ),
            "playersWithoutLiveEntries": len(missing_entries),
            "totalAccounts": len(supported_accounts) + len(unsupported_accounts),
            "supportedAccountCount": len(supported_accounts),
            "unsupportedAccountCount": len(unsupported_accounts),
            "platformCounts": dict(sorted(platform_counts.items())),
        },
        "supportedAccounts": supported_accounts,
        "unsupportedAccounts": unsupported_accounts,
        "missingEntryPlayers": missing_entries,
        "players": [player_entry],
        "anomalies": filtered_anomalies,
    }


def load_manifest(
    players_path: Path = DEFAULT_PLAYERS_PATH,
    featured_path: Path = DEFAULT_FEATURED_PATH,
) -> dict[str, Any]:
    players = load_players(players_path)
    featured = parse_featured_live_channels(featured_path.read_text(encoding="utf-8"))
    return build_manifest(
        players,
        featured,
        players_source=str(players_path),
        featured_source=str(featured_path),
    )


try:
    from scripts.stream_status_poller import (
        DEFAULT_MAX_WORKERS,
        DEFAULT_MIN_INTERVAL_SEC,
        DEFAULT_TIMEOUT_SEC,
        SUPPORTED_POLL_PLATFORMS,
        TwitchAuthConfig,
        poll_manifest,
    )
except ModuleNotFoundError:
    from stream_status_poller import (
        DEFAULT_MAX_WORKERS,
        DEFAULT_MIN_INTERVAL_SEC,
        DEFAULT_TIMEOUT_SEC,
        SUPPORTED_POLL_PLATFORMS,
        TwitchAuthConfig,
        poll_manifest,
    )


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build offline live-stream account manifest or poll public live/replay status."
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--list",
        action="store_true",
        help="Output the offline live-stream account manifest as JSON.",
    )
    mode_group.add_argument(
        "--poll",
        action="store_true",
        help="Poll supported public live/replay status endpoints using the manifest as input.",
    )
    scope_group = parser.add_mutually_exclusive_group()
    scope_group.add_argument(
        "--all",
        action="store_true",
        help="Target all players in the roster.",
    )
    scope_group.add_argument(
        "--player",
        type=str,
        help="Target a single playerId.",
    )
    parser.add_argument(
        "--platform",
        action="append",
        choices=SUPPORTED_POLL_PLATFORMS,
        help="Restrict --poll to specific supported platform(s) (repeatable).",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional max number of supported accounts to poll.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SEC,
        help=f"Per-request timeout in seconds (1-30, default {DEFAULT_TIMEOUT_SEC}).",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_MAX_WORKERS,
        help=f"Bounded worker count for --poll (1-4, default {DEFAULT_MAX_WORKERS}).",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=DEFAULT_MIN_INTERVAL_SEC,
        help=f"Minimum seconds between requests per platform (default {DEFAULT_MIN_INTERVAL_SEC}).",
    )
    parser.add_argument(
        "--players-file",
        type=Path,
        default=DEFAULT_PLAYERS_PATH,
        help="Path to players.json.",
    )
    parser.add_argument(
        "--featured-file",
        type=Path,
        default=DEFAULT_FEATURED_PATH,
        help="Path to streamerTraffic.ts.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_argument_parser()
    args = parser.parse_args(argv)

    if not args.list and not args.poll:
        parser.error("Specify either --list or --poll")
    if not args.all and not args.player:
        parser.error("Specify either --all or --player <playerId>")
    if not math.isfinite(args.timeout) or not (1.0 <= args.timeout <= 30.0):
        parser.error("--timeout must be between 1 and 30 seconds")
    if not (1 <= args.concurrency <= 4):
        parser.error("--concurrency must be between 1 and 4")
    if not math.isfinite(args.delay) or args.delay <= 0:
        parser.error("--delay must be a positive number")
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be >= 1")

    manifest = load_manifest(args.players_file, args.featured_file)
    if args.player:
        try:
            scoped = filter_manifest_by_player(manifest, args.player)
        except KeyError as exc:
            print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
            return 2
    else:
        scoped = manifest

    if args.poll:
        platforms = tuple(args.platform) if args.platform else SUPPORTED_POLL_PLATFORMS
        output = poll_manifest(
            scoped,
            platforms=platforms,
            limit=args.limit,
            timeout=args.timeout,
            max_workers=args.concurrency,
            min_interval_sec=args.delay,
        )
    else:
        output = scoped

    print(json.dumps(output, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
