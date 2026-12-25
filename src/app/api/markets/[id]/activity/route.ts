import { errorResponse } from "@/lib/api-response";
export async function GET(_: Request, { params }: { params: Promise<{id: string}> }) {
  if (!/^\d+$/.test((await params).id)) return errorResponse("Market not found", 404);
  return Response.json({ data: [], status: "unavailable", detail: "Activity ingestion is not connected." });
}
