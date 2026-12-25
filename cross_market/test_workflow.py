import tempfile
import unittest
from contextlib import closing
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from cross_market.venues import UTC, match_games, request_json
from cross_market.workflow import Markets, Snapshots, WorkflowError, choose_evidence, explain, movement, strongest

NOW = datetime(2026, 12, 24, 18, tzinfo=UTC)

POLY = {
    "title": "Warriors vs. Nuggets", "slug": "nba-gsw-den-2026-12-25",
    "startTime": "2026-12-26T03:30:00Z",
    "markets": [
        {"question": "Warriors vs. Nuggets", "sportsMarketType": "moneyline", "acceptingOrders": True,
         "outcomes": '["Warriors", "Nuggets"]', "outcomePrices": '["0.4", "0.6"]', "volume24hr": 5000},
        {"question": "Spread: Nuggets (-5)", "sportsMarketType": "spreads", "acceptingOrders": True,
         "outcomes": '["Nuggets", "Warriors"]', "outcomePrices": '["0.5", "0.5"]'},
    ],
}
TICKER = "KXNBAGAME-26DEC25DENGSW"
KALSHI = {
    "event_ticker": TICKER,
    "markets": [
        {"ticker": TICKER + "-DEN", "status": "active", "yes_bid_dollars": "0.54",
         "yes_ask_dollars": "0.56", "volume_24h_fp": "900"},
        {"ticker": TICKER + "-GSW", "status": "active", "yes_bid_dollars": "0.44",
         "yes_ask_dollars": "0.46", "volume_24h_fp": "800"},
    ],
}


class MatchingTests(unittest.TestCase):
    def test_matches_team_code_instead_of_venue_order_and_uses_eastern_game_date(self):
        [game] = match_games("NBA", [POLY], [KALSHI], NOW)
        first, second = game["sides"]
        self.assertEqual((first["code"], first["polymarket"], first["kalshi"], first["gap"]), ("GSW", 40, 45, 5))
        self.assertEqual((second["code"], second["polymarket"], second["kalshi"], second["gap"]), ("DEN", 60, 55, -5))
        self.assertEqual(game["gameTime"], "2026-12-26T03:30:00+00:00")

    def test_nfl_slug_can_use_utc_date_and_rams_abbreviation(self):
        ticker = "KXNFLGAME-26DEC25LARSEA"
        poly = {
            "title": "Rams vs. Seahawks", "slug": "nfl-la-sea-2026-12-26",
            "startTime": "2026-12-26T01:15:00Z",
            "markets": [{"question": "Rams vs. Seahawks", "sportsMarketType": "moneyline",
                         "acceptingOrders": True, "outcomes": ["Rams", "Seahawks"], "outcomePrices": [0.47, 0.53]}],
        }
        kalshi = {"event_ticker": ticker, "markets": [
            {"ticker": ticker + "-SEA", "status": "active", "last_price_dollars": "0.5"},
            {"ticker": ticker + "-LAR", "status": "active", "last_price_dollars": "0.5"},
        ]}
        [game] = match_games("NFL", [poly], [kalshi], NOW)
        self.assertEqual(game["sides"][0]["team"], "Los Angeles Rams")
        self.assertEqual(game["sides"][0]["gap"], 3.0)

    def test_rejects_ambiguous_games_and_closed_winner_market(self):
        self.assertEqual(match_games("NBA", [POLY], [KALSHI, deepcopy(KALSHI)], NOW), [])
        poly = deepcopy(POLY)
        poly["markets"][0]["closed"] = True
        self.assertEqual(match_games("NBA", [poly], [KALSHI], NOW), [])

    def test_rejects_same_teams_on_a_different_date(self):
        poly = deepcopy(POLY)
        poly["slug"] = "nba-gsw-den-2026-12-26"
        poly["startTime"] = "2026-12-26T20:00:00Z"
        self.assertEqual(match_games("NBA", [poly], [KALSHI], NOW), [])

    def test_decompresses_large_gamma_pages(self):
        import gzip
        import io

        body = io.BytesIO(gzip.compress(b'[{"title":"Game"}]'))
        body.headers = {"Content-Encoding": "gzip"}
        with patch("cross_market.venues.urlopen", return_value=body) as open_url:
            self.assertEqual(request_json("https://example.com"), [{"title": "Game"}])
            self.assertEqual(open_url.call_args.args[0].get_header("Accept-encoding"), "gzip")


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = Snapshots(Path(directory.name) / "cross_market.sqlite")
        [self.game] = match_games("NBA", [POLY], [KALSHI], NOW)

    def board(self, now=NOW, game=None, warnings=None):
        return {"asOf": now.isoformat(), "rows": [game or self.game], "warnings": warnings or {}}

    def test_snapshots_keep_first_capture_in_each_bucket_and_compare_same_team(self):
        old_time = NOW - timedelta(hours=1)
        old = deepcopy(self.game)
        old["sides"].reverse()
        next(side for side in old["sides"] if side["code"] == "DEN")["gap"] = -1
        self.store.capture(self.board(old_time, old))
        self.store.capture(self.board(old_time + timedelta(minutes=3)))
        history = self.store.history(self.game["id"], NOW.isoformat())
        windows, active = movement(self.game, strongest(self.game), NOW.isoformat(), history)
        self.assertEqual(len(history), 1)
        self.assertEqual(windows["oneHour"]["gap"], -4)
        self.assertEqual(windows["oneHour"]["absoluteGap"], 4)
        self.assertIsNone(windows["oneDay"])
        self.assertIsNone(active)

    def test_old_snapshots_are_pruned(self):
        self.store.capture(self.board(NOW - timedelta(days=15)))
        self.store.capture(self.board())
        with closing(self.store.connect()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM gap_snapshots").fetchone()[0], 1)

    def test_hunter_explains_saved_snapshot_during_live_outage(self):
        markets = Markets(self.store, fetch=lambda _: None)
        self.store.capture(self.board())
        with patch.object(markets, "live", side_effect=WorkflowError("Provider unavailable")):
            answer = explain(markets, market_id=self.game["id"], model=lambda *_: ("Skipped", []))
        self.assertIn("Denver Nuggets", answer["answer"])
        self.assertTrue(answer["warnings"])
        self.assertEqual(len(answer["sources"]), 2)

    def test_named_team_targets_its_own_price_and_context_abstains(self):
        markets = Markets(self.store, fetch=self.board)
        answer = explain(markets, question="Why is the Warriors gap different in the NBA?",
                         model=lambda *_: ("Complete", ["volume"]))
        self.assertIn("Golden State Warriors at 40.00%", answer["answer"])
        self.assertIn("cannot establish what caused the move", answer["answer"])
        self.assertEqual(len(answer["trace"]), 4)

    def test_partial_feed_keeps_available_history_and_labels_the_missing_league(self):
        markets = Markets(self.store, fetch=lambda _: self.board(warnings={"NFL": "NFL unavailable"}))
        markets.capture()
        self.assertEqual(self.store.latest()["rows"], [self.game])
        self.assertEqual(markets.hunter()["warnings"], {"NFL": "NFL unavailable"})
        answer = explain(markets, question="What is the biggest NFL gap?", model=lambda *_: ("Skipped", []))
        self.assertEqual(answer["warnings"], ["NFL unavailable"])
        self.assertEqual(answer["sources"], [])

    def test_model_cannot_add_unapproved_evidence(self):
        result = {"choices": [{"message": {"content": '{"ids":["fabricated"]}'}}]}
        with patch.dict("os.environ", {"GROQ_API_KEY": "test", "CROSS_MARKET_SERVICE_TOKEN": ""}):
            with patch("cross_market.workflow.request_json", return_value=result):
                self.assertEqual(choose_evidence("compare", {"prices": "Price", "volume": "Volume"}), ("Fallback", []))
