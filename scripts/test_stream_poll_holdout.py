#!/usr/bin/env python3
"""Independent R6 holdout tests for stream polling (offline only).

Covers real uncovered boundaries:
1. 429 Retry-After cooldown enforcement across polls (no retry before cooldown expires,
   retry permitted once cooldown elapses).
2. Duplicate accounts in manifest / room-only + UID+room cross-source merge / duplicate playerId.
3. Timeout + mixed-platform partial failures + static known data never falsely marked live.
"""
from __future__ import annotations

import json
import unittest
from datetime import datetime, timezone

from scripts import poll_stream_settings as poll
from scripts import stream_status_poller as poller


def _u(host_parts: tuple[str, ...], path: str) -> str:
    return "https://" + ".".join(host_parts) + path


_LIVE_BL = ("live", "bilibili", "com")
_WWW_TW = ("www", "twitch", "tv")
_LIVE_DY = ("live", "douyin", "com")


def _json_resp(
    status: int, payload: object, headers: dict[str, str] | None = None
) -> poller.HttpResponse:
    return poller.HttpResponse(
        status=status,
        body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=dict(headers or {}),
    )


class TestStreamPollHoldout(unittest.TestCase):
    def setUp(self) -> None:
        self.fixed_now = lambda: datetime(2026, 12, 31, 8, 30, 0, tzinfo=timezone.utc)
        self.dummy_auth = poller.TwitchAuthConfig(
            client_id="HOLDOUT_CLIENT_ID",
            bearer_token="HOLDOUT_BEARER_TOKEN",
        )

    def test_429_cooldown_blocks_early_retry_and_recovers_after_retry_after_elapses(self) -> None:
        clock = [1000.0]
        calls: list[str] = []

        limiter = poller.PlatformRateLimiter(
            0.0,
            monotonic_fn=lambda: clock[0],
            sleep_fn=lambda sec: clock.__setitem__(0, clock[0] + sec),
        )
        manifest = poll.build_manifest(
            [
                {
                    "id": "b1",
                    "name": "B1",
                    "links": {"bilibiliUid": "1001", "liveRoomUrl": _u(_LIVE_BL, "/9001")},
                }
            ],
            [],
        )

        def fake_http(method, url, headers, body, timeout):
            calls.append(url)
            if len(calls) == 1:
                return _json_resp(429, {"message": "rate limited"}, {"Retry-After": "60"})
            return _json_resp(
                200,
                {
                    "code": 0,
                    "data": {
                        "1001": {
                            "room_id": 9001,
                            "live_status": 0,
                            "title": "Idle",
                            "live_time": 0,
                        }
                    },
                },
            )

        # Poll 1 at t=1000 -> hits 429 with Retry-After: 60
        r1 = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
            rate_limiter=limiter,
        )
        self.assertEqual(len(calls), 1)
        self.assertEqual(r1["accounts"][0]["status"], "unknown")
        self.assertEqual(r1["accounts"][0]["reason"], "rate_limited")

        # Poll 2 at t=1030 (30s < 60s cooldown) -> MUST NOT retry early
        clock[0] = 1030.0
        r2 = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
            rate_limiter=limiter,
        )
        self.assertEqual(len(calls), 1, "must not retry before Retry-After cooldown expires")
        self.assertEqual(r2["accounts"][0]["status"], "unknown")
        self.assertEqual(r2["accounts"][0]["reason"], "rate_limited")
        self.assertTrue(r2["accounts"][0]["evidence"].get("rateLimitCooldown"))

        # Poll 3 at t=1061 (61s > 60s cooldown) -> cooldown expired, retry allowed
        clock[0] = 1061.0
        r3 = poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
            rate_limiter=limiter,
        )
        self.assertEqual(len(calls), 2, "must allow retry after Retry-After cooldown elapses")
        self.assertEqual(r3["accounts"][0]["status"], "offline")

    def test_duplicate_accounts_in_manifest_are_deduplicated_before_polling(self) -> None:
        tw_url = _u(_WWW_TW, "/imperialhal__")
        dup_manifest = {
            "supportedAccounts": [
                {
                    "playerId": "hal",
                    "playerName": "ImperialHal",
                    "platform": "twitch",
                    "accountId": "imperialhal__",
                    "accountKind": "live_channel",
                    "twitchLogin": "imperialhal__",
                    "url": tw_url,
                },
                {
                    "playerId": "hal",
                    "playerName": "ImperialHal",
                    "platform": "twitch",
                    "accountId": "imperialhal__",
                    "accountKind": "live_channel",
                    "twitchLogin": "imperialhal__",
                    "url": tw_url,
                },
            ],
            "unsupportedAccounts": [],
            "missingEntryPlayers": [],
            "summary": {"totalPlayers": 1},
        }
        calls: list[str] = []

        def fake_http(method, url, headers, body, timeout):
            calls.append(url)
            return _json_resp(
                200,
                {
                    "data": [
                        {
                            "id": "s-1",
                            "type": "live",
                            "title": "ALGS",
                            "game_name": "Apex Legends",
                            "started_at": "2026-12-31T08:00:00Z",
                        }
                    ]
                },
            )

        res = poller.poll_manifest(
            dup_manifest,
            twitch_auth=self.dummy_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        self.assertEqual(len(calls), 1, "duplicate account must only be polled once")
        self.assertEqual(len(res["accounts"]), 1)
        self.assertEqual(res["summary"]["statusCounts"]["live"], 1)

    def test_room_only_profile_and_uid_featured_merge_into_single_account(self) -> None:
        room_url = _u(_LIVE_BL, "/99001")
        players = [
            {
                "id": "alpha",
                "name": "Alpha",
                "links": {
                    "liveRoomUrl": room_url,
                },
            },
            # Duplicate player entry in players.json must not duplicate summary rows
            {
                "id": "alpha",
                "name": "Alpha",
                "links": {
                    "liveRoomUrl": room_url,
                },
            },
        ]
        featured = [
            {
                "id": "alpha",
                "name": "AlphaLive",
                "platform": "Bilibili",
                "bilibiliUid": "10001",
                "url": room_url,
                "playerId": "alpha",
            }
        ]
        manifest = poll.build_manifest(players, featured)
        self.assertEqual(manifest["summary"]["totalPlayers"], 1)
        self.assertEqual(len(manifest["players"]), 1)
        self.assertEqual(
            len(manifest["supportedAccounts"]),
            1,
            "room-only players.json entry and UID+room streamerTraffic.ts entry must merge",
        )
        merged = manifest["supportedAccounts"][0]
        self.assertEqual(merged["bilibiliUid"], "10001")
        self.assertEqual(merged["roomId"], "99001")
        self.assertEqual(merged["sources"], ["players.json", "streamerTraffic.ts"])

    def test_mixed_platform_timeout_429_and_static_known_data_never_falsely_live(self) -> None:
        players = [
            {
                "id": "p_bili_timeout",
                "name": "BiliTimeout",
                "links": {"bilibiliUid": "5001", "liveRoomUrl": _u(_LIVE_BL, "/55001")},
            },
            {
                "id": "p_twitch_429",
                "name": "Twitch429",
                "links": {"twitch": _u(_WWW_TW, "/tw429")},
            },
            {
                "id": "p_douyin_static",
                "name": "DouyinStatic",
                "links": {"douyin": _u(_LIVE_DY, "/123456")},
            },
        ]
        manifest = poll.build_manifest(players, [])

        def fake_http(method, url, headers, body, timeout):
            if "bilibili" in url:
                raise TimeoutError("simulated read timeout")
            if "twitch" in url:
                return _json_resp(429, {"error": "Too Many Requests"}, {"Retry-After": "90"})
            raise AssertionError(f"unexpected real/unsupported URL: {url}")

        res = poller.poll_manifest(
            manifest,
            twitch_auth=self.dummy_auth,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        self.assertEqual(res["summary"]["statusCounts"]["live"], 0)
        by_player = {row["playerId"]: row for row in res["accounts"]}
        self.assertEqual(by_player["p_bili_timeout"]["status"], "unknown")
        self.assertEqual(by_player["p_bili_timeout"]["reason"], "timeout")
        self.assertEqual(by_player["p_twitch_429"]["status"], "unknown")
        self.assertEqual(by_player["p_twitch_429"]["reason"], "rate_limited")
        self.assertEqual(by_player["p_douyin_static"]["status"], "unsupported_platform")


if __name__ == "__main__":
    unittest.main()
