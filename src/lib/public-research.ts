import type { Forecast } from "./evaluation.ts";
import { readPublicMarketData } from "./public-market-data.ts";
import type { ResearchReport } from "./research-graph.ts";

type PublishedResearch = {
  reports: { reportId: string; listed: boolean; report: ResearchReport }[];
  forecasts: Forecast[];
};

export async function publicResearch() {
  return readPublicMarketData<PublishedResearch>("market_research_board", "board");
}
