#!/usr/bin/env python3
"""Pure offline unit tests for scripts/stream_status_poller.py backend."""
from __future__ import annotations

import http.client
import json
import ssl
import threading
import time
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timezone
from unittest import mock

from scripts import stream_status_poller as poller


def _make_manifest(supported_accounts: list[dict]) -> dict:
    return {
        "supportedAccounts": supported_accounts,
        "unsupportedAccounts": [],
        "missingEntryPlayers": [],
        "summary": {"totalPlayers": len(supported_accounts)},
    }


def _bili_account(
    player_id: str, *, uid: str | None = None, room_id: str | None = None
) -> dict:
    acc = {
        "playerId": player_id,
        "playerName": player_id.upper(),
        "platform": "bilibili",
        "accountId": uid or room_id or player_id,
        "accountKind": "live_room",
        "url": "",
    }
    if uid is not None:
        acc["bilibiliUid"] = uid
    if room_id is not None:
        acc["roomId"] = room_id
    return acc


def _twitch_account(player_id: str, login: str) -> dict:
    return {
        "playerId": player_id,
        "playerName": player_id.upper(),
        "platform": "twitch",
        "accountId": login,
        "accountKind": "channel",
        "twitchLogin": login,
        "url": "",
    }


def _json_resp(
    status: int, payload: object, headers: dict[str, str] | None = None
) -> poller.HttpResponse:
    return poller.HttpResponse(
        status=status,
        body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=dict(headers or {}),
    )


class TestStreamStatusPollerBackend(unittest.TestCase):
    def setUp(self) -> None:
        self.fixed_now = lambda: datetime(2026, 12, 31, 1, 30, 0, tzinfo=timezone.utc)
        self.dummy_twitch_auth = poller.TwitchAuthConfig(
            client_id="DUMMY_OFFLINE_CLIENT_ID",
            bearer_token="DUMMY_OFFLINE_BEARER_TOKEN",
        )

    def test_baseline_rate_limiter_enforces_min_interval_and_idempotency(self) -> None:
        clock = [100.0]
        sleeps: list[float] = []

        def fake_monotonic() -> float:
            return clock[0]

        def fake_sleep(sec: float) -> None:
            sleeps.append(sec)
            clock[0] += sec

        manifest = _make_manifest(
            [
                _bili_account("b1", room_id="111"),
                _bili_account("b2", room_id="222"),
            ]
        )

        def fake_bili(method, url, headers, body, timeout):
            return _json_resp(
                200,
                {
                    "code": 0,
                    "data": {
                        "room_id": 111 if "111" in url else 222,
                        "live_status": 0,
                        "title": "Idle",
                        "live_time": "0000-00-00 00:00:00",
                    },
                },
            )

        run1 = poller.poll_manifest(
            manifest,
            http_client=fake_bili,
            now_fn=self.fixed_now,
            min_interval_sec=0.5,
            monotonic_fn=fake_monotonic,
            sleep_fn=fake_sleep,
        )
        self.assertEqual(sleeps, [0.5])
        self.assertEqual(run1["limits"]["minIntervalSec"], 0.5)
        self.assertEqual(run1["summary"]["statusCounts"]["offline"], 2)

    def test_baseline_twitch_unconfigured_no_network(self) -> None:
        manifest = _make_manifest([_twitch_account("t1", "demo_login")])

        def fail_if_called(*args):
            raise AssertionError("network must not be called when Twitch auth is unconfigured")

        res = poller.poll_manifest(
            manifest,
            http_client=fail_if_called,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        row = res["accounts"][0]
        self.assertEqual(row["status"], "unknown")
        self.assertEqual(row["reason"], "config_required")

    def test_baseline_ssl_context_strict_verification(self) -> None:
        ctx = poller.build_ssl_context()
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)

    def test_429_short_circuits_subsequent_same_platform_requests_bilibili_rooms(self) -> None:
        manifest = _make_manifest(
            [
                _bili_account("b1", room_id="9001"),
                _bili_account("b2", room_id="9002"),
            ]
        )
        calls: list[str] = []

        def fake_http(method, url, headers, body, timeout):
            calls.append(url)
            return _json_resp(429, {"message": "slow down"}, {"retry-after": "60"})

        res = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.5,
            monotonic_fn=lambda: 100.0,
            sleep_fn=lambda _: None,
        )
        self.assertEqual(len(calls), 1)
        for row in res["accounts"]:
            self.assertEqual(row["status"], "unknown")
            self.assertEqual(row["reason"], "rate_limited")
            self.assertEqual(row["evidence"].get("retryAfter"), "60")
        self.assertTrue(res["accounts"][1]["evidence"].get("rateLimitCooldown"))

    def test_429_short_circuits_subsequent_same_platform_requests_bilibili_batches(self) -> None:
        manifest = _make_manifest(
            [_bili_account(f"p{i:02d}", uid=str(1000 + i)) for i in range(21)]
        )
        calls: list[str] = []

        def fake_http(method, url, headers, body, timeout):
            calls.append(url)
            return _json_resp(429, {"message": "rate limited"}, {"Retry-After": "30"})

        res = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.5,
            monotonic_fn=lambda: 100.0,
            sleep_fn=lambda _: None,
        )
        self.assertEqual(len(calls), 1)
        self.assertEqual(res["summary"]["statusCounts"]["unknown"], 21)
        self.assertEqual(res["summary"]["statusCounts"]["offline"], 0)
        for row in res["accounts"]:
            self.assertEqual(row["reason"], "rate_limited")
            self.assertEqual(row["evidence"].get("retryAfter"), "30")

    def test_429_on_twitch_short_circuits_twitch_only_without_blocking_bilibili(self) -> None:
        manifest = _make_manifest(
            [
                _bili_account("b1", uid="1001", room_id="9001"),
                _twitch_account("t1", "alpha"),
                _twitch_account("t2", "beta"),
            ]
        )
        bili_calls: list[str] = []
        twitch_calls: list[str] = []

        def fake_http(method, url, headers, body, timeout):
            if url.startswith(poller.TWITCH_STREAMS_ENDPOINT):
                twitch_calls.append(url)
                return _json_resp(429, {"error": "Too Many Requests"}, {"Retry-After": "120"})
            bili_calls.append(url)
            return _json_resp(
                200,
                {
                    "code": 0,
                    "data": {
                        "1001": {
                            "room_id": 9001,
                            "live_status": 1,
                            "title": "Bili Live",
                            "area_v2_name": "APEX",
                            "live_time": 1767011953,
                        }
                    },
                },
            )

        res = poller.poll_manifest(
            manifest,
            twitch_auth=self.dummy_twitch_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            max_workers=2,
            min_interval_sec=0.0,
        )
        self.assertEqual(len(bili_calls), 1)
        self.assertEqual(len(twitch_calls), 1)
        by_player = {row["playerId"]: row for row in res["accounts"]}
        self.assertEqual(by_player["b1"]["status"], "live")
        self.assertEqual(by_player["t1"]["status"], "unknown")
        self.assertEqual(by_player["t1"]["reason"], "rate_limited")
        self.assertEqual(by_player["t2"]["status"], "unknown")
        self.assertEqual(by_player["t2"]["reason"], "rate_limited")
        self.assertTrue(by_player["t2"]["evidence"].get("rateLimitCooldown"))

    def test_retry_after_header_case_insensitive(self) -> None:
        manifest = _make_manifest([_bili_account("p1", uid="1001")])

        def fake_http(method, url, headers, body, timeout):
            return _json_resp(429, {"error": "slow"}, {"Retry-After": "45"})

        res = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        row = res["accounts"][0]
        self.assertEqual(row["status"], "unknown")
        self.assertEqual(row["reason"], "rate_limited")
        self.assertEqual(row["evidence"].get("retryAfter"), "45")

    def test_http_protocol_exceptions_return_unknown_without_crash_or_retry(self) -> None:
        manifest = _make_manifest([_bili_account("p1", uid="1001", room_id="9001")])
        for exc in (
            http.client.IncompleteRead(b'{"code": 0'),
            http.client.BadStatusLine("MALFORMED/1.1"),
        ):
            calls: list[str] = []

            def failing_http(method, url, headers, body, timeout, _exc=exc):
                calls.append(url)
                raise _exc

            with self.subTest(exc=type(exc).__name__):
                res = poller.poll_manifest(
                    manifest,
                    http_client=failing_http,
                    now_fn=self.fixed_now,
                    min_interval_sec=0.0,
                )
                self.assertEqual(len(calls), 1)
                row = res["accounts"][0]
                self.assertEqual(row["status"], "unknown")
                self.assertEqual(row["reason"], "network_error")

    def test_tls_verification_failure_classified_as_tls_error_via_default_client(self) -> None:
        manifest = _make_manifest([_bili_account("p1", uid="1001")])
        tls_exc = urllib.error.URLError(
            ssl.SSLCertVerificationError(1, "certificate verify failed: self-signed")
        )

        with mock.patch("urllib.request.urlopen", side_effect=tls_exc) as mock_urlopen, \
             mock.patch("urllib.request.OpenerDirector.open", side_effect=tls_exc) as mock_open:
            res = poller.poll_manifest(
                manifest,
                http_client=poller.default_http_client,
                now_fn=self.fixed_now,
                min_interval_sec=0.0,
            )
            self.assertEqual(mock_urlopen.call_count + mock_open.call_count, 1)
            row = res["accounts"][0]
            self.assertEqual(row["status"], "unknown")
            self.assertEqual(row["reason"], "tls_error")
            self.assertIn("tls_error", row["evidence"].get("error", ""))

    def test_default_http_client_disables_auto_redirect(self) -> None:
        self.assertTrue(hasattr(poller, "_NoRedirectHandler"))
        handler = poller._NoRedirectHandler()
        req = urllib.request.Request(poller.TWITCH_STREAMS_ENDPOINT)
        self.assertIsNone(handler.redirect_request(req, None, 302, "Found", {}, poller.BILI_ROOM_INFO_ENDPOINT))

    def test_concurrent_mixed_platforms_no_same_platform_overlap(self) -> None:
        manifest = _make_manifest(
            [
                _bili_account("b1", uid="1001", room_id="9001"),
                _twitch_account("t1", "alpha"),
                _twitch_account("t2", "beta"),
                _twitch_account("t3", "gamma"),
            ]
        )
        lock = threading.Lock()
        twitch_in_flight = 0
        max_twitch_in_flight = 0

        def fake_http(method, url, headers, body, timeout):
            nonlocal twitch_in_flight, max_twitch_in_flight
            if url.startswith(poller.TWITCH_STREAMS_ENDPOINT):
                with lock:
                    twitch_in_flight += 1
                    max_twitch_in_flight = max(max_twitch_in_flight, twitch_in_flight)
                try:
                    time.sleep(0.03)
                    return _json_resp(
                        200,
                        {
                            "data": [
                                {
                                    "id": "s1",
                                    "type": "live",
                                    "title": "Live",
                                    "game_name": "Apex Legends",
                                    "started_at": "2026-12-31T01:00:00Z",
                                }
                            ]
                        },
                    )
                finally:
                    with lock:
                        twitch_in_flight -= 1
            return _json_resp(
                200,
                {
                    "code": 0,
                    "data": {
                        "1001": {
                            "room_id": 9001,
                            "live_status": 1,
                            "title": "Bili Live",
                            "area_v2_name": "APEX",
                            "live_time": 1767011953,
                        }
                    },
                },
            )

        res = poller.poll_manifest(
            manifest,
            twitch_auth=self.dummy_twitch_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            max_workers=3,
            min_interval_sec=0.0,
        )
        self.assertEqual(max_twitch_in_flight, 1)
        self.assertEqual(res["summary"]["statusCounts"]["live"], 4)

    def test_twitch_user_not_found_must_be_unknown_not_offline(self) -> None:
        manifest = _make_manifest([_twitch_account("ghost", "nonexistent_login_xyz")])

        def fake_http(method, url, headers, body, timeout):
            if url.startswith(poller.TWITCH_STREAMS_ENDPOINT):
                return _json_resp(200, {"data": []})
            if url.startswith(poller.TWITCH_USERS_ENDPOINT):
                return _json_resp(200, {"data": []})
            raise AssertionError(f"unexpected url: {url}")

        res = poller.poll_manifest(
            manifest,
            twitch_auth=self.dummy_twitch_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        row = res["accounts"][0]
        self.assertEqual(row["status"], "unknown")
        self.assertEqual(row["reason"], "twitch_user_not_found")

    def test_twitch_non_live_stream_entry_must_be_unknown_not_offline(self) -> None:
        manifest = _make_manifest([_twitch_account("t_err", "err_stream_type")])

        def fake_http(method, url, headers, body, timeout):
            if url.startswith(poller.TWITCH_STREAMS_ENDPOINT):
                return _json_resp(200, {"data": [{"id": "s-err", "type": ""}]})
            raise AssertionError(f"should not query /users on unknown stream entry: {url}")

        res = poller.poll_manifest(
            manifest,
            twitch_auth=self.dummy_twitch_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        row = res["accounts"][0]
        self.assertEqual(row["status"], "unknown")
        self.assertEqual(row["reason"], "unrecognized_stream_type")

    def test_bilibili_boolean_live_status_must_be_unknown_not_offline(self) -> None:
        for raw_val in (False, True):
            manifest = _make_manifest([_bili_account("b_bool", uid="1001", room_id="9001")])

            def fake_http(method, url, headers, body, timeout, _val=raw_val):
                return _json_resp(
                    200,
                    {
                        "code": 0,
                        "data": {
                            "1001": {
                                "room_id": 9001,
                                "live_status": _val,
                                "title": "Corrupt Bool",
                            }
                        },
                    },
                )

            with self.subTest(live_status=raw_val):
                res = poller.poll_manifest(
                    manifest,
                    http_client=fake_http,
                    now_fn=self.fixed_now,
                    min_interval_sec=0.0,
                )
                row = res["accounts"][0]
                self.assertEqual(row["status"], "unknown")
                self.assertEqual(row["reason"], "unrecognized_live_status")


if __name__ == "__main__":
    unittest.main()
