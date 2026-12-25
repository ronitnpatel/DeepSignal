import { describe, expect, it } from "vitest";
import { evaluateForecasts, type Forecast } from "./evaluation";

const testForecasts: Forecast[] = [0, 1, 2].map(i => ({
  marketId: String(i), category: "Sports", predictedAt: "2026-10-01T12:00:00Z",
  informationCutoff: "2026-10-01T11:59:00Z", resolvedAt: "2026-11-01T12:00:00Z",
  marketProbability: .6, aiProbability: .65, outcome: 1,
}));

describe("forecast evaluation", () => {
  it("calculates paired Brier and log loss", () => {
    const row = { ...testForecasts[0], marketProbability: .6, aiProbability: .8, outcome: 1 as const };
    const result = evaluateForecasts([row]);
    expect(result.ai?.brier).toBeCloseTo(.04);
    expect(result.market?.brier).toBeCloseTo(.16);
    expect(result.ai?.logLoss).toBeCloseTo(-Math.log(.8));
  });
  it("reports settlement ranges for the forecasts in each calibration band", () => {
    const early = "2026-10-25T12:00:00Z";
    const late = "2026-11-02T12:00:00Z";
    const result = evaluateForecasts([
      { ...testForecasts[0], resolvedAt: late },
      { ...testForecasts[1], resolvedAt: early },
      { ...testForecasts[2], aiProbability: null, resolvedAt: "2026-11-20T12:00:00Z" },
    ]);
    expect(result.ai?.calibration.find(bin => bin.count)).toMatchObject({
      count: 2, firstResolvedAt: early, lastResolvedAt: late,
    });
    expect(result.marketAll?.calibration.find(bin => bin.count)).toMatchObject({
      count: 3, firstResolvedAt: early, lastResolvedAt: "2026-11-20T12:00:00Z",
    });
    expect(result.ai?.calibration.find(bin => !bin.count)).toMatchObject({
      firstResolvedAt: null, lastResolvedAt: null,
    });
  });
  it("excludes future information and unresolved outcomes from scores", () => {
    const result = evaluateForecasts([
      { ...testForecasts[0], informationCutoff: "2027-01-01T00:00:00Z" },
      { ...testForecasts[1], resolvedAt: "2026-01-01T00:00:00Z" },
      { ...testForecasts[2], aiProbability: null },
    ]);
    expect(result.excluded).toBe(1);
    expect(result.count).toBe(1);
    expect(result.pairedCount).toBe(0);
    expect(result.ai).toBeNull();
  });
});

it("scores market probabilities even if the AI abstained", () => {
  const result = evaluateForecasts([{ ...testForecasts[0], marketProbability: .475, aiProbability: null, outcome: 0 }]);
  expect(result.marketAll?.brier).toBeCloseTo(.225625);
  expect(result.marketAll?.logLoss).toBeCloseTo(-Math.log(.525));
  expect(result.market).toBeNull();
  expect(result.coverage).toBe(0);
});
