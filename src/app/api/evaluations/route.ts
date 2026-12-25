import { errorResponse } from "@/lib/api-response";
import { forecastEvaluation } from "@/lib/forecast-evaluation";
import { premierLeagueEstimateMethod } from "@/lib/premier-league-forecast";

export async function GET(request: Request) {
  const models = new URL(request.url).searchParams.getAll("model");
  const eloOnly = models.length === 1 && models[0] === premierLeagueEstimateMethod;
  try { return Response.json(await forecastEvaluation(eloOnly)); }
  catch { return errorResponse("Forecast evaluation is temporarily unavailable", 503); }
}
