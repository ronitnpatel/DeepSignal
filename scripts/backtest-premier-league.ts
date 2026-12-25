import { premierLeagueModel } from "../src/lib/premier-league-model.ts";
import { loadPremierLeagueResults } from "../src/lib/premier-league-results.ts";

const matches = await loadPremierLeagueResults();
const { backtest } = premierLeagueModel(matches, "2026-07-01");

console.log("Premier League walk-forward backtest, 2024/25 and 2025/26");
console.log(backtest.matches + " matches scored against pre-match historical league rates. Lower is better.");
console.table({ "Premier League Elo": backtest.model, "Historical league rates": backtest.league });
