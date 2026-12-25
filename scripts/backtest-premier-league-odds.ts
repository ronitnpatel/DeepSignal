import { backtestPremierLeagueOdds, parsePremierLeagueOdds } from "../src/lib/premier-league-odds-backtest.ts";
import { loadPremierLeagueResults, loadPremierLeagueSeasonCsv } from "../src/lib/premier-league-results.ts";

const season = 2025;
const history = await loadPremierLeagueResults(season - 1);
const entries = parsePremierLeagueOdds(await loadPremierLeagueSeasonCsv(season), season);
if (entries.length !== 380) throw new Error("Expected 380 matches in the 2025/26 Premier League season");

const result = backtestPremierLeagueOdds(history, entries, "2026-07-01");
console.log("2025/26 Premier League away-win benchmark");
console.log("Elo uses results from prior match dates. The odds archive supplies snapshot labels without quote timestamps.");
console.table(result.map(({ snapshot, matches, elo, market }) => ({
  odds: snapshot === "preClosing" ? "Pre-closing" : "Closing", pairs: matches,
  "Elo Brier": elo?.brier.toFixed(6) ?? "Unavailable",
  "Market Brier": market?.brier.toFixed(6) ?? "Unavailable",
  "Elo log loss": elo?.logLoss.toFixed(6) ?? "Unavailable",
  "Market log loss": market?.logLoss.toFixed(6) ?? "Unavailable",
})));
