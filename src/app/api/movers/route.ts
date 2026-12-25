import { liveMarkets } from "@/lib/live-data";
import { errorResponse } from "@/lib/api-response";
export async function GET() {
  const { markets, status } = await liveMarkets();
  if (status === "unavailable") return errorResponse("Market provider unavailable", 503);
  const data = markets.filter((m) => m.change24h !== null)
    .sort((a,b) => Math.abs(b.change24h!)-Math.abs(a.change24h!));
  return Response.json({ data, status, scope: "Current discovery page" });
}
