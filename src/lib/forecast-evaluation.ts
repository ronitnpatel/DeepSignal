import { databaseConfigured } from "./database.ts";
import { evaluateForecasts } from "./evaluation.ts";
import { liveForecasts } from "./forecast-store.ts";
import { premierLeagueEstimateMethod } from "./premier-league-forecast.ts";
import { publicResearch } from "./public-research.ts";

export async function forecastEvaluation(eloOnly = false) {
  const forecasts = databaseConfigured() ? await liveForecasts() : (await publicResearch()).forecasts;
  const selected = eloOnly
    ? forecasts.filter((forecast) => forecast.model === premierLeagueEstimateMethod && forecast.aiProbability !== null)
    : forecasts;
  return { mode: "live" as const, data: evaluateForecasts(selected) };
}
