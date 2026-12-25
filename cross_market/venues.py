"""Match verified NFL and NBA game-winner markets across the two venues."""

import gzip
import json
import logging
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

UTC = timezone.utc
EASTERN = ZoneInfo("America/New_York")
POLYMARKET = "https://gamma-api.polymarket.com"
KALSHI = "https://external-api.kalshi.com"
SERIES = {"NFL": "KXNFLGAME", "NBA": "KXNBAGAME"}
TEAMS = {
    "NFL": {
        "ARI": ("Cardinals", "Arizona Cardinals"),
        "ATL": ("Falcons", "Atlanta Falcons"),
        "BAL": ("Ravens", "Baltimore Ravens"),
        "BUF": ("Bills", "Buffalo Bills"),
        "CAR": ("Panthers", "Carolina Panthers"),
        "CHI": ("Bears", "Chicago Bears"),
        "CIN": ("Bengals", "Cincinnati Bengals"),
        "CLE": ("Browns", "Cleveland Browns"),
        "DAL": ("Cowboys", "Dallas Cowboys"),
        "DEN": ("Broncos", "Denver Broncos"),
        "DET": ("Lions", "Detroit Lions"),
        "GB": ("Packers", "Green Bay Packers"),
        "HOU": ("Texans", "Houston Texans"),
        "IND": ("Colts", "Indianapolis Colts"),
        "JAC": ("Jaguars", "Jacksonville Jaguars"),
        "KC": ("Chiefs", "Kansas City Chiefs"),
        "LAC": ("Chargers", "Los Angeles Chargers"),
        "LAR": ("Rams", "Los Angeles Rams"),
        "LV": ("Raiders", "Las Vegas Raiders"),
        "MIA": ("Dolphins", "Miami Dolphins"),
        "MIN": ("Vikings", "Minnesota Vikings"),
        "NE": ("Patriots", "New England Patriots"),
        "NO": ("Saints", "New Orleans Saints"),
        "NYG": ("Giants", "New York Giants"),
        "NYJ": ("Jets", "New York Jets"),
        "PHI": ("Eagles", "Philadelphia Eagles"),
        "PIT": ("Steelers", "Pittsburgh Steelers"),
        "SEA": ("Seahawks", "Seattle Seahawks"),
        "SF": ("49ers", "San Francisco 49ers"),
        "TB": ("Buccaneers", "Tampa Bay Buccaneers"),
        "TEN": ("Titans", "Tennessee Titans"),
        "WAS": ("Commanders", "Washington Commanders"),
    },
    "NBA": {
        "ATL": ("Hawks", "Atlanta Hawks"),
        "BOS": ("Celtics", "Boston Celtics"),
        "BKN": ("Nets", "Brooklyn Nets"),
        "CHA": ("Hornets", "Charlotte Hornets"),
        "CHI": ("Bulls", "Chicago Bulls"),
        "CLE": ("Cavaliers", "Cleveland Cavaliers"),
        "DAL": ("Mavericks", "Dallas Mavericks"),
        "DEN": ("Nuggets", "Denver Nuggets"),
        "DET": ("Pistons", "Detroit Pistons"),
        "GSW": ("Warriors", "Golden State Warriors"),
        "HOU": ("Rockets", "Houston Rockets"),
        "IND": ("Pacers", "Indiana Pacers"),
        "LAC": ("Clippers", "Los Angeles Clippers"),
        "LAL": ("Lakers", "Los Angeles Lakers"),
        "MEM": ("Grizzlies", "Memphis Grizzlies"),
        "MIA": ("Heat", "Miami Heat"),
        "MIL": ("Bucks", "Milwaukee Bucks"),
        "MIN": ("Timberwolves", "Minnesota Timberwolves"),
        "NOP": ("Pelicans", "New Orleans Pelicans"),
        "NYK": ("Knicks", "New York Knicks"),
        "OKC": ("Thunder", "Oklahoma City Thunder"),
        "ORL": ("Magic", "Orlando Magic"),
        "PHI": ("76ers", "Philadelphia 76ers"),
        "PHX": ("Suns", "Phoenix Suns"),
        "POR": ("Trail Blazers", "Portland Trail Blazers"),
        "SAC": ("Kings", "Sacramento Kings"),
        "SAS": ("Spurs", "San Antonio Spurs"),
        "TOR": ("Raptors", "Toronto Raptors"),
        "UTA": ("Jazz", "Utah Jazz"),
        "WAS": ("Wizards", "Washington Wizards"),
    },
}
EXTRA_NAMES = {
    "NFL": {"jax": "JAC", "las": "LV", "la rams": "LAR", "la chargers": "LAC", "wsh": "WAS"},
    "NBA": {"la clippers": "LAC", "la lakers": "LAL", "sixers": "PHI", "blazers": "POR", "portland blazers": "POR"},
}
MONTHS = {month: index for index, month in enumerate(
    "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(), 1
)}


def normalize(text):
    return " ".join(re.findall(r"[a-z0-9]+", str(text).lower()))


def team_aliases(league):
    aliases = {normalize(name): code for code, names in TEAMS[league].items() for name in (code, *names)}
    cities = defaultdict(list)
    for code, (nickname, full_name) in TEAMS[league].items():
        cities[normalize(full_name.removesuffix(nickname))].append(code)
    aliases.update({city: codes[0] for city, codes in cities.items() if city and len(codes) == 1})
    return aliases | EXTRA_NAMES[league]


def number(value):
    try:
        result = Decimal(str(value))
        return result if result.is_finite() else None
    except InvalidOperation:
        return None


def volume(value):
    count = number(value)
    return float(count) if count is not None and 0 <= count < 10**15 else None


def price(value):
    result = number(value)
    return result if result is not None and 0 <= result <= 1 else None


def array(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return []
    return value if isinstance(value, list) else []


def records(value):
    return [row for row in array(value) if isinstance(row, dict)]


def timestamp(value):
    try:
        result = datetime.fromisoformat(str(value))
        return result.astimezone(UTC) if result.tzinfo else None
    except ValueError:
        return None


def kalshi_price(market):
    bid, ask, last = (price(market.get(field)) for field in (
        "yes_bid_dollars", "yes_ask_dollars", "last_price_dollars"
    ))
    if bid is not None and ask is not None and 0 < bid <= ask < 1:
        return (bid + ask) / 2, "Bid/ask midpoint"
    if last is not None and 0 < last < 1:
        return last, "Last trade"
    return None, None


def kalshi_index(league, events):
    index = defaultdict(list)
    series = SERIES[league]
    for event in events:
        ticker = str(event.get("event_ticker", ""))
        match = re.fullmatch(series + r"-(\d{2})([A-Z]{3})(\d{2})[A-Z0-9]+", ticker)
        if not match or match[2] not in MONTHS:
            continue
        try:
            game_date = date(2000 + int(match[1]), MONTHS[match[2]], int(match[3]))
        except ValueError:
            continue

        markets = records(event.get("markets"))
        codes = {str(market.get("ticker", "")).removeprefix(ticker + "-"): market for market in markets
                 if str(market.get("ticker", "")).startswith(ticker + "-")
                 and market.get("status") in {"active", "open"} and not market.get("result")}
        if len(markets) == len(codes) == 2 and codes.keys() <= TEAMS[league].keys():
            index[game_date.isoformat(), *sorted(codes)].append((ticker, codes))
    return index


def changes(kalshi, poly):
    return float(round((kalshi - poly) * 100, 3))


def match_games(league, poly_events, kalshi_events, now):
    aliases = team_aliases(league)
    kalshi = kalshi_index(league, kalshi_events)
    candidates = defaultdict(list)
    for event in poly_events:
        slug = str(event.get("slug", ""))
        slug_match = re.fullmatch(league.lower() + r"-([a-z0-9]+)-([a-z0-9]+)-(\d{4}-\d{2}-\d{2})", slug)
        if not slug_match or event.get("closed") or event.get("active") is False:
            continue
        moneylines = [market for market in records(event.get("markets"))
                      if market.get("sportsMarketType") == "moneyline" and market.get("question") == event.get("title")
                      and market.get("acceptingOrders") is True and not market.get("closed")]
        if len(moneylines) != 1:
            continue

        market = moneylines[0]
        game_time = timestamp(market.get("gameStartTime") or event.get("startTime") or event.get("endDate"))
        if not game_time or not now - timedelta(hours=6) <= game_time <= now + timedelta(days=3):
            continue
        game_date = game_time.astimezone(EASTERN).date().isoformat()
        slug_aliases = aliases | ({"la": "LAR"} if league == "NFL" else {})
        codes_from_slug = {slug_aliases.get(slug_match[1]), slug_aliases.get(slug_match[2])}
        valid_slug_dates = {game_date, game_time.date().isoformat()}
        codes = [aliases.get(normalize(outcome)) for outcome in array(market.get("outcomes"))]
        prices = [price(value) for value in array(market.get("outcomePrices"))]
        if (len(codes) != 2 or len(set(codes)) != 2 or None in codes or set(codes) != codes_from_slug
                or slug_match[3] not in valid_slug_dates or len(prices) != 2
                or not all(value is not None and 0 < value < 1 for value in prices)):
            continue

        hits = kalshi.get((game_date, *sorted(codes)), [])
        if len(hits) != 1:
            continue
        ticker, contracts = hits[0]
        sides = []
        for code, poly in zip(codes, prices):
            contract = contracts[code]
            kal, method = kalshi_price(contract)
            if kal is None:
                break
            sides.append({
                "code": code, "team": TEAMS[league][code][1],
                "polymarket": float(poly * 100), "kalshi": float(kal * 100),
                "gap": changes(kal, poly), "kalshiMethod": method,
                "kalshiVolume": volume(contract.get("volume_24h_fp")),
            })
        if len(sides) != 2:
            continue

        key = f"{league}:{ticker}"
        candidates[key].append({
            "id": key, "league": league, "title": " vs. ".join(side["team"] for side in sides),
            "gameTime": game_time.isoformat(), "sides": sides,
            "polymarketVolume": volume(market.get("volume24hr")),
            "sources": [
                {"name": "Polymarket", "url": f"https://polymarket.com/event/{slug}"},
                {"name": "Kalshi", "url": f"https://kalshi.com/markets/{SERIES[league].lower()}/{ticker.lower()}"},
            ],
        })
    return [rows[0] for rows in candidates.values() if len(rows) == 1]


def request_json(url, *, headers=None, body=None, timeout=9):
    request = Request(
        url, headers={"Accept": "application/json", "Accept-Encoding": "gzip", "User-Agent": "DeepSignal/1.0"}
        | (headers or {}),
        data=json.dumps(body).encode() if body is not None else None,
    )
    with urlopen(request, timeout=timeout) as response:
        limit = 16 * 1024 * 1024
        if response.headers.get("Content-Encoding", "").lower() == "gzip":
            with gzip.GzipFile(fileobj=response) as compressed:
                data = compressed.read(limit + 1)
        else:
            data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Upstream response exceeded the supported size")
        return json.loads(data)


def get_quotes(url):
    try:
        return request_json(url, timeout=5)
    except HTTPError as error:
        if error.code not in {429, 502, 503, 504}:
            raise
    except OSError:
        pass
    return request_json(url, timeout=5)


def fetch_poly(league, now):
    params = {
        # NFL events can contain hundreds of player-prop markets in the same response.
        "tag_slug": league.lower(), "closed": "false", "limit": 10 if league == "NFL" else 50,
        "end_date_min": (now - timedelta(hours=6)).isoformat(),
        "end_date_max": (now + timedelta(days=3)).isoformat(),
    }
    events = []
    for offset in range(0, 500, params["limit"]):
        query = urlencode(params | {"offset": offset})
        result = get_quotes(f"{POLYMARKET}/events?{query}")
        if not isinstance(result, list):
            raise ValueError("Invalid Polymarket event list")
        events.extend(records(result))
        if len(result) < params["limit"]:
            break
    return events


def fetch_kalshi(league):
    params = {"series_ticker": SERIES[league], "status": "open", "with_nested_markets": "true", "limit": 200}
    events = []
    for _ in range(5):
        result = get_quotes(f"{KALSHI}/trade-api/v2/events?{urlencode(params)}")
        if not isinstance(result, dict) or not isinstance(result.get("events"), list):
            raise ValueError("Invalid Kalshi event list")
        events.extend(records(result["events"]))
        cursor = result.get("cursor")
        if not cursor or params.get("cursor") == cursor:
            break
        params["cursor"] = cursor
    return events


def fetch_board(now):
    rows, errors = [], {}
    with ThreadPoolExecutor(max_workers=4) as executor:
        pending = {league: (executor.submit(fetch_poly, league, now), executor.submit(fetch_kalshi, league))
                   for league in SERIES}
        for league, (poly_future, kalshi_future) in pending.items():
            try:
                rows.extend(match_games(league, poly_future.result(), kalshi_future.result(), now))
            except (OSError, ValueError, EOFError) as error:
                logging.warning("%s Cross-Market quotes could not be loaded: %s", league, error)
                errors[league] = f"{league} live quotes are temporarily unavailable from one or both exchanges."
    if len(errors) == len(SERIES):
        raise OSError("Live quotes are temporarily unavailable from Polymarket or Kalshi.")
    return {"asOf": now.isoformat(), "rows": rows, "warnings": errors}
