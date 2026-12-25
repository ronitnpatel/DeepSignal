import { liveMarkets } from "@/lib/live-data";
import { errorResponse } from "@/lib/api-response";
export async function GET() {
  const { markets, status } = await liveMarkets();
  if (status === "unavailable") return errorResponse("Market provider unavailable", 503);
  return Response.json({ data: markets.filter((m) => m.change24h !== null && Math.abs(m.change24h) >= .06),
    status, rule: "Absolute 24h change of at least 6 percentage points", scope: "Current discovery page" });
}
