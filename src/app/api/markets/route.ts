import { liveMarkets } from "@/lib/live-data";
import { errorResponse, pageSize } from "@/lib/api-response";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const size = pageSize(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset") ?? 0);
  if (size === null || !Number.isInteger(offset) || offset < 0) return errorResponse("Invalid pagination", 400);
  const { markets, status } = await liveMarkets();
  if (status === "unavailable") return errorResponse("Market provider unavailable", 503);
  return Response.json({ data: markets.slice(offset,offset+size), status, selection: "focused", total: markets.length, limit: size, offset });
}
