"""Offline regression fixtures for the three Liquipedia workflow steps."""

import gzip
import io
import json
import tempfile
import unittest
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

from scripts import sync_algs_majors as majors
from scripts import sync_cc_roster as roster
from scripts import sync_liquipedia_players as settings
from scripts import sync_player_winnings as winnings


CC = "Apex Legends Global Series/2026/Split 1/Challenger Circuit 1/EMEA"
PLQ = "Apex Legends Global Series/2026/Split 1/Pro League/Qualifiers/EMEA"
CARD = "{{TeamCard\n|team=Test|p1=Alice\n}}"
HARDWARE = "{{Infobox player|status=Active\n}}\n{{Hardware table|keyboard-model=Board}}"


def mouse(name):
    row = f"<tr><td>{name}</td>" + "<td>1</td>" * 10 + "</tr>"
    return {"parse": {"text": {"*": row}}}


def listing(key, *titles):
    return {"query": {key: [{"title": title} for title in titles]}}


def revisions(**pages):
    return {"query": {"pages": {
        str(i): {"title": t, "revisions": [{"slots": {"main": {"*": content}}}]}
        for i, (t, content) in enumerate(pages.items())
    }}}


def response(data):
    body = io.BytesIO(gzip.compress(json.dumps(data).encode()))
    body.headers = {"Content-Encoding": "gzip"}
    return body


class OfflineSync(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.lp, self.cc, self.curated, self.wiki = [root / f"{k}.json" for k in ("lp", "cc", "curated", "wiki")]
        self.lp.write_text('{"players":[{"wikiTitle":"Alice","bio":{"approxTotalWinnings":"$5"}}]}')
        self.cc.write_text('{"pages":[],"rosters":{"old":[]}}')
        self.curated.write_text('[{"links":{"liquipedia":"/Alice"}}]')
        self.wiki.write_text('[{"wikiTitle":"Bob"}]')
        self.before = {path: path.read_bytes() for path in root.iterdir()}
        stack.enter_context(patch.multiple(settings, OUTPUT_PATH=self.lp, FEATURED_HARDWARE_TITLES=[],
                                           LEGACY_LIQUIPEDIA_SYNC_DISABLED=False,
                                           _last_request_ts=0, _last_parse_ts=0))
        stack.enter_context(patch.multiple(winnings, PLAYERS_PATH=self.curated, LP_PLAYERS_PATH=self.lp,
                                           WIKI_CATALOG_PATH=self.wiki))
        stack.enter_context(patch.object(roster, "OUT_PATH", self.cc))
        stack.enter_context(patch("sys.argv", ["sync"]))
        stack.enter_context(redirect_stdout(io.StringIO()))
        stack.enter_context(redirect_stderr(io.StringIO()))
        self.sleep = stack.enter_context(patch("time.sleep"))
        self.open = stack.enter_context(patch("urllib.request.urlopen", side_effect=AssertionError("offline")))

    def assert_unchanged(self):
        for path, original in self.before.items():
            self.assertEqual(path.read_bytes(), original)

    def test_settings_failure_does_not_publish(self):
        base = [mouse("Alice"), mouse("Bob")]
        hardware = listing("embeddedin", "Alice", "Bob")
        for replies in (
            [{"parse": {"text": {"*": "<html/>"}}}],
            [mouse("Alice"), TimeoutError()],
            [mouse("Alice"), mouse("")],
            base + [listing("embeddedin")],
            base + [hardware, revisions(Alice=HARDWARE)],
            base + [hardware, revisions(Alice="unparsed", Bob="unparsed")],
        ):
            with self.subTest(replies=replies), patch.object(settings, "api_get", side_effect=replies):
                with self.assertRaises((ValueError, TimeoutError)):
                    settings.main()
                self.assert_unchanged()

    def test_settings_redirect_and_previous_winnings(self):
        pages = revisions(Alice=HARDWARE)
        pages["query"]["redirects"] = [{"from": "Alias", "to": "Alice"}]
        replies = [mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alias", "Alice"), pages]
        with patch.object(settings, "api_get", side_effect=replies):
            self.assertEqual(settings.main(), 0)
        result = json.loads(self.lp.read_text())
        self.assertEqual((result["total"], result["enrichedHardwareCount"]), (2, 1))
        alice = next(row for row in result["players"] if row["name"] == "Alice")
        self.assertEqual(alice["bio"], {"status": "Active", "approxTotalWinnings": "$5"})

    def test_hardware_revision_continuation_keeps_redirect_and_rate_limit(self):
        first = revisions(Alice=HARDWARE)
        first["query"]["pages"]["1"] = {"title": "Robert"}
        first["query"]["redirects"] = [{"from": "Bob", "to": "Robert"}]
        first["continue"] = {"rvcontinue": "2|0", "continue": "||"}
        last = revisions(Alice=HARDWARE, Robert=HARDWARE)
        del last["query"]["pages"]["0"]["revisions"]
        self.open.side_effect = [response(data) for data in (
            mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alice", "Bob"), first, last)]
        with patch("time.monotonic", return_value=100):
            self.assertEqual(settings.main(), 0)
        requests = [parse_qs(urlsplit(call.args[0].full_url).query) for call in self.open.call_args_list]
        self.assertEqual(requests[-1], {**requests[-2], "rvcontinue": ["2|0"], "continue": ["||"]})
        self.assertAlmostEqual(self.sleep.call_args.args[0], settings.QUERY_INTERVAL_SEC)
        players = json.loads(self.lp.read_text())["players"]
        self.assertEqual({p["name"]: p["peripherals"]["keyboard"] for p in players},
                         {"Alice": "Board", "Bob": "Board"})

    def test_invalid_or_incomplete_revision_continuation_does_not_publish(self):
        first = revisions(Alice=HARDWARE)
        first["continue"] = {"rvcontinue": "next", "continue": "||"}
        for tail in ([first], [revisions(Alice=HARDWARE)], [TimeoutError()],
                     [{**first, "continue": {"rvcontinue": "", "continue": "||"}}]):
            replies = [mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alice", "Bob"), first, *tail]
            with self.subTest(tail=tail), patch.object(settings, "api_get", side_effect=replies):
                with self.assertRaises((ValueError, TimeoutError)):
                    settings.main()
                self.assert_unchanged()

    def test_missing_hardware_discovery_preserves_gear_and_fresh_mouse_settings(self):
        previous = {"wikiTitle": "Bob", "hasFullHardware": True, "hardwareUpdated": "2025-01-01",
                    "peripherals": {"keyboard": "Old", "mouse": "Previous", "resolution": "1920×1080"},
                    "gearHistory": [{"field": "keyboard", "from": "First", "to": "Old"}]}
        self.lp.write_text(json.dumps({"players": [previous]}))
        replies = [mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alice"), revisions(Alice=HARDWARE)]
        with patch.object(settings, "api_get", side_effect=replies):
            self.assertEqual(settings.main(), 0)
        result = json.loads(self.lp.read_text())
        self.assertEqual(result["enrichedHardwareCount"], 2)
        bob = next(p for p in result["players"] if p["name"] == "Bob")
        for field in ("hardwareUpdated", "hasFullHardware", "gearHistory"):
            self.assertEqual(bob[field], previous[field])
        self.assertEqual(bob["peripherals"]["keyboard"], "Old")
        self.assertEqual(bob["peripherals"]["resolution"], "1920×1080")
        self.assertEqual(bob["peripherals"]["mouse"], "1")

    def test_one_bad_hardware_page_cannot_erase_previous_keyboard(self):
        previous = {"wikiTitle": "Bob", "hasFullHardware": True, "peripherals": {"keyboard": "Old"}}
        self.lp.write_text(json.dumps({"players": [previous]}))
        original = self.lp.read_bytes()
        broken = HARDWARE.replace("keyboard-model=", "broken-")
        replies = [mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alice", "Bob"),
                   revisions(Alice=HARDWARE, Bob=broken)]
        with patch.object(settings, "api_get", side_effect=replies):
            with self.assertRaisesRegex(ValueError, "Bob"):
                settings.main()
        self.assertEqual(self.lp.read_bytes(), original)

    def test_redirect_enriches_existing_mouse_row(self):
        pages = revisions(Canonical=HARDWARE)
        pages["query"]["redirects"] = [{"from": "Alice", "to": "Canonical"}]
        replies = [mouse('<a href="/apexlegends/Alice">Ace</a>'), mouse("Bob"),
                   listing("embeddedin", "Canonical", "Alice"), pages]
        with patch.object(settings, "api_get", side_effect=replies):
            self.assertEqual(settings.main(), 0)
        players = json.loads(self.lp.read_text())["players"]
        self.assertEqual(len(players), 2)
        ace = next(p for p in players if p["id"] == "ace")
        self.assertEqual((ace["name"], ace["wikiTitle"], ace["dpi"]), ("Ace", "Alice", "1"))
        self.assertEqual(ace["peripherals"]["keyboard"], "Board")
        self.assertEqual(ace["bio"]["approxTotalWinnings"], "$5")

    def test_late_alias_keeps_canonical_history_and_winnings(self):
        previous = {"wikiTitle": "Alice", "peripherals": {"keyboard": "Old"},
                    "bio": {"approxTotalWinnings": "$5"}}
        self.lp.write_text(json.dumps({"players": [previous]}))
        redirected = revisions(Alice=HARDWARE)
        redirected["query"]["redirects"] = [{"from": "Alias", "to": "Alice"}]
        replies = [mouse('<a href="/apexlegends/Alias">Ace</a>'), mouse("Bob"),
                   listing("embeddedin", "Alice", "Alias"), revisions(Alice=HARDWARE), redirected]
        with patch.object(settings, "BATCH_SIZE", 1), patch.object(settings, "api_get", side_effect=replies):
            self.assertEqual(settings.main(), 0)
        players = json.loads(self.lp.read_text())["players"]
        self.assertEqual(len(players), 2)
        ace = next(p for p in players if p["name"] == "Ace")
        self.assertEqual(ace["gearHistory"][0]["from"], "Old")
        self.assertEqual(ace["bio"]["approxTotalWinnings"], "$5")

    def test_confirmed_redirect_merges_two_mouse_rows_with_stable_identity(self):
        previous = {"wikiTitle": "Alias", "name": "Ace", "id": "ace",
                    "peripherals": {"keyboard": "Old"}, "bio": {"approxTotalWinnings": "$5"}}
        self.lp.write_text(json.dumps({"players": [previous]}))
        redirected = revisions(Alice=HARDWARE)
        redirected["query"]["redirects"] = [{"from": "Alias", "to": "Alice"}]
        alias = mouse('<a href="/apexlegends/Alias">Ace</a>')
        for rows in ([mouse("Alice"), alias], [alias, mouse("Alice")]):
            replies = [*rows, listing("embeddedin", "Alice", "Alias"), revisions(Alice=HARDWARE), redirected]
            with patch.object(settings, "BATCH_SIZE", 1), patch.object(settings, "api_get", side_effect=replies):
                self.assertEqual(settings.main(), 0)
            player, = json.loads(self.lp.read_text())["players"]
            self.assertEqual((player["id"], player["name"], player["wikiTitle"]), ("ace", "Ace", "Alias"))
            self.assertEqual(player["peripherals"]["keyboard"], "Board")
            self.assertEqual(player["gearHistory"][0]["from"], "Old")
            self.assertEqual(player["bio"]["approxTotalWinnings"], "$5")

    def test_new_redirect_keeps_primary_mouse_identity(self):
        pages = revisions(Canonical=HARDWARE)
        pages["query"]["redirects"] = [{"from": "Alias", "to": "Canonical"}]
        replies = [mouse('<a href="/apexlegends/Alias">Ace</a>'), mouse("Canonical"),
                   listing("embeddedin", "Canonical", "Alias"), pages]
        with patch.object(settings, "api_get", side_effect=replies):
            self.assertEqual(settings.main(), 0)
        player, = json.loads(self.lp.read_text())["players"]
        self.assertEqual((player["id"], player["wikiTitle"], player["peripherals"]["keyboard"]),
                         ("ace", "Alias", "Board"))

    def test_partial_hardware_cannot_drop_known_field(self):
        self.lp.write_text('{"players":[{"wikiTitle":"Alice","peripherals":{"keyboard":"Old"}}]}')
        original = self.lp.read_bytes()
        partial = HARDWARE.replace("keyboard-model=", "mouse-model=Mouse|broken-")
        replies = [mouse("Alice"), mouse("Bob"), listing("embeddedin", "Alice", "Bob"),
                   revisions(Alice=partial, Bob=HARDWARE)]
        with patch.object(settings, "api_get", side_effect=replies), self.assertRaisesRegex(ValueError, "Alice"):
            settings.main()
        self.assertEqual(self.lp.read_bytes(), original)

    def test_incomplete_winnings_do_not_update_any_file(self):
        for output in ("", "__K0__=99", "__K0__=9\n__K0__=8", "__K0__=9\n__K1__=error"):
            with self.subTest(output=output), patch.object(winnings, "lp_expand", return_value=output):
                with self.assertRaises(ValueError):
                    winnings.main()
                self.assert_unchanged()
        with patch.object(winnings, "BATCH_SIZE", 1), patch.object(
            winnings, "lp_expand", side_effect=["__K0__=99", TimeoutError()]
        ):
            with self.assertRaises(TimeoutError):
                winnings.main()
            self.assert_unchanged()

    def test_winnings_allow_zero_and_out_of_order_results(self):
        with patch.object(winnings, "lp_expand", return_value="__K1__=0\n__K0__=1,234.56"):
            self.assertEqual(winnings.main(), 0)
        self.assertEqual(json.loads(self.lp.read_text())["players"][0]["bio"]["approxTotalWinnings"], "$1,235")
        self.assertEqual(json.loads(self.curated.read_text())[0]["bio"]["approxTotalWinnings"], "$1,235")
        self.assertEqual(self.wiki.read_bytes(), self.before[self.wiki])

    def test_zero_clears_only_confirmed_winnings(self):
        self.curated.write_text('[{"links":{"liquipedia":"/Alice"},"bio":{"approxTotalWinnings":"$3","status":"Active"}}]')
        self.wiki.write_text('[{"wikiTitle":"Alice","bio":{"approxTotalWinnings":"$4"}},'
                             '{"wikiTitle":"Bob","bio":{"approxTotalWinnings":"$9"}}]')
        with patch("sys.argv", ["sync", "--limit", "1"]), patch.object(winnings, "lp_expand", return_value="__K0__=0.00"):
            self.assertEqual(winnings.main(), 0)
        self.assertEqual(json.loads(self.curated.read_text())[0]["bio"], {"status": "Active"})
        self.assertNotIn("approxTotalWinnings", json.loads(self.lp.read_text())["players"][0].get("bio", {}))
        alice, bob = json.loads(self.wiki.read_text())
        self.assertNotIn("approxTotalWinnings", alice.get("bio", {}))
        self.assertEqual(bob["bio"]["approxTotalWinnings"], "$9")

    def test_second_winnings_replace_failure_restores_all_files(self):
        replace = Path.replace
        attempted = []

        def fail_second(src, dst):
            if Path(dst) in self.before:
                attempted.append(Path(dst))
                if len(attempted) == 2:
                    raise OSError("second replacement")
            return replace(src, dst)

        with patch.object(winnings, "lp_expand", return_value="__K0__=99\n__K1__=42"), \
                patch.object(Path, "replace", fail_second):
            with self.assertRaisesRegex(OSError, "second replacement"):
                winnings.main()
        self.assertEqual(len(set(attempted)), 2)
        self.assert_unchanged()
        self.assertEqual(set(self.lp.parent.iterdir()), set(self.before))

    def test_stage_failure_before_first_replace(self):
        with patch.object(winnings, "lp_expand", return_value="__K0__=99\n__K1__=42"), \
                patch.object(winnings.shutil, "copy2", side_effect=[None, None, OSError("backup")]), \
                patch.object(Path, "replace") as replace, self.assertRaisesRegex(OSError, "backup"):
            winnings.main()
        replace.assert_not_called()
        self.assert_unchanged()
        self.assertEqual(set(self.lp.parent.iterdir()), set(self.before))

    def test_encoded_titles_share_one_confirmed_total(self):
        self.curated.write_text('[{"links":{"liquipedia":"/A%5FB#section"}}]')
        self.lp.write_text('{"players":[{"wikiTitle":"A B"}]}')
        self.wiki.write_text('[{"wikiTitle":"A_B"}]')
        with patch.object(winnings, "lp_expand", return_value="__K0__=20"):
            self.assertEqual(winnings.main(), 0)
        for row in (json.loads(self.curated.read_text())[0], json.loads(self.lp.read_text())["players"][0],
                    json.loads(self.wiki.read_text())[0]):
            self.assertEqual(row["bio"]["approxTotalWinnings"], "$20")

    def test_empty_and_partial_rosters_do_not_replace_index(self):
        for pages in (revisions(), revisions(**{CC: CARD}), revisions(**{CC: CARD, PLQ: ""}),
                      revisions(**{CC: "none", PLQ: "none"})):
            with self.subTest(pages=pages), patch.object(roster, "list_cc_titles", return_value=[CC, PLQ]), \
                    patch.object(roster, "lp_query", return_value=pages):
                with self.assertRaises(ValueError):
                    roster.main()
                self.assert_unchanged()

    def test_roster_pagination_and_page_without_rosters(self):
        first = listing("allpages", CC)
        first["continue"] = {"apcontinue": "next"}
        replies = [first, listing("allpages", PLQ), revisions(**{CC: CARD, PLQ: "Upcoming"})]
        with patch("sys.argv", ["sync", "--years", "2026"]), patch.object(roster, "lp_query", side_effect=replies):
            self.assertEqual(roster.main(), 0)
        result = json.loads(self.cc.read_text())
        self.assertEqual((result["pagesScanned"], result["uniquePlayers"]), (2, 1))
        self.assertEqual(result["rosters"]["alice"][0]["p"], 0)

    def test_roster_revision_continuation_keeps_both_events(self):
        first = revisions(**{CC: CARD})
        first["continue"] = {"rvcontinue": "2|0", "continue": "||"}
        replies = [first, revisions(**{PLQ: CARD})]
        with patch.object(roster, "list_cc_titles", return_value=[CC, PLQ]), \
                patch.object(roster, "lp_query", side_effect=replies) as query:
            self.assertEqual(roster.main(), 0)
        initial, following = query.call_args_list
        self.assertEqual(following.args[0], {**initial.args[0], **first["continue"]})
        entries = json.loads(self.cc.read_text())["rosters"]["alice"]
        self.assertEqual({r["k"] for r in entries}, {"CC", "PLQ"})

    def test_roster_revision_continuations_are_bounded_even_with_complete_pages(self):
        replies = [{**revisions(**{CC: CARD}), "continue": {"rvcontinue": token, "continue": "||"}}
                   for token in ("one", "two", "three")]
        with patch.object(settings, "MAX_REVISION_CONTINUATIONS", 2), \
                patch.object(roster, "list_cc_titles", return_value=[CC]), \
                patch.object(roster, "lp_query", side_effect=replies) as query:
            with self.assertRaisesRegex(ValueError, "excessive"):
                roster.main()
            self.assertEqual(query.call_count, 3)
        self.assert_unchanged()

    def test_teamcard_inline_close_does_not_swallow_next_player(self):
        second = CARD.replace("Alice", "Bob").replace("Test", "Other")
        for first in (CARD, CARD.replace("\n}}", "}}")):
            pages = revisions(**{CC: first + "\n" + second})
            with patch.object(roster, "list_cc_titles", return_value=[CC]), \
                    patch.object(roster, "lp_query", return_value=pages):
                self.assertEqual(roster.main(), 0)
            entries = json.loads(self.cc.read_text())["rosters"]
            self.assertEqual({k: v[0]["t"] for k, v in entries.items()}, {"alice": "Test", "bob": "Other"})

    def test_unclosed_teamcard_does_not_publish_partial_roster(self):
        pages = revisions(**{CC: CARD + "\n{{TeamCard\n|team=Other|p1=Bob"})
        with patch.object(roster, "list_cc_titles", return_value=[CC]), \
                patch.object(roster, "lp_query", return_value=pages):
            with self.assertRaisesRegex(ValueError, "Unclosed TeamCard"):
                roster.main()
        self.assert_unchanged()

    def test_roster_rejects_loss_of_previous_source(self):
        previous = {"years": ["2026"], "pages": ["https://liquipedia.net/apexlegends/" + PLQ.replace(" ", "_")]}
        self.cc.write_text(json.dumps(previous))
        replies = [listing("allpages", CC, PLQ), revisions(**{CC: CARD, PLQ: "unparsed"})]
        with patch("sys.argv", ["sync", "--years", "2026"]), patch.object(roster, "lp_query", side_effect=replies):
            with self.assertRaisesRegex(ValueError, "Lost"):
                roster.main()
        self.assertEqual(json.loads(self.cc.read_text()), previous)

    def test_roster_redirect_keeps_requested_event(self):
        def query(params):
            if params.get("redirects") != "1":
                return revisions(**{CC: "#REDIRECT [[Archive]]", PLQ: CARD})
            pages = revisions(Archive=CARD, **{PLQ: CARD})
            pages["query"]["redirects"] = [{"from": CC, "to": "Archive"}]
            return pages

        with patch.object(roster, "list_cc_titles", return_value=[CC, PLQ]), \
                patch.object(roster, "lp_query", side_effect=query):
            self.assertEqual(roster.main(), 0)
        result = json.loads(self.cc.read_text())
        events = {r["k"]: r for r in result["rosters"]["alice"]}
        self.assertEqual(set(events), {"CC", "PLQ"})
        self.assertEqual((events["CC"]["e"], events["CC"]["r"]), ("2026 Split 1 CC #1", "EMEA"))
        self.assertTrue(result["pages"][events["CC"]["p"]].endswith(CC.replace(" ", "_")))

    def test_two_regions_redirecting_to_one_page_keep_both_sources(self):
        other = CC.replace("EMEA", "Americas")
        pages = revisions(Archive=CARD)
        pages["query"]["redirects"] = [{"from": t, "to": "Archive"} for t in (CC, other)]
        with patch.object(roster, "list_cc_titles", return_value=[CC, other]), \
                patch.object(roster, "lp_query", return_value=pages):
            self.assertEqual(roster.main(), 0)
        result = json.loads(self.cc.read_text())
        entries = result["rosters"]["alice"]
        self.assertEqual({r["r"] for r in entries}, {"EMEA", "Americas"})
        for entry in entries:
            self.assertTrue(result["pages"][entry["p"]].endswith("/" + entry["r"]))

    def test_partial_discovery_is_fatal(self):
        first = listing("embeddedin", "Alice")
        first["continue"] = {"eicontinue": "cursor"}
        for last in (first, listing("embeddedin"), {"query": {"embeddedin": {}}}):
            with patch.object(settings, "api_get", side_effect=[first, last]):
                with self.assertRaises(ValueError):
                    settings.fetch_hardware_table_titles()
        with patch.object(roster, "lp_query", side_effect=[listing("allpages", CC), listing("allpages")]):
            with self.assertRaises(ValueError):
                roster.main()
        self.assert_unchanged()

    def test_replace_failure_keeps_original_and_cleans_up(self):
        with patch.object(Path, "replace", side_effect=OSError("interrupted")):
            with self.assertRaises(OSError):
                settings.write_snapshot(self.lp, {"players": []})
        self.assertEqual(set(self.lp.parent.iterdir()), set(self.before))
        self.assert_unchanged()

    def test_api_error_is_fatal_even_with_http_success(self):
        self.open.side_effect = [response({"error": {"code": "badrequest"}})]
        with self.assertRaisesRegex(RuntimeError, "badrequest"):
            roster.main()
        self.assert_unchanged()

    def test_transient_errors_retry_and_observe_parse_interval(self):
        self.open.side_effect = [HTTPError("", 429, "busy", {"Retry-After": "42"}, None),
                                 URLError("temporary"), response(mouse("Alice"))]
        with patch("time.monotonic", return_value=100):
            self.assertEqual(settings.api_get({"action": "parse"}), mouse("Alice"))
        self.sleep.assert_any_call(42)
        self.sleep.assert_any_call(31)
        self.assertEqual(self.open.call_count, 3)

    def test_invalid_json_and_long_retry_after_stop_immediately(self):
        invalid = io.BytesIO(b"<html/>")
        invalid.headers = {}
        self.open.side_effect = [invalid, HTTPError("", 429, "busy", {"Retry-After": "300"}, None)]
        with self.assertRaisesRegex(ValueError, "invalid JSON"):
            settings.main()
        with self.assertRaisesRegex(RuntimeError, "Retry-After"):
            winnings.main()
        self.assertEqual(self.open.call_count, 2)
        self.assert_unchanged()

    def test_retry_exhaustion_and_forbidden_are_fatal(self):
        self.open.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            winnings.main()
        self.assertEqual(self.open.call_count, 3)
        self.open.reset_mock()
        self.open.side_effect = HTTPError("", 403, "forbidden", {}, None)
        with self.assertRaises(HTTPError):
            roster.main()
        self.open.assert_called_once()
        self.assert_unchanged()


class LegacyLiquipediaFailClosedGate(unittest.TestCase):
    ROOT = Path(__file__).resolve().parent.parent

    def test_all_legacy_liquipedia_entrypoints_fail_closed_without_network(self):
        self.assertTrue(settings.LEGACY_LIQUIPEDIA_SYNC_DISABLED)
        self.assertTrue(majors.LEGACY_LIQUIPEDIA_SYNC_DISABLED)
        with patch("urllib.request.urlopen", side_effect=AssertionError("network forbidden")) as mocked_open:
            for label, fn in (
                ("settings.main", settings.main),
                ("settings.api_get", lambda: settings.api_get({"action": "query"})),
                ("winnings.main", winnings.main),
                ("roster.main", roster.main),
                ("majors.main", majors.main),
                ("majors.api_query", lambda: majors.api_query({"action": "query"})),
            ):
                with self.subTest(entrypoint=label):
                    with self.assertRaisesRegex(RuntimeError, r"disabled \(fail-closed\)"):
                        fn()
            mocked_open.assert_not_called()

    def test_legacy_liquipedia_workflows_have_no_cron_and_fail_closed(self):
        workflows = (
            self.ROOT / ".github" / "workflows" / "sync-liquipedia.yml",
            self.ROOT / ".github" / "workflows" / "sync-algs-majors.yml",
        )
        for wf in workflows:
            text = wf.read_text(encoding="utf-8")
            active_lines = [line for line in text.splitlines() if not line.lstrip().startswith("#")]
            active = "\n".join(active_lines)
            with self.subTest(workflow=wf.name):
                self.assertNotIn("schedule:", active)
                self.assertNotIn("cron:", active)
                self.assertNotIn("contents: write", active)
                self.assertIn("contents: read", active)
                self.assertNotIn("sync_liquipedia_players.py", active)
                self.assertNotIn("sync_player_winnings.py", active)
                self.assertNotIn("sync_cc_roster.py", active)
                self.assertNotIn("sync_algs_majors.py", active)
                self.assertNotIn("curl ", active)
                self.assertIn("exit 1", active)

    def test_ci_workflow_runs_offline_suites_without_browser_or_live_sync(self):
        ci_text = (self.ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        self.assertIn("scripts/test_*.mjs", ci_text)
        self.assertIn("tests/*.test.ts", ci_text)
        self.assertIn("scripts.test_poll_stream_settings", ci_text)
        self.assertIn("scripts.test_sync_liquipedia", ci_text)
        self.assertNotIn("check_bolin_escape.mjs", ci_text)
        self.assertNotIn("check_launcher_visual.mjs", ci_text)
        self.assertNotIn("check_livliv_browser.mjs", ci_text)
        self.assertNotIn("sync_liquipedia_players.py", ci_text)
        self.assertNotIn("sync_algs_majors.py", ci_text)
