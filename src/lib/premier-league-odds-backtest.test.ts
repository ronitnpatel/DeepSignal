import { expect, it } from "vitest";
import { backtestPremierLeagueOdds, parsePremierLeagueOdds } from "./premier-league-odds-backtest";

const season = 2025;
const header = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA";
const first = "E0,16/08/2025,Home,Away,1,0,2,4,4,1,3,3";
const second = "E0,16/08/2025,Away,Home,0,2,3,,3,4,4,2";

it("normalizes the three outcomes and compares each odds set on its own paired matches", () => {
  const rows = parsePremierLeagueOdds([header, first, second].join("\n"), season);
  expect(rows[0]).toMatchObject({ preClosing: .25, closing: null });
  expect(rows[1]).toMatchObject({ preClosing: null, closing: .5 });
  const [preClosing, closing] = backtestPremierLeagueOdds([], rows, "2026-07-01");
  expect(preClosing).toMatchObject({ matches: 1, market: { brier: .0625 } });
  expect(preClosing.market?.logLoss).toBeCloseTo(-Math.log(.75));
  expect(closing).toMatchObject({ matches: 1, market: { brier: .25 } });
  expect(closing.market?.logLoss).toBeCloseTo(-Math.log(.5));
});

it("keeps same-day results out of Elo predictions and excludes matches on the cutoff", () => {
  const backtest = (firstRow: string, before: string) =>
    backtestPremierLeagueOdds([], parsePremierLeagueOdds([header, firstRow, second].join("\n"), season), before);
  const [, closing] = backtest(first, "2026-07-01");
  const [, changedFirstResult] = backtest(first.replace(",1,0,", ",0,1,"), "2026-07-01");
  expect(changedFirstResult).toEqual(closing);
  expect(backtest(first, "2025-08-16").map(({ matches }) => matches)).toEqual([0, 0]);
});

it("rejects an odds row that could shift columns", () => {
  expect(() => parsePremierLeagueOdds(header + "\n" + first + ",extra", season)).toThrow(/row width/);
});
