#!/usr/bin/env python3
"""Read-only public live/replay status poller consuming the static manifest.

Uses only Python stdlib HTTP, bounded worker concurrency, and per-platform rate
limiting. Never reads private cookies, local credential stores, or signed stream
pull URLs, and never reports network/API/config failures as offline.
"""
from __future__ import annotations

import email.utils
import http.client
import json
import os
import socket
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional

BILI_BATCH_STATUS_ENDPOINT = (
    "https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids"
)
BILI_ROOM_INFO_ENDPOINT = "https://api.live.bilibili.com/room/v1/Room/get_info"
TWITCH_STREAMS_ENDPOINT = "https://api.twitch.tv/helix/streams"
TWITCH_USERS_ENDPOINT = "https://api.twitch.tv/helix/users"
TWITCH_VIDEOS_ENDPOINT = "https://api.twitch.tv/helix/videos"

DEFAULT_USER_AGENT = "ApexStudioStreamStatusPoller/1.0 (+public-readonly)"
DEFAULT_TIMEOUT_SEC = 8.0
DEFAULT_MAX_WORKERS = 2
DEFAULT_MIN_INTERVAL_SEC = 0.5
BILI_BATCH_CHUNK_SIZE = 20

UTC = timezone.utc
BEIJING_TZ = timezone(timedelta(hours=8))

SUPPORTED_POLL_PLATFORMS = ("bilibili", "twitch")


@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes
    headers: dict[str, str]


@dataclass(frozen=True)
class TwitchAuthConfig:
    """Explicit runtime OAuth credentials for official Twitch Helix API."""

    client_id: str
    bearer_token: str


HttpClient = Callable[
    [str, str, dict[str, str], Optional[bytes], float],
    HttpResponse,
]


def utc_now() -> datetime:
    return datetime.now(UTC)


def format_utc_iso(dt: datetime) -> str:
    return dt.astimezone(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sanitize_public_url(raw_url: str | None) -> str | None:
    if not isinstance(raw_url, str) or not raw_url.strip():
        return None
    parts = urllib.parse.urlsplit(raw_url.strip())
    if not parts.scheme or not parts.netloc:
        return None
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path.rstrip("/"), "", ""))


def parse_bilibili_live_time(raw_value: Any) -> str | None:
    """Normalize Bilibili live_time (Unix epoch seconds or UTC+8 string) to ISO UTC."""
    if raw_value is None or isinstance(raw_value, bool):
        return None
    if isinstance(raw_value, (int, float)):
        ts = int(raw_value)
        if ts <= 0:
            return None
        try:
            return format_utc_iso(datetime.fromtimestamp(ts, tz=UTC))
        except (OSError, OverflowError, ValueError):
            return None
    if isinstance(raw_value, str):
        text = raw_value.strip()
        if not text or text in {"0", "0000-00-00 00:00:00"}:
            return None
        if text.isdigit():
            return parse_bilibili_live_time(int(text))
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
            try:
                dt = datetime.strptime(text, fmt).replace(tzinfo=BEIJING_TZ)
                return format_utc_iso(dt)
            except ValueError:
                continue
        return parse_iso_timestamp(text)
    return None


def parse_iso_timestamp(raw_value: Any) -> str | None:
    if not isinstance(raw_value, str):
        return None
    text = raw_value.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return format_utc_iso(dt)


def build_ssl_context() -> ssl.SSLContext:
    """Create a strict TLS context, falling back to system CA bundle on macOS Python."""
    ctx = ssl.create_default_context()
    if ctx.cert_store_stats().get("x509_ca", 0) == 0:
        for candidate in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"):
            if os.path.isfile(candidate):
                ctx.load_verify_locations(cafile=candidate)
                break
    return ctx


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Disable automatic HTTP redirects to prevent HTTPS downgrade or auth header leakage."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def default_http_client(
    method: str,
    url: str,
    headers: dict[str, str],
    body: Optional[bytes],
    timeout: float,
) -> HttpResponse:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    ssl_ctx = build_ssl_context() if url.lower().startswith("https://") else None
    handlers: list[urllib.request.BaseHandler] = [_NoRedirectHandler()]
    if ssl_ctx is not None:
        handlers.append(urllib.request.HTTPSHandler(context=ssl_ctx))
    opener = urllib.request.build_opener(*handlers)
    try:
        with opener.open(req, timeout=timeout) as resp:
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return HttpResponse(status=int(resp.status), body=resp.read(), headers=resp_headers)
    except urllib.error.HTTPError as exc:
        resp_headers = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
        try:
            payload = exc.read()
        except Exception:
            payload = b""
        return HttpResponse(status=int(exc.code), body=payload, headers=resp_headers)


DEFAULT_RATE_LIMIT_COOLDOWN_SEC = 60.0


def _parse_retry_after_seconds(
    retry_after: str | None,
    *,
    default_sec: float = DEFAULT_RATE_LIMIT_COOLDOWN_SEC,
    now_fn: Callable[[], datetime] = utc_now,
) -> float:
    if not retry_after:
        return default_sec
    text = retry_after.strip()
    if not text:
        return default_sec
    try:
        seconds = float(text)
        if seconds > 0.0:
            return seconds
        return default_sec
    except ValueError:
        pass
    try:
        dt = email.utils.parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        delta = (dt.astimezone(UTC) - now_fn().astimezone(UTC)).total_seconds()
        return max(1.0, delta) if delta > 0.0 else default_sec
    except (TypeError, ValueError, OverflowError):
        return default_sec


class PlatformRateLimiter:
    """Thread-safe per-platform minimum request interval and 429 cooldown tracker."""

    def __init__(
        self,
        min_interval_sec: float,
        monotonic_fn: Callable[[], float] = time.monotonic,
        sleep_fn: Callable[[float], None] = time.sleep,
        default_cooldown_sec: float = DEFAULT_RATE_LIMIT_COOLDOWN_SEC,
    ) -> None:
        self._min_interval = max(0.0, float(min_interval_sec))
        self._monotonic = monotonic_fn
        self._sleep = sleep_fn
        self._default_cooldown_sec = max(1.0, float(default_cooldown_sec))
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}
        self._last_at: dict[str, float] = {}
        self._rate_limited: dict[str, tuple[float, str | None]] = {}

    def mark_rate_limited(self, platform: str, retry_after: str | None) -> None:
        cooldown_sec = _parse_retry_after_seconds(
            retry_after, default_sec=self._default_cooldown_sec
        )
        until = self._monotonic() + cooldown_sec
        with self._guard:
            existing = self._rate_limited.get(platform)
            if existing is None or until >= existing[0]:
                self._rate_limited[platform] = (until, retry_after)

    def get_rate_limited(self, platform: str) -> tuple[bool, str | None]:
        now = self._monotonic()
        with self._guard:
            entry = self._rate_limited.get(platform)
            if entry is None:
                return False, None
            until, retry_after = entry
            if now < until:
                return True, retry_after
            del self._rate_limited[platform]
            return False, None

    def acquire(self, platform: str) -> None:
        with self._guard:
            plat_lock = self._locks.setdefault(platform, threading.Lock())
        with plat_lock:
            now = self._monotonic()
            prev = self._last_at.get(platform)
            if prev is not None and self._min_interval > 0.0:
                wait = self._min_interval - (now - prev)
                if wait > 0.0:
                    self._sleep(wait)
                    now = self._monotonic()
            self._last_at[platform] = now


def _extract_retry_after(headers: dict[str, str]) -> str | None:
    for key, value in headers.items():
        if key.lower() == "retry-after" and value is not None:
            cleaned = str(value).strip()
            if cleaned:
                return cleaned
    return None


def _request_json(
    *,
    platform: str,
    method: str,
    url: str,
    endpoint_label: str,
    headers: dict[str, str],
    body: bytes | None,
    timeout: float,
    http_client: HttpClient,
    rate_limiter: PlatformRateLimiter,
    checked_at: str,
) -> tuple[dict[str, Any] | None, str | None, dict[str, Any]]:
    """Perform a rate-limited JSON request and return (payload, error_reason, evidence)."""
    evidence: dict[str, Any] = {
        "endpoint": endpoint_label,
        "method": method,
        "checkedAt": checked_at,
    }
    is_limited, cached_retry_after = rate_limiter.get_rate_limited(platform)
    if is_limited:
        evidence["rateLimitCooldown"] = True
        if cached_retry_after:
            evidence["retryAfter"] = cached_retry_after
        return None, "rate_limited", evidence

    rate_limiter.acquire(platform)
    try:
        resp = http_client(method, url, headers, body, timeout)
    except (TimeoutError, socket.timeout) as exc:
        evidence["error"] = f"timeout: {exc}"
        return None, "timeout", evidence
    except ssl.SSLError as exc:
        evidence["error"] = f"tls_error: {exc}"
        return None, "tls_error", evidence
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, (TimeoutError, socket.timeout)):
            evidence["error"] = f"timeout: {exc.reason}"
            return None, "timeout", evidence
        if isinstance(exc.reason, ssl.SSLError):
            evidence["error"] = f"tls_error: {exc.reason}"
            return None, "tls_error", evidence
        evidence["error"] = f"network_error: {exc.reason}"
        return None, "network_error", evidence
    except (OSError, http.client.HTTPException) as exc:
        evidence["error"] = f"network_error: {exc}"
        return None, "network_error", evidence

    evidence["httpStatus"] = resp.status
    retry_after = _extract_retry_after(resp.headers)
    if retry_after:
        evidence["retryAfter"] = retry_after

    if resp.status == 429:
        rate_limiter.mark_rate_limited(platform, retry_after)
        return None, "rate_limited", evidence
    if resp.status in (401, 403):
        return None, "auth_failed", evidence
    if resp.status != 200:
        return None, "http_error", evidence

    try:
        parsed = json.loads(resp.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        evidence["error"] = f"invalid_json: {exc}"
        return None, "invalid_response", evidence

    if not isinstance(parsed, dict):
        evidence["error"] = "expected JSON object"
        return None, "invalid_response", evidence

    return parsed, None, evidence


def _base_account_result(
    account: dict[str, Any],
    *,
    status: str,
    reason: str,
    replay_status: str,
    replay_reason: str | None,
    checked_at: str,
    evidence: dict[str, Any],
    room_id: str | None = None,
    title: str | None = None,
    category: str | None = None,
    live_started_at: str | None = None,
    latest_replay: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "playerId": account["playerId"],
        "playerName": account["playerName"],
        "platform": account["platform"],
        "accountId": account["accountId"],
        "accountKind": account["accountKind"],
        "url": account.get("url", ""),
        "status": status,
        "reason": reason,
        "replayStatus": replay_status,
        "replayReason": replay_reason,
        "roomId": room_id if room_id is not None else account.get("roomId"),
        "title": title,
        "category": category,
        "liveStartedAt": live_started_at,
        "latestReplay": latest_replay,
        "checkedAt": checked_at,
        "evidence": evidence,
    }


def _normalize_bili_room_payload(
    account: dict[str, Any],
    room_payload: dict[str, Any],
    *,
    checked_at: str,
    evidence: dict[str, Any],
) -> dict[str, Any]:
    raw_status = room_payload.get("live_status")
    ev = dict(evidence)
    ev["rawLiveStatus"] = raw_status

    room_id_val = room_payload.get("room_id")
    room_id = (
        str(room_id_val)
        if isinstance(room_id_val, int) and not isinstance(room_id_val, bool) and room_id_val > 0
        else account.get("roomId")
    )
    short_id = room_payload.get("short_id")
    if isinstance(short_id, int) and not isinstance(short_id, bool) and short_id > 0:
        ev["shortId"] = str(short_id)
    if room_id:
        ev["roomId"] = room_id

    title_raw = room_payload.get("title")
    title = title_raw.strip() if isinstance(title_raw, str) and title_raw.strip() else None
    area_raw = room_payload.get("area_v2_name") or room_payload.get("area_name")
    category = area_raw.strip() if isinstance(area_raw, str) and area_raw.strip() else None

    if isinstance(raw_status, bool) or not isinstance(raw_status, int):
        return _base_account_result(
            account,
            status="unknown",
            reason="unrecognized_live_status",
            replay_status="unknown",
            replay_reason="unrecognized_live_status",
            checked_at=checked_at,
            evidence=ev,
            room_id=room_id,
            title=title,
            category=category,
        )

    if raw_status == 1:
        live_started_at = parse_bilibili_live_time(room_payload.get("live_time"))
        return _base_account_result(
            account,
            status="live",
            reason="ok",
            replay_status="not_applicable",
            replay_reason="currently_live",
            checked_at=checked_at,
            evidence=ev,
            room_id=room_id,
            title=title,
            category=category,
            live_started_at=live_started_at,
        )

    if raw_status == 2:
        live_started_at = parse_bilibili_live_time(room_payload.get("live_time"))
        return _base_account_result(
            account,
            status="replay",
            reason="ok",
            replay_status="active_channel_replay",
            replay_reason="bilibili_live_status_2_round_play",
            checked_at=checked_at,
            evidence=ev,
            room_id=room_id,
            title=title,
            category=category,
            live_started_at=live_started_at,
        )

    if raw_status == 0:
        return _base_account_result(
            account,
            status="offline",
            reason="ok",
            replay_status="unknown",
            replay_reason="bilibili_public_vod_unavailable_without_signing",
            checked_at=checked_at,
            evidence=ev,
            room_id=room_id,
            title=title,
            category=category,
            live_started_at=None,
        )

    return _base_account_result(
        account,
        status="unknown",
        reason="unrecognized_live_status",
        replay_status="unknown",
        replay_reason="unrecognized_live_status",
        checked_at=checked_at,
        evidence=ev,
        room_id=room_id,
        title=title,
        category=category,
    )


def _poll_bilibili_room_info(
    account: dict[str, Any],
    room_id: str,
    *,
    timeout: float,
    http_client: HttpClient,
    rate_limiter: PlatformRateLimiter,
    checked_at: str,
) -> dict[str, Any]:
    query = urllib.parse.urlencode({"room_id": room_id})
    url = f"{BILI_ROOM_INFO_ENDPOINT}?{query}"
    headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "application/json",
    }
    payload, err_reason, evidence = _request_json(
        platform="bilibili",
        method="GET",
        url=url,
        endpoint_label=BILI_ROOM_INFO_ENDPOINT,
        headers=headers,
        body=None,
        timeout=timeout,
        http_client=http_client,
        rate_limiter=rate_limiter,
        checked_at=checked_at,
    )
    if err_reason or payload is None:
        return _base_account_result(
            account,
            status="unknown",
            reason=err_reason or "invalid_response",
            replay_status="unknown",
            replay_reason=err_reason or "invalid_response",
            checked_at=checked_at,
            evidence=evidence,
            room_id=room_id,
        )

    api_code = payload.get("code")
    evidence["apiCode"] = api_code
    if api_code != 0:
        if isinstance(payload.get("message"), str) and payload["message"].strip():
            evidence["apiMessage"] = payload["message"].strip()[:160]
        return _base_account_result(
            account,
            status="unknown",
            reason="api_error",
            replay_status="unknown",
            replay_reason="api_error",
            checked_at=checked_at,
            evidence=evidence,
            room_id=room_id,
        )

    room_data = payload.get("data")
    if not isinstance(room_data, dict):
        return _base_account_result(
            account,
            status="unknown",
            reason="invalid_response",
            replay_status="unknown",
            replay_reason="invalid_response",
            checked_at=checked_at,
            evidence=evidence,
            room_id=room_id,
        )

    return _normalize_bili_room_payload(
        account,
        room_data,
        checked_at=checked_at,
        evidence=evidence,
    )


def _poll_bilibili_accounts(
    accounts: list[dict[str, Any]],
    *,
    timeout: float,
    http_client: HttpClient,
    rate_limiter: PlatformRateLimiter,
    now_fn: Callable[[], datetime],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    uid_accounts: list[tuple[str, dict[str, Any]]] = []
    room_only_accounts: list[tuple[str, dict[str, Any]]] = []

    for account in accounts:
        raw_uid = str(account.get("bilibiliUid") or "").strip()
        raw_room = str(account.get("roomId") or "").strip()
        if raw_uid.isdigit():
            uid_accounts.append((raw_uid, account))
        elif raw_room.isdigit():
            room_only_accounts.append((raw_room, account))
        else:
            checked_at = format_utc_iso(now_fn())
            results.append(
                _base_account_result(
                    account,
                    status="unknown",
                    reason="missing_bilibili_identifier",
                    replay_status="unknown",
                    replay_reason="missing_bilibili_identifier",
                    checked_at=checked_at,
                    evidence={"checkedAt": checked_at},
                )
            )

    for idx in range(0, len(uid_accounts), BILI_BATCH_CHUNK_SIZE):
        chunk = uid_accounts[idx : idx + BILI_BATCH_CHUNK_SIZE]
        uids_int = sorted({int(uid) for uid, _ in chunk})
        checked_at = format_utc_iso(now_fn())
        body = json.dumps({"uids": uids_int}).encode("utf-8")
        headers = {
            "User-Agent": DEFAULT_USER_AGENT,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        payload, err_reason, batch_evidence = _request_json(
            platform="bilibili",
            method="POST",
            url=BILI_BATCH_STATUS_ENDPOINT,
            endpoint_label=BILI_BATCH_STATUS_ENDPOINT,
            headers=headers,
            body=body,
            timeout=timeout,
            http_client=http_client,
            rate_limiter=rate_limiter,
            checked_at=checked_at,
        )

        if err_reason or payload is None:
            for _, account in chunk:
                results.append(
                    _base_account_result(
                        account,
                        status="unknown",
                        reason=err_reason or "invalid_response",
                        replay_status="unknown",
                        replay_reason=err_reason or "invalid_response",
                        checked_at=checked_at,
                        evidence=dict(batch_evidence),
                    )
                )
            continue

        api_code = payload.get("code")
        batch_evidence["apiCode"] = api_code
        if api_code != 0:
            if isinstance(payload.get("message"), str) and payload["message"].strip():
                batch_evidence["apiMessage"] = payload["message"].strip()[:160]
            for _, account in chunk:
                results.append(
                    _base_account_result(
                        account,
                        status="unknown",
                        reason="api_error",
                        replay_status="unknown",
                        replay_reason="api_error",
                        checked_at=checked_at,
                        evidence=dict(batch_evidence),
                    )
                )
            continue

        data_map = payload.get("data")
        if not isinstance(data_map, dict):
            # Bilibili returns [] when none of the requested UIDs have a live room.
            if data_map == []:
                data_map = {}
            else:
                for _, account in chunk:
                    results.append(
                        _base_account_result(
                            account,
                            status="unknown",
                            reason="invalid_response",
                            replay_status="unknown",
                            replay_reason="invalid_response",
                            checked_at=checked_at,
                            evidence=dict(batch_evidence),
                        )
                    )
                continue

        for uid_str, account in chunk:
            room_payload = data_map.get(uid_str)
            if isinstance(room_payload, dict):
                ev = dict(batch_evidence)
                ev["uidPresent"] = True
                results.append(
                    _normalize_bili_room_payload(
                        account,
                        room_payload,
                        checked_at=checked_at,
                        evidence=ev,
                    )
                )
                continue

            fallback_room = str(account.get("roomId") or "").strip()
            if fallback_room.isdigit():
                results.append(
                    _poll_bilibili_room_info(
                        account,
                        fallback_room,
                        timeout=timeout,
                        http_client=http_client,
                        rate_limiter=rate_limiter,
                        checked_at=format_utc_iso(now_fn()),
                    )
                )
            else:
                ev = dict(batch_evidence)
                ev["uidPresent"] = False
                results.append(
                    _base_account_result(
                        account,
                        status="unknown",
                        reason="bilibili_room_not_found",
                        replay_status="unknown",
                        replay_reason="bilibili_room_not_found",
                        checked_at=checked_at,
                        evidence=ev,
                    )
                )

    for room_id, account in room_only_accounts:
        results.append(
            _poll_bilibili_room_info(
                account,
                room_id,
                timeout=timeout,
                http_client=http_client,
                rate_limiter=rate_limiter,
                checked_at=format_utc_iso(now_fn()),
            )
        )

    return results


def _poll_twitch_account(
    account: dict[str, Any],
    *,
    twitch_auth: TwitchAuthConfig | None,
    timeout: float,
    http_client: HttpClient,
    rate_limiter: PlatformRateLimiter,
    now_fn: Callable[[], datetime],
) -> dict[str, Any]:
    checked_at = format_utc_iso(now_fn())
    login = str(account.get("twitchLogin") or account.get("accountId") or "").strip().lower()
    if not login:
        return _base_account_result(
            account,
            status="unknown",
            reason="missing_twitch_login",
            replay_status="unknown",
            replay_reason="missing_twitch_login",
            checked_at=checked_at,
            evidence={"checkedAt": checked_at},
        )

    if twitch_auth is None or not twitch_auth.client_id.strip() or not twitch_auth.bearer_token.strip():
        return _base_account_result(
            account,
            status="unknown",
            reason="config_required",
            replay_status="unknown",
            replay_reason="config_required",
            checked_at=checked_at,
            evidence={
                "endpoint": TWITCH_STREAMS_ENDPOINT,
                "method": "GET",
                "authRequired": True,
                "checkedAt": checked_at,
                "detail": (
                    "Official Twitch Helix API (/helix/streams and /helix/videos) requires "
                    "OAuth Client-Id and Bearer token; unauthenticated requests are not supported."
                ),
            },
        )

    headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "application/json",
        "Client-Id": twitch_auth.client_id.strip(),
        "Authorization": f"Bearer {twitch_auth.bearer_token.strip()}",
    }
    streams_url = f"{TWITCH_STREAMS_ENDPOINT}?{urllib.parse.urlencode({'user_login': login})}"
    payload, err_reason, evidence = _request_json(
        platform="twitch",
        method="GET",
        url=streams_url,
        endpoint_label=TWITCH_STREAMS_ENDPOINT,
        headers=headers,
        body=None,
        timeout=timeout,
        http_client=http_client,
        rate_limiter=rate_limiter,
        checked_at=checked_at,
    )
    if err_reason or payload is None:
        return _base_account_result(
            account,
            status="unknown",
            reason=err_reason or "invalid_response",
            replay_status="unknown",
            replay_reason=err_reason or "invalid_response",
            checked_at=checked_at,
            evidence=evidence,
        )

    stream_list = payload.get("data")
    if not isinstance(stream_list, list):
        return _base_account_result(
            account,
            status="unknown",
            reason="invalid_response",
            replay_status="unknown",
            replay_reason="invalid_response",
            checked_at=checked_at,
            evidence=evidence,
        )

    live_stream = next(
        (
            item
            for item in stream_list
            if isinstance(item, dict) and str(item.get("type") or "").lower() == "live"
        ),
        None,
    )
    if live_stream is not None:
        started_at = parse_iso_timestamp(live_stream.get("started_at"))
        title_raw = live_stream.get("title")
        title = title_raw.strip() if isinstance(title_raw, str) and title_raw.strip() else None
        game_raw = live_stream.get("game_name")
        category = game_raw.strip() if isinstance(game_raw, str) and game_raw.strip() else None
        evidence["streamId"] = str(live_stream.get("id") or "") or None
        return _base_account_result(
            account,
            status="live",
            reason="ok",
            replay_status="not_applicable",
            replay_reason="currently_live",
            checked_at=checked_at,
            evidence=evidence,
            title=title,
            category=category,
            live_started_at=started_at,
        )

    if stream_list:
        evidence["rawStreamTypes"] = [
            item.get("type") if isinstance(item, dict) else type(item).__name__
            for item in stream_list[:5]
        ]
        return _base_account_result(
            account,
            status="unknown",
            reason="unrecognized_stream_type",
            replay_status="unknown",
            replay_reason="unrecognized_stream_type",
            checked_at=checked_at,
            evidence=evidence,
        )

    # Confirmed offline via Helix /streams; optionally check latest archived replay.
    users_url = f"{TWITCH_USERS_ENDPOINT}?{urllib.parse.urlencode({'login': login})}"
    user_payload, user_err, user_evidence = _request_json(
        platform="twitch",
        method="GET",
        url=users_url,
        endpoint_label=TWITCH_USERS_ENDPOINT,
        headers=headers,
        body=None,
        timeout=timeout,
        http_client=http_client,
        rate_limiter=rate_limiter,
        checked_at=checked_at,
    )
    if user_err or user_payload is None or not isinstance(user_payload.get("data"), list):
        evidence["replayEvidence"] = user_evidence
        return _base_account_result(
            account,
            status="offline",
            reason="ok",
            replay_status="unknown",
            replay_reason=user_err or "invalid_response",
            checked_at=checked_at,
            evidence=evidence,
        )

    users = user_payload["data"]
    user_id = str(users[0].get("id") or "").strip() if users and isinstance(users[0], dict) else ""
    if not user_id:
        evidence["replayEvidence"] = user_evidence
        return _base_account_result(
            account,
            status="unknown",
            reason="twitch_user_not_found",
            replay_status="unknown",
            replay_reason="twitch_user_not_found",
            checked_at=checked_at,
            evidence=evidence,
        )

    videos_query = urllib.parse.urlencode(
        {"user_id": user_id, "type": "archive", "first": "1"}
    )
    videos_url = f"{TWITCH_VIDEOS_ENDPOINT}?{videos_query}"
    vid_payload, vid_err, vid_evidence = _request_json(
        platform="twitch",
        method="GET",
        url=videos_url,
        endpoint_label=TWITCH_VIDEOS_ENDPOINT,
        headers=headers,
        body=None,
        timeout=timeout,
        http_client=http_client,
        rate_limiter=rate_limiter,
        checked_at=checked_at,
    )
    evidence["replayEvidence"] = vid_evidence
    if vid_err or vid_payload is None or not isinstance(vid_payload.get("data"), list):
        return _base_account_result(
            account,
            status="offline",
            reason="ok",
            replay_status="unknown",
            replay_reason=vid_err or "invalid_response",
            checked_at=checked_at,
            evidence=evidence,
        )

    archives = vid_payload["data"]
    if not archives or not isinstance(archives[0], dict):
        return _base_account_result(
            account,
            status="offline",
            reason="ok",
            replay_status="none",
            replay_reason="no_public_archive",
            checked_at=checked_at,
            evidence=evidence,
        )

    latest = archives[0]
    replay_obj = {
        "videoId": str(latest.get("id") or "") or None,
        "title": str(latest.get("title") or "").strip() or None,
        "createdAt": parse_iso_timestamp(latest.get("created_at")),
        "publishedAt": parse_iso_timestamp(latest.get("published_at")),
        "duration": str(latest.get("duration") or "").strip() or None,
        "url": sanitize_public_url(latest.get("url")),
    }
    return _base_account_result(
        account,
        status="offline",
        reason="ok",
        replay_status="available",
        replay_reason="ok",
        checked_at=checked_at,
        evidence=evidence,
        latest_replay=replay_obj,
    )


def _poll_twitch_accounts(
    accounts: list[dict[str, Any]],
    *,
    twitch_auth: TwitchAuthConfig | None,
    timeout: float,
    http_client: HttpClient,
    rate_limiter: PlatformRateLimiter,
    now_fn: Callable[[], datetime],
) -> list[dict[str, Any]]:
    return [
        _poll_twitch_account(
            account,
            twitch_auth=twitch_auth,
            timeout=timeout,
            http_client=http_client,
            rate_limiter=rate_limiter,
            now_fn=now_fn,
        )
        for account in accounts
    ]


def poll_manifest(
    manifest: dict[str, Any],
    *,
    platforms: tuple[str, ...] = SUPPORTED_POLL_PLATFORMS,
    limit: int | None = None,
    timeout: float = DEFAULT_TIMEOUT_SEC,
    max_workers: int = DEFAULT_MAX_WORKERS,
    min_interval_sec: float = DEFAULT_MIN_INTERVAL_SEC,
    twitch_auth: TwitchAuthConfig | None = None,
    http_client: HttpClient = default_http_client,
    rate_limiter: PlatformRateLimiter | None = None,
    now_fn: Callable[[], datetime] = utc_now,
    monotonic_fn: Callable[[], float] = time.monotonic,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """Poll live/replay status strictly for accounts present in `manifest`."""
    bounded_timeout = max(1.0, min(30.0, float(timeout)))
    bounded_workers = max(1, min(4, int(max_workers)))
    bounded_interval = max(0.0, float(min_interval_sec))
    selected_platforms = tuple(
        dict.fromkeys(p.strip().lower() for p in platforms if p.strip().lower() in SUPPORTED_POLL_PLATFORMS)
    )
    if not selected_platforms:
        raise ValueError(f"platforms must include at least one of {SUPPORTED_POLL_PLATFORMS}")

    seen_supported: dict[tuple[str, str, str], dict[str, Any]] = {}
    for account in manifest.get("supportedAccounts", []):
        if account.get("platform") not in selected_platforms:
            continue
        dedup_key = (account["playerId"], account["platform"], account["accountId"])
        if dedup_key not in seen_supported:
            seen_supported[dedup_key] = account
    supported_source = list(seen_supported.values())
    supported_source.sort(key=lambda a: (a["playerId"], a["platform"], a["accountId"]))
    if limit is not None:
        if limit < 0:
            raise ValueError("limit must be >= 0")
        supported_source = supported_source[:limit]

    unsupported_source = list(manifest.get("unsupportedAccounts", []))
    unsupported_source.sort(key=lambda a: (a["playerId"], a["platform"], a["accountId"]))
    missing_entries = list(manifest.get("missingEntryPlayers", []))

    if rate_limiter is None:
        rate_limiter = PlatformRateLimiter(
            bounded_interval,
            monotonic_fn=monotonic_fn,
            sleep_fn=sleep_fn,
        )
    checked_at = format_utc_iso(now_fn())

    bili_targets = [a for a in supported_source if a["platform"] == "bilibili"]
    twitch_targets = [a for a in supported_source if a["platform"] == "twitch"]

    polled_results: list[dict[str, Any]] = []
    if bounded_workers == 1 or not (bili_targets and twitch_targets):
        if bili_targets:
            polled_results.extend(
                _poll_bilibili_accounts(
                    bili_targets,
                    timeout=bounded_timeout,
                    http_client=http_client,
                    rate_limiter=rate_limiter,
                    now_fn=now_fn,
                )
            )
        if twitch_targets:
            polled_results.extend(
                _poll_twitch_accounts(
                    twitch_targets,
                    twitch_auth=twitch_auth,
                    timeout=bounded_timeout,
                    http_client=http_client,
                    rate_limiter=rate_limiter,
                    now_fn=now_fn,
                )
            )
    else:
        with ThreadPoolExecutor(max_workers=bounded_workers) as executor:
            bili_future = executor.submit(
                _poll_bilibili_accounts,
                bili_targets,
                timeout=bounded_timeout,
                http_client=http_client,
                rate_limiter=rate_limiter,
                now_fn=now_fn,
            )
            twitch_future = executor.submit(
                _poll_twitch_accounts,
                twitch_targets,
                twitch_auth=twitch_auth,
                timeout=bounded_timeout,
                http_client=http_client,
                rate_limiter=rate_limiter,
                now_fn=now_fn,
            )
            polled_results.extend(bili_future.result())
            polled_results.extend(twitch_future.result())

    unsupported_results = [
        _base_account_result(
            account,
            status="unsupported_platform",
            reason="unsupported_platform",
            replay_status="unsupported_platform",
            replay_reason="unsupported_platform",
            checked_at=checked_at,
            evidence={
                "checkedAt": checked_at,
                "detail": f"Platform '{account['platform']}' is not enabled in public API poller.",
            },
        )
        for account in unsupported_source
    ]

    all_account_results = [*polled_results, *unsupported_results]
    all_account_results.sort(key=lambda a: (a["playerId"], a["platform"], a["accountId"]))

    status_counts: dict[str, int] = {
        "live": 0,
        "replay": 0,
        "offline": 0,
        "unknown": 0,
        "unsupported_platform": 0,
        "no_live_entry": len(missing_entries),
    }
    replay_status_counts: dict[str, int] = {}
    for row in all_account_results:
        st = row["status"]
        status_counts[st] = status_counts.get(st, 0) + 1
        rst = row["replayStatus"]
        replay_status_counts[rst] = replay_status_counts.get(rst, 0) + 1

    twitch_configured = bool(
        twitch_auth and twitch_auth.client_id.strip() and twitch_auth.bearer_token.strip()
    )

    output: dict[str, Any] = {
        "mode": "public_live_poll",
        "checkedAt": checked_at,
        "sources": manifest.get("sources", {}),
        "limits": {
            "timeoutSec": bounded_timeout,
            "maxWorkers": bounded_workers,
            "minIntervalSec": bounded_interval,
            "platforms": list(selected_platforms),
            "limit": limit,
        },
        "platformCapabilities": {
            "bilibili": {
                "liveStatus": "official_public_api",
                "replayStatus": "live_room_replay_only",
                "endpoints": [BILI_BATCH_STATUS_ENDPOINT, BILI_ROOM_INFO_ENDPOINT],
                "limitations": (
                    "Official public read-only room API reports live (1), channel replay/round-play (2), "
                    "and offline (0). Offline VOD archive listing requires signed endpoints and is left unknown."
                ),
            },
            "twitch": {
                "liveStatus": "official_helix_configured" if twitch_configured else "config_required",
                "replayStatus": "official_helix_configured" if twitch_configured else "config_required",
                "endpoints": [
                    TWITCH_STREAMS_ENDPOINT,
                    TWITCH_USERS_ENDPOINT,
                    TWITCH_VIDEOS_ENDPOINT,
                ],
                "limitations": (
                    "Official Twitch Helix API requires OAuth Client-Id and Bearer token; "
                    "without explicit runtime configuration, accounts return unknown (config_required)."
                ),
            },
        },
        "summary": {
            "totalPlayers": manifest.get("summary", {}).get("totalPlayers", 0),
            "polledAccounts": len(polled_results),
            "unsupportedAccounts": len(unsupported_results),
            "missingEntryPlayers": len(missing_entries),
            "statusCounts": status_counts,
            "replayStatusCounts": dict(sorted(replay_status_counts.items())),
        },
        "accounts": all_account_results,
        "missingEntryPlayers": missing_entries,
    }
    if "filter" in manifest:
        output["filter"] = manifest["filter"]
    return output
