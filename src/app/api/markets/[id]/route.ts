import { marketWithFallback } from "@/lib/live-data";
import { errorResponse } from "@/lib/api-response";
export async function GET(_: Request, { params }: { params: Promise<{id: string}> }) {
  try {
    const { market, status } = await marketWithFallback((await params).id);
    return market ? Response.json({ data: market, status }) : errorResponse("Market not found", 404);
  } catch { return errorResponse("Market provider unavailable", 503); }
}
