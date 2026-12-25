import { readFile } from "node:fs/promises";
import path from "node:path";
import { focusedMarketCount } from "./market-focus.ts";
import { PolymarketProvider, type ProviderMarket } from "./market-provider.ts";
import { databaseConfigured, latestStoredMarkets } from "./database.ts";

export const marketProvider = new PolymarketProvider();
let cache: { markets: ProviderMarket[]; fetchedAt: number } | null = null;
let pending: Promise<ProviderMarket[]> | null = null;

export function eligibleCachedMarkets(markets: ProviderMarket[], now = Date.now()) {
  return markets.filter((market) => !(market.closes && Date.parse(market.closes) <= now));
}

export async function liveMarkets(): Promise<{ markets: ProviderMarket[]; status: "live" | "cached" | "unavailable" }> {
  if (cache && Date.now() - cache.fetchedAt < 60_000) return { markets: cache.markets, status: "live" };
  try {
    if (!pending) pending = marketProvider.discoverFocused(focusedMarketCount).finally(() => { pending = null; });
    const markets = await pending;
    cache = { markets, fetchedAt: Date.now() };
    return { markets, status: "live" };
  } catch {
    const cached = eligibleCachedMarkets(cache?.markets ?? []);
    if (cached.length) return { markets: cached, status: "cached" };
    if (databaseConfigured()) {
      try {
        const markets = eligibleCachedMarkets(await latestStoredMarkets(focusedMarketCount, true));
        if (markets.length) return { markets, status: "cached" };
      } catch { console.error("Stored market data could not be loaded."); }
    }
    try {
      const saved = JSON.parse(await readFile(path.join(process.cwd(), ".data", "latest.json"), "utf8")) as { markets: ProviderMarket[] };
      const markets = Array.isArray(saved.markets) ? eligibleCachedMarkets(saved.markets.filter(market => market.focused)) : [];
      if (markets.length) return { markets, status: "cached" };
    } catch { /* No local snapshot is available. */ }
    return { markets: [], status: "unavailable" };
  }
}
export async function marketWithFallback(id: string, slug?: string) {
  if (slug) {
    try {
      const market = await marketProvider.getMarketBySlug(slug);
      if (market?.id === id) return { market, status: "live" as const };
    } catch { /* Try the numeric market ID below. */ }
  }
  try { return { market: await marketProvider.getMarket(id), status: "live" as const }; }
  catch (error) {
    if (databaseConfigured()) {
      const { storedMarket } = await import("./database.ts");
      const market = await storedMarket(id);
      if (market) {
        const savedSlug = market.slug ?? URL.parse(market.url ?? "")?.pathname.split("/").at(-1);
        if (savedSlug && savedSlug !== slug) {
          try {
            const refreshed = await marketProvider.getMarketBySlug(savedSlug);
            if (refreshed?.id === id) return { market: refreshed, status: "live" as const };
          } catch { /* Keep the saved market as a fallback. */ }
        }
        return { market, status: "cached" as const };
      }
    }
    throw error;
  }
}
export async function historyWithFallback(market: ProviderMarket) {
  try {
    const points = await marketProvider.getHistory(market);
    if (points.length) return { points, status: "provider" as const };
  } catch { /* Try recorded observations below. */ }
  if (databaseConfigured()) {
    const { storedHistory } = await import("./database.ts");
    const points = await storedHistory(market.id);
    if (points.length) return { points, status: "stored" as const };
  }
  return { points: [], status: "unavailable" as const };
}
