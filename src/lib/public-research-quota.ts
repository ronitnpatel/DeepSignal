import { publicMarketDataConfigured } from "./public-market-data.ts";

export function publicResearchQuotaConfigured() {
  return publicMarketDataConfigured() && /^[a-f0-9]{64}$/.test(process.env.RESEARCH_QUOTA_SECRET ?? "");
}

export async function takePublicResearchSlot() {
  const url = new URL("/rest/v1/rpc/take_public_research_slot", process.env.MARKET_DASHBOARD_URL);
  const response = await fetch(url, {
    method: "POST",
    headers: { apikey: process.env.MARKET_DASHBOARD_PUBLISHABLE_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({ credential: process.env.RESEARCH_QUOTA_SECRET }),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Public research quota is unavailable");
  const allowed: unknown = await response.json();
  if (typeof allowed !== "boolean") throw new Error("Invalid public research quota response");
  return allowed;
}
