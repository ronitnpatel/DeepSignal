import { formatEasternTime } from "../../../lib/display-time";
import { errorResponse } from "../../../lib/api-response";
import { GroqProvider } from "../../../lib/llm-provider";
import { liveMarkets, marketProvider, marketWithFallback } from "../../../lib/live-data";
import { generateMarketResearch, openForResearch, researchMode } from "../../../lib/market-research";
import { getReport, persistResearchReport } from "../../../lib/report-store";
import { takePublicResearchSlot } from "../../../lib/public-research-quota";
import { createReportChatToken } from "../../../lib/report-chat";
import type { ResearchReport } from "../../../lib/research-graph";

export const runtime = "nodejs";
export const maxDuration = 180;

type ResearchResult = { report: ResearchReport } | { error: string; status: number };
let active: { marketId: string; result: Promise<ResearchResult> } | undefined;

async function research(marketId: string, slug: string | undefined, key: string, mode: "local" | "public"): Promise<ResearchResult> {
  let snapshot;
  try { snapshot = await marketWithFallback(marketId, slug); }
  catch { return { error: "Polymarket could not be reached. Try again shortly.", status: 502 }; }
  let { market } = snapshot;
  const { status } = snapshot;
  if (!market || market.id !== marketId) return { error: "Binary market not found.", status: 404 };
  if (status !== "live") return { error: "A fresh market snapshot is unavailable. Try again shortly.", status: 503 };
  if (!openForResearch(market)) return { error: "This market needs a future scheduled close to start new research.", status: 409 };

  if (mode === "public") {
    const track = (await liveMarkets()).markets.find(item => item.id === marketId);
    if (!track) return { error: "Choose a market from the current DeepSignal feed.", status: 409 };
    market = { ...market, category: track.category };
    try {
      if (!await takePublicResearchSlot()) {
        const reset = new Date();
        reset.setUTCHours(24, 0, 0, 0);
        return { error: `Public research has reached its daily limit. Try again after ${formatEasternTime(reset.toISOString())}.`, status: 429 };
      }
    } catch {
      return { error: "Public research is temporarily unavailable. Try again shortly.", status: 503 };
    }
  }

  let report: ResearchReport;
  try { report = await generateMarketResearch(market, marketProvider, new GroqProvider(key)); }
  catch (error) {
    if (error instanceof Error && error.message === "Groq quota or rate limit reached") {
      return { error: "The AI provider reached its rate limit. Try again shortly.", status: 429 };
    }
    return { error: "Research could not be completed. Try again shortly.", status: 502 };
  }
  if (!openForResearch(market)) return { error: "The market closed while research was running.", status: 409 };
  if (mode === "public") return { report: { ...report, market: { ...report.market, outcomeAssetId: null } } };
  try { await persistResearchReport(report); }
  catch { return { error: "Research completed, but the report could not be saved.", status: 503 }; }
  return { report };
}

export async function POST(request: Request) {
  let body;
  try { body = await request.json(); } catch { return errorResponse("Invalid JSON", 400); }
  const { marketId, generate, slug } = body ?? {};
  if (typeof marketId !== "string" || !/^\d{1,30}$/.test(marketId)) return errorResponse("A numeric marketId is required.", 400);
  if (generate !== true) {
    try {
      const report = await getReport(marketId);
      return report ? Response.json({ data: report, status: "saved" }) : errorResponse("No saved report for this market.", 409);
    } catch { return errorResponse("Saved reports are temporarily unavailable.", 503); }
  }
  if (slug !== undefined && (typeof slug !== "string" || !/^[a-z0-9-]{1,200}$/.test(slug))) {
    return errorResponse("Invalid market slug.", 400);
  }

  const originHeader = request.headers.get("origin");
  const origin = originHeader && URL.parse(originHeader);
  const host = request.headers.get("host");
  const mode = researchMode(host);
  if (!origin || origin.origin !== originHeader || origin.host !== host ||
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (mode === "public" && origin.origin !== process.env.PUBLIC_RESEARCH_ORIGIN)) {
    return errorResponse("Open DeepSignal directly to generate research.", 403);
  }
  const key = process.env.GROQ_API_KEY;
  if (!mode || !key) return errorResponse("Live generation is unavailable here.", 503);

  let result: ResearchResult;
  if (mode === "public") {
    result = await research(marketId, slug, key, mode);
  } else {
    if (active && active.marketId !== marketId) return errorResponse("Another report is running. Try again when it finishes.", 429);
    active ??= { marketId, result: research(marketId, slug, key, mode).finally(() => { active = undefined; }) };
    result = await active.result;
  }
  return "report" in result
    ? Response.json({ data: result.report, status: "generated", saved: mode === "local",
      ...(mode === "public" ? { chatToken: createReportChatToken(result.report) } : {}) }, {
      status: 201, headers: { "Cache-Control": "no-store" },
    })
    : errorResponse(result.error, result.status);
}
