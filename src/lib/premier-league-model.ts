export type Outcome = "home" | "draw" | "away";
type Probabilities = Record<Outcome, number>;

export type PremierLeagueMatch = {
  season: number;
  date: string;
  home: string;
  away: string;
  outcome: Outcome;
  goals: readonly [number, number];
};

const outcomes = ["home", "draw", "away"] as const;
const initialRating = 1450;
const homeAdvantage = 60;
const updateRate = 20;
const seasonCarryover = 0.75;

type Team = { rating: number; season: number; played: number };
type Scores = { brier: number; logLoss: number };
type Backtest = { matches: number; model: Scores; league: Scores };

function probabilities(home: number, away: number, drawRate: number): Probabilities {
  const homeWeight = 10 ** ((home + homeAdvantage - away) / 800);
  const awayWeight = 1 / homeWeight;
  const drawWeight = 2 * drawRate / (1 - drawRate);
  const total = homeWeight + drawWeight + awayWeight;
  return { home: homeWeight / total, draw: drawWeight / total, away: awayWeight / total };
}

function addScore(total: Scores, prediction: Probabilities, outcome: Outcome) {
  total.brier += outcomes.reduce((score, side) => score + (prediction[side] - Number(side === outcome)) ** 2, 0);
  total.logLoss -= Math.log(prediction[outcome]);
}

export function premierLeagueModel(
  matches: readonly PremierLeagueMatch[], before: string,
  onPrediction?: (match: PremierLeagueMatch, prediction: Probabilities) => void,
) {
  const teams = new Map<string, Team>();
  const counts = { home: 0, draw: 0, away: 0 };
  const backtest: Backtest = { matches: 0, model: { brier: 0, logLoss: 0 }, league: { brier: 0, logLoss: 0 } };
  const days = Map.groupBy(matches.filter((match) => match.date < before)
    .sort((a, b) => a.date.localeCompare(b.date)), (match) => match.date);
  let lastDate: string | undefined;
  let latestSeason: number | undefined;

  function teamForSeason(name: string, season: number): Team {
    const team = teams.get(name);
    if (team?.season === season) return team;
    return {
      rating: team?.season === season - 1 ? 1500 + (team.rating - 1500) * seasonCarryover : initialRating,
      season, played: 0,
    };
  }

  function leagueRates(): Probabilities {
    // Smoothing keeps all outcomes possible before there is any history.
    const total = counts.home + counts.draw + counts.away + 3;
    return { home: (counts.home + 1) / total, draw: (counts.draw + 1) / total, away: (counts.away + 1) / total };
  }

  for (const [date, games] of days) {
    const league = leagueRates();
    const predictions = games.map((game) => {
      const home = teamForSeason(game.home, game.season);
      const away = teamForSeason(game.away, game.season);
      return { game, home, away, prediction: probabilities(home.rating, away.rating, league.draw) };
    });
    // Every match on a date is predicted before any results from that date are learned.
    for (const { game, home, away, prediction } of predictions) {
      onPrediction?.(game, prediction);
      if (game.season === 2024 || game.season === 2025) {
        backtest.matches++;
        addScore(backtest.model, prediction, game.outcome);
        addScore(backtest.league, league, game.outcome);
      }
      const observed = game.outcome === "home" ? 1 : game.outcome === "draw" ? 0.5 : 0;
      const change = updateRate * (observed - prediction.home - 0.5 * prediction.draw);
      teams.set(game.home, { ...home, rating: home.rating + change, played: home.played + 1 });
      teams.set(game.away, { ...away, rating: away.rating - change, played: away.played + 1 });
      counts[game.outcome]++;
      latestSeason = game.season;
    }
    lastDate = date;
  }

  if (backtest.matches) {
    for (const scores of [backtest.model, backtest.league]) {
      scores.brier /= backtest.matches;
      scores.logLoss /= backtest.matches;
    }
  }

  return {
    backtest,
    lastDate,
    forecast(home: string, away: string, season: number) {
      if (season !== latestSeason || home === away) return null;
      const homeTeam = teams.get(home);
      const awayTeam = teams.get(away);
      if (!homeTeam || !awayTeam || homeTeam.season !== season || awayTeam.season !== season ||
        homeTeam.played < 5 || awayTeam.played < 5) return null;
      return probabilities(homeTeam.rating, awayTeam.rating, leagueRates().draw);
    },
  };
}
