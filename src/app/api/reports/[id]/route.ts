import { getReport } from "@/lib/report-store";
import { errorResponse } from "@/lib/api-response";
export async function GET(_: Request, { params }: { params: Promise<{id: string}> }) {
  try {
    const report = await getReport((await params).id);
    return report ? Response.json({ data: report }) : errorResponse("Saved report not found", 404);
  } catch {
    return errorResponse("Published reports are temporarily unavailable", 503);
  }
}
