import { publicResearchQuotaConfigured } from "./public-research-quota.ts";
import type { LLMProvider } from "./llm-provider.ts";
import type { MarketDataProvider, ProviderMarket } from "./market-provider.ts";
import type { PremierLeagueMatch } from "./premier-league-model.ts";
import { createResearchGraph } from "./research-graph.ts";

export function liveResearchEnabled() {
  return process.env.ENABLE_LIVE_RESEARCH === "true" && Boolean(process.env.GROQ_API_KEY);
}

export function researchMode(host: string | null) {
  const hostname = host ? URL.parse("http://" + host)?.hostname : undefined;
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname ?? "")) {
    return liveResearchEnabled() ? "local" : null;
  }
  const publicOrigin = URL.parse(process.env.PUBLIC_RESEARCH_ORIGIN ?? "");
  return publicOrigin?.protocol === "https:" && publicOrigin.host === host &&
    process.env.GROQ_API_KEY && publicResearchQuotaConfigured() ? "public" : null;
}

export function openForResearch(market: ProviderMarket) {
  return market.closed !== true && market.closes !== null && Date.parse(market.closes) > Date.now();
}

export async function generateMarketResearch(
  market: ProviderMarket, provider: Pick<MarketDataProvider, "getHistory">, llm: LLMProvider,
  sourceUrls: string[] = [], results?: readonly PremierLeagueMatch[],
) {
  const history = await provider.getHistory(market).catch(() => []);
  const { report } = await createResearchGraph(llm, sourceUrls, results).invoke({ market, history });
  return report;
}
