import { PolymarketProvider } from "../src/lib/market-provider.ts";
import { GroqProvider } from "../src/lib/llm-provider.ts";
import { generateMarketResearch } from "../src/lib/market-research.ts";
import { persistResearchReport } from "../src/lib/report-store.ts";
import { closeDatabase } from "../src/lib/database.ts";

import { premierLeagueSeason } from "../src/lib/premier-league-forecast.ts";
import { loadPremierLeagueResults } from "../src/lib/premier-league-results.ts";
import { sportsSourceUrl } from "../src/lib/sports-articles.ts";

const [marketRef, ...sourceArgs] = process.argv.slice(2);
const sourceUrls: string[] = [];
let usePremierLeagueBaseline = false;
for (let index = 0; index < sourceArgs.length; index++) {
  if (sourceArgs[index] === "--premier-league-baseline") {
    usePremierLeagueBaseline = true;
    continue;
  }
  const url = sourceArgs[index] === "--source" && sportsSourceUrl(sourceArgs[++index] ?? "");
  if (!url) throw new Error("Use --source with a supported Chelsea FC, Premier League, Sky Sports, or The Stats Zone URL");
  if (!sourceUrls.includes(url.href)) sourceUrls.push(url.href);
}
if (sourceUrls.length > 4) throw new Error("Supply up to four sports sources");
if (!marketRef || !/^[a-z0-9-]{1,200}$/.test(marketRef)) throw new Error("Pass a Polymarket market ID or slug");
if (!process.env.GROQ_API_KEY) throw new Error("Set GROQ_API_KEY to run live research");
try {
  const provider = new PolymarketProvider();
  const market = /^\d+$/.test(marketRef) ? await provider.getMarket(marketRef, 3) : await provider.getMarketBySlug(marketRef);
  if (!market) throw new Error("Binary market not found");
  const id = market.id;
  if (sourceUrls.length && (!market.closes || !(Date.parse(market.closes) > Date.now()))) {
    throw new Error("Supplemental sports sources require an upcoming fixture");
  }
  const fixtureDate = market.question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  let results;
  if (usePremierLeagueBaseline) {
    if (!fixtureDate || !market.closes || !(Date.parse(market.closes) > Date.now()) ||
      !/^In the (?:upcoming )?Premier League match between /i.test(market.description)) {
      throw new Error("The Premier League baseline needs an upcoming Premier League fixture");
    }
    results = await loadPremierLeagueResults(premierLeagueSeason(fixtureDate));
  }
  const report = await generateMarketResearch(market, provider, new GroqProvider(process.env.GROQ_API_KEY), sourceUrls, results);
  await persistResearchReport(report);
  console.log(`Saved research report for market ${id}`);
} finally { await closeDatabase(); }
