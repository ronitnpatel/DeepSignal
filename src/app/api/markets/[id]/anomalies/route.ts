import { marketWithFallback, historyWithFallback } from "@/lib/live-data";
import { analyzeMarket } from "@/lib/analytics";
import { errorResponse } from "@/lib/api-response";
export async function GET(_: Request, { params }: { params: Promise<{id: string}> }) {
  try {
    const { market } = await marketWithFallback((await params).id);
    if (!market) return errorResponse("Market not found", 404);
    const { points: history } = await historyWithFallback(market);
    const analysis = analyzeMarket(history.map((p) => ({ timestamp: p.timestamp, probability: p.value })));
    return Response.json({ data: analysis.components, score: analysis.anomalyScore, observedAt: market.observedAt });
  } catch { return errorResponse("Market history unavailable", 503); }
}
