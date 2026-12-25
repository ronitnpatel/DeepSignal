import { binaryLogLoss, brierError } from "./evaluation.ts";
import { premierLeagueModel, type PremierLeagueMatch } from "./premier-league-model.ts";
import { parsePremierLeagueResults } from "./premier-league-results.ts";

const snapshots = ["preClosing", "closing"] as const;

function normalizedAwayProbability(row: string[], indexes: number[]) {
  const odds = indexes.map((index) => Number(row[index]));
  if (!odds.every((price) => Number.isFinite(price) && price > 1)) return null;
  const [home, draw, away] = odds.map((price) => 1 / price);
  return away / (home + draw + away);
}

export function parsePremierLeagueOdds(csv: string, season: number) {
  const matches = parsePremierLeagueResults(csv, season);
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const columns = header.replace(/^\uFEFF/, "").split(",");
  const preClosing = ["AvgH", "AvgD", "AvgA"].map((name) => columns.indexOf(name));
  const closing = ["AvgCH", "AvgCD", "AvgCA"].map((name) => columns.indexOf(name));
  if ([...preClosing, ...closing].some((index) => index < 0)) throw new Error("Missing Premier League market-average odds columns");
  return rows.filter((row) => row.startsWith("E0,")).map((row, index) => {
    const cells = row.split(",");
    if (cells.length !== columns.length) throw new Error("Invalid Premier League odds row width");
    return {
      match: matches[index],
      preClosing: normalizedAwayProbability(cells, preClosing),
      closing: normalizedAwayProbability(cells, closing),
    };
  });
}

type Scores = { brier: number; logLoss: number };

function addScore(scores: Scores, probability: number, outcome: 0 | 1) {
  scores.brier += brierError(probability, outcome);
  scores.logLoss += binaryLogLoss(probability, outcome);
}

export function backtestPremierLeagueOdds(
  history: readonly PremierLeagueMatch[], entries: ReturnType<typeof parsePremierLeagueOdds>, before: string,
) {
  const paired = {
    preClosing: { matches: 0, elo: { brier: 0, logLoss: 0 }, market: { brier: 0, logLoss: 0 } },
    closing: { matches: 0, elo: { brier: 0, logLoss: 0 }, market: { brier: 0, logLoss: 0 } },
  };
  const byMatch = new Map(entries.map((entry) => [entry.match, entry]));
  premierLeagueModel([...history, ...byMatch.keys()], before, (match, prediction) => {
    const entry = byMatch.get(match);
    if (!entry) return;
    const outcome = match.outcome === "away" ? 1 : 0;
    for (const snapshot of snapshots) {
      const probability = entry[snapshot];
      if (probability === null) continue;
      const total = paired[snapshot];
      total.matches++;
      addScore(total.elo, prediction.away, outcome);
      addScore(total.market, probability, outcome);
    }
  });

  function average(scores: Scores, count: number) {
    return count ? { brier: scores.brier / count, logLoss: scores.logLoss / count } : null;
  }
  return snapshots.map((snapshot) => {
    const { matches, elo, market } = paired[snapshot];
    return { snapshot, matches, elo: average(elo, matches), market: average(market, matches) };
  });
}
