import { marketWithFallback, historyWithFallback } from "@/lib/live-data";
import { errorResponse } from "@/lib/api-response";
export async function GET(_: Request, { params }: { params: Promise<{id: string}> }) {
  try {
    const { market } = await marketWithFallback((await params).id);
    if (!market) return errorResponse("Market not found", 404);
    const { points, status } = await historyWithFallback(market);
    return Response.json({ data: points, status, window: "1d", provider: market.provider });
  } catch { return errorResponse("Price history unavailable", 503); }
}
