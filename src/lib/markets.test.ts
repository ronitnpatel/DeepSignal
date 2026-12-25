import { expect, it } from "vitest";
import { dashboardMovers, signalThreshold, type DashboardMarket } from "./market-dashboard";
import { formatChange, formatProbability, formatVolume, liveMarketHref } from "./markets";

it("formats the provider price, movement and volume", () => {
  expect(formatProbability(.68)).toBe("68%");
  expect(formatChange(-.061)).toBe("−6.1 pp");
  expect(formatVolume(8_420_000)).toBe("$8.42M");
});

it("links market rows to the live provider detail", () => {
  expect(liveMarketHref("123", "test-market")).toBe("/live/123?slug=test-market");
  expect(liveMarketHref("123")).toBe("/live/123");
});

it("ranks stored price moves by magnitude and excludes markets lacking a comparison", () => {
  const market: DashboardMarket = {
    id: "1", slug: null, question: "Test market?", category: "Other", closes: null,
    probability: .5, volume24h: null, change: .04, comparisonAt: "2026-12-23T14:45:00Z",
  };
  const inputs = [market, { ...market, id: "2", change: -.06 }, { ...market, id: "3", change: null }];
  const ranked = dashboardMovers(inputs);
  expect(ranked.map(row => row.id)).toEqual(["2", "1"]);
  expect(ranked.filter(row => Math.abs(row.change) >= signalThreshold).map(row => row.id)).toEqual(["2"]);
  expect(inputs.map(row => row.id)).toEqual(["1", "2", "3"]);
});
