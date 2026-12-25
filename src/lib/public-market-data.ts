export function publicMarketDataConfigured() {
  return Boolean(process.env.MARKET_DASHBOARD_URL && process.env.MARKET_DASHBOARD_PUBLISHABLE_KEY);
}

export async function readPublicMarketData<T>(table: "market_dashboard" | "market_research_board" | "bls_source_cache" | "sp_announcement_feed", column: "dashboard" | "board" | "sources" | "feed") {
  const host = process.env.MARKET_DASHBOARD_URL;
  const key = process.env.MARKET_DASHBOARD_PUBLISHABLE_KEY;
  if (!host || !key) throw new Error("Public market data is not configured");
  const url = new URL("/rest/v1/" + table, host);
  url.searchParams.set("select", column);
  url.searchParams.set("singleton", "eq.true");
  const response = await fetch(url, {
    headers: { apikey: key },
    signal: AbortSignal.timeout(5000),
    next: { revalidate: 60 },
  });
  if (!response.ok) throw new Error("Public market data is temporarily unavailable");
  const [row] = await response.json() as Record<typeof column, T>[];
  if (!row?.[column]) throw new Error("No public market data has been published");
  return row[column];
}
