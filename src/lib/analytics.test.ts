import { describe, expect, it } from "vitest";
import { analyzeMarket, type AnalyticsPoint, standardDeviation, zScore } from "./analytics";

describe("deterministic market analytics", () => {
  it("calculates absolute and relative movement", () => {
    const result = analyzeMarket(testPoints([.4,.45,.5]));
    expect(result.change).toBeCloseTo(.1);
    expect(result.relativeChange).toBeCloseTo(.25);
    expect(result.momentum).toBeCloseTo(.05);
  });
  it("leaves unavailable scores empty for short or constant series", () => {
    expect(zScore(1,[1,1,1,1,1])).toBeNull();
    expect(standardDeviation([1])).toBeNull();
    expect(analyzeMarket(testPoints([0,.2])).relativeChange).toBeNull();
    expect(analyzeMarket(testPoints([.5,.5,.5])).anomalyScore).toBeNull();
  });
  it("scores a movement against prior observations", () => {
    const result = analyzeMarket(testPoints([.3,.31,.33,.34,.37,.38,.48]));
    expect(result.components.movement).toBeGreaterThan(1);
    expect(result.components.volume).toBeNull();
    expect(result.anomalyScore).toBeGreaterThan(0);
    expect(result.anomalyScore).toBeLessThanOrEqual(100);
  });
  it("sorts observations and ignores invalid values", () => {
    const points = testPoints([.2,.4,.6]);
    const result = analyzeMarket([...points.reverse(), { timestamp: "invalid", probability: 1 }]);
    expect(result.change).toBeCloseTo(.4);
  });
});

function testPoints(history: number[]): AnalyticsPoint[] {
  const end = Date.parse("2026-12-19T12:00:00Z");
  return history.map((probability,i) => ({
    timestamp: new Date(end - (1-i/Math.max(history.length-1,1))*86_400_000).toISOString(), probability,
  }));
}
