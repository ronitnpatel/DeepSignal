import type { Evidence } from "./evidence.ts";
import type { ProviderMarket } from "./market-provider.ts";
import { premierLeagueModel, type PremierLeagueMatch } from "./premier-league-model.ts";
import { premierLeagueResultsUrl, premierLeagueTeam } from "./premier-league-results.ts";
import { fixtureTeams } from "./sports-evidence.ts";

export const premierLeagueEstimateMethod = "premier-league-elo-v1";

export function premierLeagueSeason(date: string) {
  return Number(date.slice(0, 4)) - Number(Number(date.slice(5, 7)) < 7);
}

function corroborates(source: Evidence, team: string, match: PremierLeagueMatch) {
  const isHome = team === match.home;
  return source.excerpt.split("\n").some((line) => {
    const [heading, results] = line.split(" results (listed from that team's perspective): ");
    if (!results || premierLeagueTeam(heading) !== team) return false;
    return results.split(" | ").some((result) => {
      const score = result.match(/^(\d+) - (\d+) vs (.+?) \(([ha])\) (\d{1,2} [A-Za-z]{3} \d{4}) Premier League$/);
      if (!score) return false;
      const [, scored, conceded, opponent, venue, date] = score;
      return new Date(date + " UTC").toJSON()?.slice(0, 10) === match.date &&
        premierLeagueTeam(opponent) === (isHome ? match.away : match.home) &&
        venue === (isHome ? "h" : "a") &&
        Number(scored) === match.goals[isHome ? 0 : 1] && Number(conceded) === match.goals[isHome ? 1 : 0];
    });
  });
}

export function verifyPremierLeagueForecast(
  market: ProviderMarket, evidence: readonly Evidence[], matches: readonly PremierLeagueMatch[], generatedAt: string,
) {
  const question = market.question.match(/^Will (.+?) win on (\d{4}-\d{2}-\d{2})\?$/i);
  const [home, away] = fixtureTeams(market.description).map(premierLeagueTeam);
  const rule = market.description.match(/\bIf (.+?) wins, this market will resolve to "Yes"/i);
  const closes = market.closes;
  const date = question?.[2];
  const team = question && premierLeagueTeam(question[1]);
  if (!date || !closes || !closes.startsWith(date) || !(Date.parse(closes) > Date.parse(generatedAt)) ||
    !/^In the (?:upcoming )?Premier League match between /i.test(market.description) ||
    !/90 minutes plus stoppage time/i.test(market.description) ||
    !home || !away || home === away || (team !== home && team !== away) ||
    !rule || premierLeagueTeam(rule[1]) !== team) {
    return { reason: "The Premier League baseline requires an upcoming regulation-time team-win market with a matching YES rule." };
  }

  const official = evidence.find((source) => {
    if (source.kind !== "official fixture" || !source.excerpt.includes(" on " + date + ".") ||
      (source.fixtureKickoff && Date.parse(source.fixtureKickoff) !== Date.parse(closes))) return false;
    const [first, second] = source.title.split("|", 1)[0].split(/\s+v(?:s\.?)?\s+/i).map(premierLeagueTeam);
    return first === home && second === away;
  });
  if (!official) return { reason: "The official source did not confirm the fixture date, home/away order or scheduled kickoff." };

  const observedAt = Date.parse(market.observedAt);
  if (!Number.isFinite(observedAt) || observedAt > Date.parse(generatedAt)) {
    return { reason: "The market snapshot could not be used as the results cutoff." };
  }
  const before = new Date(observedAt).toISOString().slice(0, 10);
  const season = premierLeagueSeason(date);
  const model = premierLeagueModel(matches, before);
  const backtest = model.backtest;
  if (backtest.matches !== 760 || !(backtest.model.brier < backtest.league.brier && backtest.model.logLoss < backtest.league.logLoss)) {
    return { reason: "The model did not beat historical league rates on both scores across the full backtest." };
  }
  const probabilities = model.forecast(home, away, season);
  const recentResults = [home, away].map((club) => matches.reduce<PremierLeagueMatch | undefined>((latest, match) =>
    match.season === season && match.date < before && (match.home === club || match.away === club) &&
      (!latest || match.date > latest.date) ? match : latest, undefined));
  if (!probabilities || !model.lastDate || recentResults.some((match) =>
    !match || Date.parse(before) - Date.parse(match.date) > 14 * 86_400_000)) {
    return { reason: "The results feed lacked enough recent Premier League matches for one or both clubs." };
  }
  const form = evidence.find((source) => source.kind === "recent form" && source.publisher === "Sky Sports" &&
    recentResults.every((match, index) => match && corroborates(source, [home, away][index], match)));
  if (!form) return { reason: "Sky Sports did not corroborate the latest result, score and venue for both clubs." };

  const percent = (value: number) => (value * 100).toFixed(1) + "%";
  const excerpt = "Elo baseline using Premier League results through " + model.lastDate + " (last included match date). " +
    "Home win " + percent(probabilities.home) + ", draw " + percent(probabilities.draw) +
    ", away win " + percent(probabilities.away) + ". The independent YES estimate is the named club's win probability. " +
    "Walk-forward backtest on " + backtest.matches + " 2024/25 and 2025/26 matches. " +
    "Brier " + backtest.model.brier.toFixed(3) + " vs " + backtest.league.brier.toFixed(3) +
    " for historical league rates. Log loss " + backtest.model.logLoss.toFixed(3) + " vs " + backtest.league.logLoss.toFixed(3) + ".";
  const source: Evidence = {
    id: "PL1", title: "Premier League results used by the Elo baseline", publisher: "Football-Data.co.uk",
    url: premierLeagueResultsUrl, publishedAt: null, retrievedAt: generatedAt, excerpt, kind: "model data",
  };
  return {
    estimate: team === home ? probabilities.home : probabilities.away, source,
    note: "The Premier League Elo baseline passed fixture and recent-result checks using [" + official.id + "] and [" +
      form.id + "]. Player availability is outside the model.",
  };
}
