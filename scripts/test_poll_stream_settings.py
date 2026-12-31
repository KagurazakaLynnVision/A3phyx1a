#!/usr/bin/env python3
from __future__ import annotations

import io
import json
import unittest
from contextlib import redirect_stdout

from scripts import poll_stream_settings as poll


class TestPollStreamSettings(unittest.TestCase):
    def test_real_dataset_covers_all_39_players(self) -> None:
        manifest = poll.load_manifest()
        summary = manifest["summary"]

        self.assertEqual(summary["totalPlayers"], 39)
        self.assertEqual(len(manifest["players"]), 39)
        self.assertEqual(summary["featuredChannelsParsed"], 16)
        self.assertEqual(
            summary["playersWithSupportedAccounts"]
            + summary["playersWithOnlyUnsupportedAccounts"]
            + summary["playersWithoutLiveEntries"],
            39,
        )
        self.assertEqual(
            summary["supportedAccountCount"] + summary["unsupportedAccountCount"],
            summary["totalAccounts"],
        )

        missing_ids = {entry["playerId"] for entry in manifest["missingEntryPlayers"]}
        self.assertEqual(missing_ids, {"koyful", "wenxx"})

        hinson_entry = next(
            entry for entry in manifest["players"] if entry["playerId"] == "hinson_xizhuang"
        )
        hinson_bili = [
            account
            for account in hinson_entry["supportedAccounts"]
            if account["platform"] == "bilibili"
        ]
        self.assertEqual(len(hinson_bili), 1)
        self.assertEqual(hinson_bili[0]["bilibiliUid"], "544368710")
        self.assertNotIn("roomId", hinson_bili[0])
        hinson_douyin = [
            account
            for account in hinson_entry["unsupportedAccounts"]
            if account["platform"] == "douyin"
        ]
        self.assertEqual(len(hinson_douyin), 1)
        self.assertEqual(hinson_douyin[0]["roomId"], "493763754283")

        for account in [*manifest["supportedAccounts"], *manifest["unsupportedAccounts"]]:
            for url_key in ("url", "spaceUrl", "liveRoomUrl"):
                url_value = account.get(url_key)
                if url_value:
                    self.assertNotIn("?", url_value)
                    self.assertNotIn("#", url_value)

    def test_ckkongbai_has_only_douyin_profile_and_no_bilibili_or_featured(self) -> None:
        manifest = poll.load_manifest()
        filtered = poll.filter_manifest_by_player(manifest, "ckkongbai")

        self.assertEqual(filtered["summary"]["totalPlayers"], 1)
        self.assertEqual(filtered["summary"]["supportedAccountCount"], 0)
        self.assertEqual(filtered["summary"]["unsupportedAccountCount"], 1)
        self.assertEqual(filtered["summary"]["playersWithoutLiveEntries"], 0)
        self.assertEqual(filtered["supportedAccounts"], [])
        self.assertEqual(len(filtered["unsupportedAccounts"]), 1)

        only_account = filtered["unsupportedAccounts"][0]
        self.assertEqual(only_account["platform"], "douyin")
        self.assertEqual(only_account["accountKind"], "profile")
        self.assertEqual(only_account["sources"], ["players.json"])
        self.assertNotIn("featuredId", only_account)
        self.assertNotIn("roomId", only_account)
        self.assertNotIn("bilibiliUid", only_account)
        self.assertTrue(only_account["url"].startswith("https://www.douyin.com/user/"))

    def test_bilibili_featured_and_profile_deduplication_with_explicit_binding(self) -> None:
        manifest = poll.load_manifest()
        self.assertEqual(manifest["summary"]["deduplicatedMerges"], 16)

        noname_accounts = [
            account
            for account in manifest["supportedAccounts"]
            if account["playerId"] == "noname" and account["platform"] == "bilibili"
        ]
        self.assertEqual(len(noname_accounts), 1)
        noname_bili = noname_accounts[0]
        self.assertEqual(noname_bili["accountId"], "2059735707")
        self.assertEqual(noname_bili["bilibiliUid"], "2059735707")
        self.assertEqual(noname_bili["roomId"], "1773507572")
        self.assertEqual(noname_bili["spaceUrl"], "https://space.bilibili.com/2059735707")
        self.assertEqual(noname_bili["liveRoomUrl"], "https://live.bilibili.com/1773507572")
        self.assertEqual(noname_bili["sources"], ["players.json", "streamerTraffic.ts"])

        synthetic_players = [
            {
                "id": "alpha",
                "name": "Alpha",
                "links": {
                    "bilibiliUid": "10001",
                    "bilibili": "https://space.bilibili.com/10001",
                },
            }
        ]
        synthetic_featured = [
            {
                "id": "alpha",
                "name": "AlphaLive",
                "platform": "Bilibili",
                "bilibiliUid": "10001",
                "url": "https://live.bilibili.com/99001",
                "playerId": "alpha",
            }
        ]
        synthetic_manifest = poll.build_manifest(synthetic_players, synthetic_featured)
        self.assertEqual(synthetic_manifest["summary"]["deduplicatedMerges"], 1)
        self.assertEqual(len(synthetic_manifest["supportedAccounts"]), 1)
        merged = synthetic_manifest["supportedAccounts"][0]
        self.assertEqual(merged["bilibiliUid"], "10001")
        self.assertEqual(merged["roomId"], "99001")
        self.assertEqual(merged["sources"], ["players.json", "streamerTraffic.ts"])

    def test_same_name_different_ids_are_not_merged(self) -> None:
        synthetic_players = [
            {
                "id": "player_one",
                "name": "SharedNick",
                "links": {
                    "bilibiliUid": "111111",
                    "bilibili": "https://space.bilibili.com/111111",
                    "liveRoomUrl": "https://live.bilibili.com/555111",
                },
            },
            {
                "id": "player_two",
                "name": "SharedNick",
                "links": {
                    "bilibiliUid": "222222",
                    "bilibili": "https://space.bilibili.com/222222",
                    "liveRoomUrl": "https://live.bilibili.com/555222",
                },
            },
        ]
        synthetic_featured = [
            {
                "id": "featured_alt",
                "name": "SharedNick",
                "platform": "Bilibili",
                "bilibiliUid": "333333",
                "url": "https://live.bilibili.com/555333",
                "playerId": "player_one",
            }
        ]
        manifest = poll.build_manifest(synthetic_players, synthetic_featured)
        self.assertEqual(manifest["summary"]["deduplicatedMerges"], 0)
        self.assertEqual(len(manifest["supportedAccounts"]), 3)
        account_keys = {
            (item["playerId"], item["platform"], item["accountId"])
            for item in manifest["supportedAccounts"]
        }
        self.assertEqual(
            account_keys,
            {
                ("player_one", "bilibili", "111111"),
                ("player_one", "bilibili", "333333"),
                ("player_two", "bilibili", "222222"),
            },
        )

    def test_missing_entries_and_unsupported_platforms_are_separated(self) -> None:
        synthetic_players = [
            {
                "id": "no_entry",
                "name": "NoEntry",
                "links": {
                    "liquipedia": "https://liquipedia.net/apexlegends/NoEntry",
                    "algs": "https://apexlegendsstatus.com/algs/",
                    "twitter": "https://twitter.com/noentry",
                },
            },
            {
                "id": "only_unsupported",
                "name": "OnlyUnsupported",
                "links": {
                    "douyu": "https://www.douyu.com/123456",
                    "huya": "https://www.huya.com/myroom",
                },
            },
        ]
        manifest = poll.build_manifest(synthetic_players, [])
        self.assertEqual(manifest["supportedAccounts"], [])
        self.assertEqual(len(manifest["unsupportedAccounts"]), 2)
        self.assertEqual(len(manifest["missingEntryPlayers"]), 1)
        self.assertEqual(manifest["missingEntryPlayers"][0]["playerId"], "no_entry")
        self.assertEqual(
            manifest["missingEntryPlayers"][0]["nonLiveLinks"],
            ["algs", "liquipedia", "twitter"],
        )

    def test_strip_query_and_fragment_from_bilibili_and_signed_urls(self) -> None:
        synthetic_players = [
            {
                "id": "signed_user",
                "name": "SignedUser",
                "links": {
                    "bilibiliUid": "90009",
                    "bilibili": "https://space.bilibili.com/90009/?spm_id_from=333.999&w_rid=deadbeef#video",
                    "liveRoomUrl": "https://live.bilibili.com/777888?broadcast_type=0&sign=secret123#room",
                    "twitch": "https://www.twitch.tv/SignedUser?referrer=raid&token=abc#chat",
                    "douyin": "https://www.douyin.com/user/SEC12345?from_tab_name=main&msToken=secret#top",
                },
            }
        ]
        ts_snippet = """
export const OTHER = [{ id: 'ignore', platform: 'Bilibili', playerId: 'signed_user', bilibiliUid: '999', url: 'https://live.bilibili.com/1' }];
export const FEATURED_LIVE_CHANNELS = [
  // comment line should be ignored
  {
    id: 'signed_user',
    name: 'SignedUser',
    platform: 'Bilibili',
    bilibiliUid: '90009',
    url: 'https://live.bilibili.com/777888?visit_id=xyz&wts=1700000000#anchor',
    playerId: 'signed_user'
  }
] as const;
"""
        featured = poll.parse_featured_live_channels(ts_snippet)
        self.assertEqual(len(featured), 1)

        manifest = poll.build_manifest(synthetic_players, featured)
        bili_account = next(
            item for item in manifest["supportedAccounts"] if item["platform"] == "bilibili"
        )
        self.assertEqual(bili_account["spaceUrl"], "https://space.bilibili.com/90009")
        self.assertEqual(bili_account["liveRoomUrl"], "https://live.bilibili.com/777888")
        self.assertEqual(bili_account["url"], "https://live.bilibili.com/777888")
        self.assertEqual(bili_account["sources"], ["players.json", "streamerTraffic.ts"])

        twitch_account = next(
            item for item in manifest["supportedAccounts"] if item["platform"] == "twitch"
        )
        self.assertEqual(twitch_account["url"], "https://www.twitch.tv/SignedUser")
        self.assertEqual(twitch_account["accountId"], "signeduser")

        douyin_account = manifest["unsupportedAccounts"][0]
        self.assertEqual(douyin_account["url"], "https://www.douyin.com/user/SEC12345")

        serialized = json.dumps(manifest, ensure_ascii=False)
        for forbidden in ("spm_id_from", "w_rid", "secret123", "msToken", "visit_id", "#room", "#anchor"):
            self.assertNotIn(forbidden, serialized)

    def test_cli_list_all_and_single_player(self) -> None:
        all_buffer = io.StringIO()
        with redirect_stdout(all_buffer):
            exit_code = poll.main(["--list", "--all"])
        self.assertEqual(exit_code, 0)
        all_payload = json.loads(all_buffer.getvalue())
        self.assertEqual(all_payload["summary"]["totalPlayers"], 39)

        ck_buffer = io.StringIO()
        with redirect_stdout(ck_buffer):
            ck_exit = poll.main(["--list", "--player", "ckkongbai"])
        self.assertEqual(ck_exit, 0)
        ck_payload = json.loads(ck_buffer.getvalue())
        self.assertEqual(ck_payload["filter"]["playerId"], "ckkongbai")
        self.assertEqual(ck_payload["summary"]["supportedAccountCount"], 0)
        self.assertEqual(ck_payload["summary"]["unsupportedAccountCount"], 1)
        self.assertEqual(ck_payload["unsupportedAccounts"][0]["platform"], "douyin")


class TestStreamStatusPoller(unittest.TestCase):
    def setUp(self) -> None:
        from datetime import datetime, timezone
        from scripts import stream_status_poller as poller

        self.poller = poller
        self.fixed_now = lambda: datetime(2026, 12, 29, 13, 30, 0, tzinfo=timezone.utc)

    def _json_response(self, status: int, obj: object, headers: dict[str, str] | None = None):
        return self.poller.HttpResponse(
            status=status,
            body=json.dumps(obj, ensure_ascii=False).encode("utf-8"),
            headers={k.lower(): v for k, v in (headers or {}).items()},
        )

    def test_bilibili_live_replay_offline_and_timestamps(self) -> None:
        players = [
            {
                "id": "p_live",
                "name": "LiveBili",
                "links": {"bilibiliUid": "101", "liveRoomUrl": "https://live.bilibili.com/9001"},
            },
            {
                "id": "p_replay",
                "name": "ReplayBili",
                "links": {"bilibiliUid": "102", "liveRoomUrl": "https://live.bilibili.com/9002"},
            },
            {
                "id": "p_offline",
                "name": "OfflineBili",
                "links": {"bilibiliUid": "103", "liveRoomUrl": "https://live.bilibili.com/9003"},
            },
            {
                "id": "p_missing_room",
                "name": "NoRoomUid",
                "links": {"bilibiliUid": "104"},
            },
            {
                "id": "p_room_fallback",
                "name": "RoomFallback",
                "links": {"bilibiliUid": "105", "liveRoomUrl": "https://live.bilibili.com/9005"},
            },
        ]
        manifest = poll.build_manifest(players, [])

        def fake_http(method, url, headers, body, timeout):
            if url == self.poller.BILI_BATCH_STATUS_ENDPOINT:
                return self._json_response(
                    200,
                    {
                        "code": 0,
                        "data": {
                            "101": {
                                "room_id": 9001,
                                "live_status": 1,
                                "title": "Ranked Live",
                                "area_v2_name": "APEX英雄",
                                "live_time": 1767011953,
                            },
                            "102": {
                                "room_id": 9002,
                                "live_status": 2,
                                "title": "Replay Loop",
                                "area_v2_name": "APEX英雄",
                                "live_time": 0,
                            },
                            "103": {
                                "room_id": 9003,
                                "live_status": 0,
                                "title": "Offline Room",
                                "area_v2_name": "APEX英雄",
                                "live_time": 0,
                            },
                        },
                    },
                )
            if url.startswith(self.poller.BILI_ROOM_INFO_ENDPOINT) and "room_id=9005" in url:
                return self._json_response(
                    200,
                    {
                        "code": 0,
                        "data": {
                            "room_id": 9005,
                            "live_status": 1,
                            "title": "Fallback Room",
                            "area_name": "APEX英雄",
                            "live_time": "2026-12-29 20:15:30",
                        },
                    },
                )
            raise AssertionError(f"unexpected URL: {url}")

        result = self.poller.poll_manifest(
            manifest,
            http_client=fake_http,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        by_player = {row["playerId"]: row for row in result["accounts"]}

        self.assertEqual(by_player["p_live"]["status"], "live")
        self.assertEqual(by_player["p_live"]["replayStatus"], "not_applicable")
        self.assertEqual(by_player["p_live"]["liveStartedAt"], "2025-12-29T12:39:13Z")
        self.assertEqual(by_player["p_live"]["title"], "Ranked Live")

        self.assertEqual(by_player["p_replay"]["status"], "replay")
        self.assertEqual(by_player["p_replay"]["replayStatus"], "active_channel_replay")
        self.assertIsNone(by_player["p_replay"]["liveStartedAt"])

        self.assertEqual(by_player["p_offline"]["status"], "offline")
        self.assertEqual(by_player["p_offline"]["replayStatus"], "unknown")
        self.assertEqual(
            by_player["p_offline"]["replayReason"],
            "bilibili_public_vod_unavailable_without_signing",
        )

        # Missing room record without fallback roomId must stay unknown, never offline.
        self.assertEqual(by_player["p_missing_room"]["status"], "unknown")
        self.assertEqual(by_player["p_missing_room"]["reason"], "bilibili_room_not_found")

        # Fallback to get_info parses Beijing string timestamp to UTC ISO-8601.
        self.assertEqual(by_player["p_room_fallback"]["status"], "live")
        self.assertEqual(by_player["p_room_fallback"]["liveStartedAt"], "2026-12-29T12:15:30Z")

        self.assertEqual(
            result["summary"]["statusCounts"],
            {
                "live": 2,
                "replay": 1,
                "offline": 1,
                "unknown": 1,
                "unsupported_platform": 0,
                "no_live_entry": 0,
            },
        )

    def test_bilibili_errors_never_report_offline(self) -> None:
        manifest = poll.build_manifest(
            [
                {
                    "id": "p1",
                    "name": "P1",
                    "links": {"bilibiliUid": "201", "liveRoomUrl": "https://live.bilibili.com/2001"},
                }
            ],
            [],
        )

        error_cases = [
            (
                "http_503",
                lambda *a: self._json_response(503, {"error": "down"}),
                "http_error",
            ),
            (
                "http_429",
                lambda *a: self._json_response(429, {"error": "slow down"}, {"Retry-After": "12"}),
                "rate_limited",
            ),
            (
                "api_nonzero",
                lambda *a: self._json_response(200, {"code": -352, "message": "risk"}),
                "api_error",
            ),
            (
                "bad_json",
                lambda *a: self.poller.HttpResponse(status=200, body=b"not-json", headers={}),
                "invalid_response",
            ),
            (
                "timeout",
                lambda *a: (_ for _ in ()).throw(TimeoutError("timed out")),
                "timeout",
            ),
            (
                "bad_status_code",
                lambda *a: self._json_response(
                    200,
                    {"code": 0, "data": {"201": {"room_id": 2001, "live_status": 99}}},
                ),
                "unrecognized_live_status",
            ),
        ]

        for label, client, expected_reason in error_cases:
            with self.subTest(case=label):
                res = self.poller.poll_manifest(
                    manifest,
                    http_client=client,
                    now_fn=self.fixed_now,
                    min_interval_sec=0.0,
                )
                row = res["accounts"][0]
                self.assertEqual(row["status"], "unknown")
                self.assertEqual(row["reason"], expected_reason)
                if label == "http_429":
                    self.assertEqual(row["evidence"].get("retryAfter"), "12")

    def test_twitch_unconfigured_is_unknown_config_required_without_network(self) -> None:
        manifest = poll.build_manifest(
            [
                {
                    "id": "hal",
                    "name": "ImperialHal",
                    "links": {"twitch": "https://www.twitch.tv/imperialhal__"},
                }
            ],
            [],
        )

        def fail_if_called(*args):
            raise AssertionError("network must not be called when Twitch auth is unconfigured")

        res = self.poller.poll_manifest(
            manifest,
            http_client=fail_if_called,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        row = res["accounts"][0]
        self.assertEqual(row["status"], "unknown")
        self.assertEqual(row["reason"], "config_required")
        self.assertEqual(row["replayStatus"], "unknown")
        self.assertEqual(row["evidence"]["authRequired"], True)
        self.assertEqual(res["platformCapabilities"]["twitch"]["liveStatus"], "config_required")

    def test_twitch_configured_live_offline_replay_and_no_secret_leak(self) -> None:
        manifest = poll.build_manifest(
            [
                {"id": "tw_live", "name": "TwLive", "links": {"twitch": "https://www.twitch.tv/twlive"}},
                {"id": "tw_vod", "name": "TwVod", "links": {"twitch": "https://www.twitch.tv/twvod"}},
                {"id": "tw_novod", "name": "TwNoVod", "links": {"twitch": "https://www.twitch.tv/twnovod"}},
                {"id": "tw_err", "name": "TwErr", "links": {"twitch": "https://www.twitch.tv/twerr"}},
            ],
            [],
        )
        auth = self.poller.TwitchAuthConfig(
            client_id="SECRET_CLIENT_ID_XYZ",
            bearer_token="SECRET_BEARER_TOKEN_XYZ",
        )

        def fake_twitch(method, url, headers, body, timeout):
            self.assertEqual(headers.get("Client-Id"), "SECRET_CLIENT_ID_XYZ")
            self.assertEqual(headers.get("Authorization"), "Bearer SECRET_BEARER_TOKEN_XYZ")
            if "user_login=twlive" in url:
                return self._json_response(
                    200,
                    {
                        "data": [
                            {
                                "id": "stream-1",
                                "type": "live",
                                "title": "ALGS Scrims",
                                "game_name": "Apex Legends",
                                "started_at": "2026-12-29T11:00:00Z",
                            }
                        ]
                    },
                )
            if "user_login=twvod" in url:
                return self._json_response(200, {"data": []})
            if "login=twvod" in url:
                return self._json_response(200, {"data": [{"id": "u-vod"}]})
            if "user_id=u-vod" in url:
                return self._json_response(
                    200,
                    {
                        "data": [
                            {
                                "id": "v-999",
                                "title": "Yesterday VOD",
                                "created_at": "2026-12-28T18:00:00Z",
                                "published_at": "2026-12-28T18:00:05Z",
                                "duration": "3h12m",
                                "url": "https://www.twitch.tv/videos/999?filter=archives&token=leakme",
                            }
                        ]
                    },
                )
            if "user_login=twnovod" in url:
                return self._json_response(200, {"data": []})
            if "login=twnovod" in url:
                return self._json_response(200, {"data": [{"id": "u-novod"}]})
            if "user_id=u-novod" in url:
                return self._json_response(200, {"data": []})
            if "user_login=twerr" in url:
                return self._json_response(401, {"error": "Unauthorized"})
            raise AssertionError(f"unexpected Twitch URL: {url}")

        res = self.poller.poll_manifest(
            manifest,
            twitch_auth=auth,
            http_client=fake_twitch,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
            max_workers=2,
        )
        by_player = {row["playerId"]: row for row in res["accounts"]}

        self.assertEqual(by_player["tw_live"]["status"], "live")
        self.assertEqual(by_player["tw_live"]["liveStartedAt"], "2026-12-29T11:00:00Z")
        self.assertEqual(by_player["tw_live"]["category"], "Apex Legends")

        self.assertEqual(by_player["tw_vod"]["status"], "offline")
        self.assertEqual(by_player["tw_vod"]["replayStatus"], "available")
        self.assertEqual(
            by_player["tw_vod"]["latestReplay"]["url"],
            "https://www.twitch.tv/videos/999",
        )
        self.assertEqual(
            by_player["tw_vod"]["latestReplay"]["publishedAt"],
            "2026-12-28T18:00:05Z",
        )

        self.assertEqual(by_player["tw_novod"]["status"], "offline")
        self.assertEqual(by_player["tw_novod"]["replayStatus"], "none")

        self.assertEqual(by_player["tw_err"]["status"], "unknown")
        self.assertEqual(by_player["tw_err"]["reason"], "auth_failed")

        serialized = json.dumps(res, ensure_ascii=False)
        self.assertNotIn("SECRET_CLIENT_ID_XYZ", serialized)
        self.assertNotIn("SECRET_BEARER_TOKEN_XYZ", serialized)
        self.assertNotIn("leakme", serialized)

    def test_idempotency_rate_limiting_and_cli_poll_entrypoint(self) -> None:
        manifest = poll.load_manifest()
        ck_manifest = poll.filter_manifest_by_player(manifest, "ckkongbai")
        ck_poll = self.poller.poll_manifest(ck_manifest, now_fn=self.fixed_now, min_interval_sec=0.0)
        self.assertEqual(ck_poll["summary"]["polledAccounts"], 0)
        self.assertEqual(ck_poll["summary"]["unsupportedAccounts"], 1)
        self.assertEqual(ck_poll["accounts"][0]["status"], "unsupported_platform")
        self.assertEqual(ck_poll["accounts"][0]["platform"], "douyin")

        # Verify rate limiter enforces min_interval_sec and two polls are byte-identical.
        clock = [100.0]
        sleeps: list[float] = []

        def fake_monotonic() -> float:
            return clock[0]

        def fake_sleep(sec: float) -> None:
            sleeps.append(sec)
            clock[0] += sec

        room_only_manifest = poll.build_manifest(
            [
                {"id": "b1", "name": "B1", "links": {"liveRoomUrl": "https://live.bilibili.com/111"}},
                {"id": "b2", "name": "B2", "links": {"liveRoomUrl": "https://live.bilibili.com/222"}},
            ],
            [],
        )

        def fake_bili(method, url, headers, body, timeout):
            return self._json_response(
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

        run1 = self.poller.poll_manifest(
            room_only_manifest,
            http_client=fake_bili,
            now_fn=self.fixed_now,
            min_interval_sec=0.5,
            monotonic_fn=fake_monotonic,
            sleep_fn=fake_sleep,
        )
        self.assertEqual(sleeps, [0.5])

        run2 = self.poller.poll_manifest(
            room_only_manifest,
            http_client=fake_bili,
            now_fn=self.fixed_now,
            min_interval_sec=0.0,
        )
        self.assertEqual(
            json.dumps(run1, sort_keys=True, ensure_ascii=False),
            json.dumps(run2, sort_keys=True, ensure_ascii=False).replace('"minIntervalSec": 0.0', '"minIntervalSec": 0.5'),
        )

        # Test actual CLI --poll entry point without network (Twitch config_required + ck unsupported).
        buf_ck = io.StringIO()
        with redirect_stdout(buf_ck):
            rc_ck = poll.main(["--poll", "--player", "ckkongbai"])
        self.assertEqual(rc_ck, 0)
        parsed_ck = json.loads(buf_ck.getvalue())
        self.assertEqual(parsed_ck["mode"], "public_live_poll")
        self.assertEqual(parsed_ck["accounts"][0]["status"], "unsupported_platform")

        buf_tw = io.StringIO()
        with redirect_stdout(buf_tw):
            rc_tw = poll.main(["--poll", "--player", "imperialhal", "--platform", "twitch"])
        self.assertEqual(rc_tw, 0)
        parsed_tw = json.loads(buf_tw.getvalue())
        self.assertEqual(parsed_tw["summary"]["polledAccounts"], 1)
        self.assertEqual(parsed_tw["accounts"][0]["status"], "unknown")
        self.assertEqual(parsed_tw["accounts"][0]["reason"], "config_required")

    def test_ssl_context_enforces_certificate_verification(self) -> None:
        import ssl

        ctx = self.poller.build_ssl_context()
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)


def _u(scheme: str, authority: str, path: str = "") -> str:
    return f"{scheme}://{authority}{path}"


_TW = ".".join(("twitch", "tv"))
_WWW_TW = ".".join(("www", "twitch", "tv"))
_LIVE_BL = ".".join(("live", "bilibili", "com"))
_SPACE_BL = ".".join(("space", "bilibili", "com"))
_WWW_BL = ".".join(("www", "bilibili", "com"))


class TestPollStreamSettingsSecurityAndCliValidation(unittest.TestCase):
    def test_rejects_non_http_schemes_and_malformed_urls(self) -> None:
        unsafe_urls = [
            _u("javascript", _WWW_TW, "/imperialhal__"),
            _u("file", "", "/etc/passwd"),
            _u("ftp", _LIVE_BL, "/12345"),
            ":".join(("data", "text/html,hi")),
            _u("http", "[invalid-ipv6", "/123"),
            _u("https", _WWW_TW, "/imperialhal__\r\nX-Injected: 1"),
            _u("https", _WWW_TW + "\\@invalid", "/imperialhal__"),
            f"{_WWW_TW}/imperialhal__",
        ]
        for raw in unsafe_urls:
            with self.subTest(url=raw):
                self.assertEqual(poll.clean_url(raw), "")
                self.assertIsNone(poll.detect_platform_from_url(raw))
                self.assertIsNone(poll.extract_twitch_login(raw))
                self.assertIsNone(poll.extract_bilibili_uid_from_url(raw))
                self.assertIsNone(poll.extract_bilibili_room_id(raw))

    def test_rejects_url_userinfo_and_abnormal_ports(self) -> None:
        unsafe_urls = [
            _u("https", f"user:secret@{_WWW_TW}", "/imperialhal__"),
            _u("https", f"token@{_LIVE_BL}", "/12345"),
            _u("https", f"@{_SPACE_BL}", "/12345"),
            _u("https", f"{_WWW_TW}:8443", "/imperialhal__"),
            _u("http", f"{_LIVE_BL}:8080", "/12345"),
            _u("https", f"{_LIVE_BL}:80", "/12345"),
            _u("http", f"{_LIVE_BL}:443", "/12345"),
            _u("https", f"{_WWW_TW}:0", "/imperialhal__"),
            _u("https", f"{_WWW_TW}:99999", "/imperialhal__"),
            _u("https", f"{_WWW_TW}:abc", "/imperialhal__"),
        ]
        for raw in unsafe_urls:
            with self.subTest(url=raw):
                self.assertEqual(poll.clean_url(raw), "")
                self.assertIsNone(poll.detect_platform_from_url(raw))
                self.assertIsNone(poll.extract_twitch_login(raw))
                self.assertIsNone(poll.extract_bilibili_uid_from_url(raw))
                self.assertIsNone(poll.extract_bilibili_room_id(raw))

        # Standard default ports normalize cleanly to canonical host without port
        self.assertEqual(
            poll.clean_url(_u("https", f"{_WWW_TW}:443", "/ImperialHal__/?ref=abc#chat")),
            _u("https", _WWW_TW, "/ImperialHal__"),
        )
        self.assertEqual(
            poll.clean_url(_u("http", f"{_LIVE_BL}:80", "/12345/")),
            _u("http", _LIVE_BL, "/12345"),
        )
        self.assertEqual(
            poll.extract_twitch_login(_u("https", f"{_WWW_TW}:443", "/ImperialHal__")),
            "imperialhal__",
        )
        self.assertEqual(
            poll.extract_bilibili_room_id(_u("http", f"{_LIVE_BL}:80", "/12345")),
            "12345",
        )

    def test_rejects_twitch_reserved_paths_and_non_channel_subdomains(self) -> None:
        rejected_twitch = [
            _u("https", _WWW_TW, "/videos/123456789"),
            _u("https", _WWW_TW, "/directory/category/apex-legends"),
            _u("https", _WWW_TW, "/popout/imperialhal__/chat"),
            _u("https", _WWW_TW, "/moderator/imperialhal__"),
            _u("https", _WWW_TW, "/settings/profile"),
            _u("https", _WWW_TW, "/downloads"),
            _u("https", _WWW_TW, "/subscriptions"),
            _u("https", _WWW_TW, "/search?term=apex"),
            _u("https", f"clips.{_TW}", "/AwesomeClipSlug123"),
            _u("https", f"dashboard.{_TW}", "/u/imperialhal__/home"),
            _u("https", f"help.{_TW}", "/s/article/contact"),
            _u("https", f"dev.{_TW}", "/docs/api"),
        ]
        for raw in rejected_twitch:
            with self.subTest(url=raw):
                self.assertIsNone(poll.extract_twitch_login(raw))

        # Valid Twitch channels remain supported
        self.assertEqual(poll.extract_twitch_login(_u("https", _WWW_TW, "/ImperialHal__")), "imperialhal__")
        self.assertEqual(poll.extract_twitch_login(_u("https", _TW, "/Zer0")), "zer0")
        self.assertEqual(poll.extract_twitch_login(_u("https", f"m.{_TW}", "/sweetdreams")), "sweetdreams")

        # Manifest must not register reserved/clips Twitch links as supported accounts
        manifest = poll.build_manifest(
            [
                {
                    "id": "bad_tw_1",
                    "name": "BadTw1",
                    "links": {"twitch": _u("https", f"clips.{_TW}", "/SomeClip")},
                },
                {
                    "id": "bad_tw_2",
                    "name": "BadTw2",
                    "links": {"twitch": _u("https", _WWW_TW, "/videos/987654")},
                },
            ],
            [],
        )
        self.assertEqual(manifest["supportedAccounts"], [])
        anomaly_types = {(a["playerId"], a["type"]) for a in manifest["anomalies"]}
        self.assertIn(("bad_tw_1", "unparsed_link"), anomaly_types)
        self.assertIn(("bad_tw_2", "unparsed_link"), anomaly_types)

    def test_non_live_bilibili_url_and_unsupported_platforms_never_polled(self) -> None:
        from scripts import stream_status_poller as poller

        manifest = poll.build_manifest(
            [
                {
                    "id": "bili_video_only",
                    "name": "BiliVideoOnly",
                    "links": {
                        "bilibiliUid": "123456",
                        "liveRoomUrl": _u("https", _WWW_BL, "/video/BV1xx411c7mD"),
                    },
                },
                {
                    "id": "unsupported_mix",
                    "name": "UnsupportedMix",
                    "links": {
                        "youtube": _u("https", ".".join(("www", "youtube", "com")), "/@SomePro"),
                        "douyu": _u("https", ".".join(("www", "douyu", "com")), "/12345"),
                        "huya": _u("https", ".".join(("www", "huya", "com")), "/67890"),
                        "douyin": _u("https", ".".join(("live", "douyin", "com")), "/999888"),
                    },
                },
            ],
            [],
        )

        # Non-live bilibili video URL must not be promoted to liveRoomUrl / live_room
        bili_acc = next(a for a in manifest["supportedAccounts"] if a["playerId"] == "bili_video_only")
        self.assertNotIn("liveRoomUrl", bili_acc)
        self.assertNotEqual(bili_acc["accountKind"], "live_room")
        self.assertTrue(
            any(
                a["type"] == "unparsed_live_room_url" and a["playerId"] == "bili_video_only"
                for a in manifest["anomalies"]
            )
        )

        # Unsupported platforms must never trigger any HTTP call during poll_manifest
        unsupported_only = poll.filter_manifest_by_player(manifest, "unsupported_mix")
        self.assertEqual(len(unsupported_only["unsupportedAccounts"]), 4)

        def fail_if_called(*args):
            raise AssertionError("unsupported platforms must never trigger HTTP requests")

        res = poller.poll_manifest(unsupported_only, http_client=fail_if_called, min_interval_sec=0.0)
        self.assertEqual(res["summary"]["polledAccounts"], 0)
        self.assertEqual(res["summary"]["unsupportedAccounts"], 4)

    def test_cli_validates_timeout_concurrency_delay_and_limit(self) -> None:
        import contextlib

        invalid_argvs = [
            ["--list", "--all", "--timeout", "0"],
            ["--list", "--all", "--timeout", "-5"],
            ["--list", "--all", "--timeout", "30.5"],
            ["--list", "--all", "--timeout", "nan"],
            ["--list", "--all", "--timeout", "inf"],
            ["--list", "--all", "--concurrency", "0"],
            ["--list", "--all", "--concurrency", "-1"],
            ["--list", "--all", "--concurrency", "5"],
            ["--list", "--all", "--delay", "0"],
            ["--list", "--all", "--delay", "-0.5"],
            ["--list", "--all", "--delay", "nan"],
            ["--list", "--all", "--delay", "inf"],
            ["--list", "--all", "--limit", "0"],
            ["--list", "--all", "--limit", "-3"],
        ]
        for argv in invalid_argvs:
            with self.subTest(argv=argv):
                err_buf = io.StringIO()
                with self.assertRaises(SystemExit) as ctx:
                    with contextlib.redirect_stderr(err_buf):
                        poll.main(argv)
                self.assertEqual(ctx.exception.code, 2)

        # Valid boundary values succeed
        for valid_argv in (
            ["--list", "--player", "ckkongbai", "--timeout", "1", "--concurrency", "1", "--delay", "0.1", "--limit", "1"],
            ["--list", "--player", "ckkongbai", "--timeout", "30", "--concurrency", "4", "--delay", "2.5"],
        ):
            with self.subTest(argv=valid_argv):
                out_buf = io.StringIO()
                with redirect_stdout(out_buf):
                    rc = poll.main(valid_argv)
                self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
