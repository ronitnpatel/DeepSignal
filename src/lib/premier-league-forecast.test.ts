import { describe, expect, it } from "vitest";
import type { Evidence } from "./evidence.ts";
import { normalizePolymarket } from "./market-provider.ts";
import { verifyPremierLeagueForecast } from "./premier-league-forecast.ts";
import { premierLeagueModel, type PremierLeagueMatch } from "./premier-league-model.ts";
import { parsePremierLeagueResults } from "./premier-league-results.ts";

function day(season: number, index: number) {
  return new Date(Date.UTC(season, 7, 1 + index)).toISOString().slice(0, 10);
}

function result(season: number, date: string, home: string, away: string, outcome: "home" | "away"): PremierLeagueMatch {
  return { season, date, home, away, outcome, goals: outcome === "home" ? [2, 0] : [0, 2] };
}

const prior = [2021, 2022, 2023, 2024, 2025].flatMap((season) =>
  Array.from({ length: 190 }, (_, i) => [
    result(season, day(season, i), "coventry", "brighton", "home"),
    result(season, day(season, i), "aston villa", "chelsea", "away"),
  ]).flat());
const matches = [...prior, ...Array.from({ length: 5 }, (_, i) => [
  result(2026, "2026-12-" + (15 + i), "coventry", "brighton", "home"),
  result(2026, "2026-12-" + (16 + i), "aston villa", "chelsea", "away"),
]).flat()];
const observed = "2026-12-22T12:00:00Z";
const market = normalizePolymarket({
  id: "1", question: "Will Chelsea FC win on 2026-12-27?", endDate: "2026-12-27T14:00:00Z",
  description: 'In the upcoming Premier League match between Coventry City FC and Chelsea FC, originally scheduled for Sunday.\nIf Chelsea FC wins, this market will resolve to "Yes"; otherwise it resolves to "No". This market refers only to the outcome within 90 minutes plus stoppage time.',
  outcomes: '["Yes","No"]', outcomePrices: '["0.595","0.405"]',
}, observed)!;
const official: Evidence = {
  id: "S1", kind: "official fixture", title: "Coventry City v Chelsea | Match",
  publisher: "Chelsea FC", url: "https://www.chelseafc.com/", retrievedAt: observed, publishedAt: null,
  excerpt: "The official fixture page identifies Coventry City versus Chelsea on 2026-12-27.",
};
const form: Evidence = {
  id: "S2", kind: "recent form", title: "Coventry City vs Chelsea",
  publisher: "Sky Sports", url: "https://www.skysports.com/football/", retrievedAt: observed, publishedAt: null,
  excerpt: "Coventry City results (listed from that team's perspective): 2 - 0 vs Brighton (h) 19 Dec 2026 Premier League\n" +
    "Chelsea results (listed from that team's perspective): 2 - 0 vs Aston Villa (a) 20 Dec 2026 Premier League",
};

describe("Premier League baseline", () => {
  it("drops same-day and future results from the forecast and learns historical games", () => {
    const clean = premierLeagueModel(matches, "2026-12-22");
    const withFuture = premierLeagueModel([...matches,
      result(2026, "2026-12-22", "coventry", "chelsea", "home"),
      result(2026, "2026-12-27", "coventry", "chelsea", "away"),
    ], "2026-12-22");
    const forecast = clean.forecast("coventry", "chelsea", 2026)!;
    expect(withFuture.forecast("coventry", "chelsea", 2026)).toEqual(forecast);
    expect(forecast.home + forecast.draw + forecast.away).toBeCloseTo(1);
    expect(clean.backtest.matches).toBe(760);
    expect(clean.backtest.model.logLoss).toBeLessThan(clean.backtest.league.logLoss);
  });

  it("uses the named away team's probability and withholds on uncorroborated venue or rules", () => {
    const verify = (sources: Evidence[], input = market) =>
      verifyPremierLeagueForecast(input, sources, matches, "2026-12-22T12:00:01Z");
    expect(verify([official, form]).estimate).toEqual(
      premierLeagueModel(matches, "2026-12-22").forecast("coventry", "chelsea", 2026)?.away,
    );
    expect(verify([{ ...official, title: "Chelsea v Coventry City | Match" }, form]).reason).toMatch(/home\/away/);
    expect(verify([official, { ...form, excerpt: form.excerpt.replace("Villa (a)", "Villa (h)") }]).reason).toMatch(/Sky Sports/);
    expect(verify([official, form], { ...market, question: "Will Coventry City win on 2026-12-27?" }).reason).toMatch(/YES rule/);
  });

  it("reads actual scores and rejects missing or duplicate results", () => {
    const header = "Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG";
    const csv = header + "\nE0,27/12/2026,14:00,Coventry City FC,Chelsea,1,2";
    expect(parsePremierLeagueResults(csv, 2026)[0]).toMatchObject({
      home: "coventry", away: "chelsea", date: "2026-12-27", outcome: "away", goals: [1, 2],
    });
    expect(() => parsePremierLeagueResults(csv.slice(0, -1), 2026)).toThrow(/row/);
    expect(() => parsePremierLeagueResults(csv + "\n" + csv.split("\n")[1], 2026)).toThrow(/fixture/);
  });
});
