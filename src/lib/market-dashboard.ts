import { readPublicMarketData } from "./public-market-data.ts";
import type { PricePoint } from "./market-provider.ts";

export type DashboardMarket = {
  id: string; slug: string | null; question: string; category: string; closes: string | null;
  probability: number; volume24h: number | null; change: number | null; comparisonAt: string | null;
};

export type MarketDashboard = {
  capturedAt: string;
  comparisonHours: 1 | 24;
  featuredId: string | null;
  featuredHistory: PricePoint[];
  markets: DashboardMarket[];
};

export const signalThreshold = .06;

export function dashboardMovers(markets: DashboardMarket[]) {
  return markets.filter((market): market is DashboardMarket & { change: number } => market.change !== null)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.id.localeCompare(b.id));
}

export async function getMarketDashboard(): Promise<MarketDashboard | null> {
  try {
    const dashboard = await readPublicMarketData<MarketDashboard>("market_dashboard", "dashboard");
    if (!dashboard || !Number.isFinite(Date.parse(dashboard.capturedAt)) ||
      ![1,24].includes(dashboard.comparisonHours) || !Array.isArray(dashboard.markets) ||
      !Array.isArray(dashboard.featuredHistory)) return null;
    const now = Date.now();
    return { ...dashboard, markets: dashboard.markets.filter(market => !market.closes || Date.parse(market.closes) > now) };
  } catch {
    return null;
  }
}
