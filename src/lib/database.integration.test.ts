import { evaluateForecasts } from "./evaluation";
import { forecastEvaluation } from "./forecast-evaluation";
import { premierLeagueEstimateMethod } from "./premier-league-forecast";
import { liveForecasts, recordResolution } from "./forecast-store";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { closeDatabase, latestStoredMarkets, pruneMarketSnapshots, saveMarkets, saveResearchReport, storedHistory, storedMarket, storedRecentReports, storedReport } from "./database";
import type { ProviderMarket } from "./market-provider";
import type { ResearchReport } from "./research-graph";

const state = vi.hoisted(() => ({ db: null as import("@electric-sql/pglite").PGlite | null }));
vi.mock("pg", () => ({
  default: { Pool: class {
    query(sql: string, args?: unknown[]) { return state.db!.query(sql, args); }
    async connect() {
      return { query: (sql: string, args?: unknown[]) => state.db!.query(sql, args), release() {} };
    }
    async end() {}
  } },
}));

const now = new Date().toISOString();
const market: ProviderMarket = {
  id: "123", provider: "Polymarket", question: "Example?", description: "Resolution rules",
  category: "Other", probability: .6, change24h: .1, volume24h: 1200,
  liquidity: 500, closes: null, observedAt: now, updatedAt: null, outcomeAssetId: null, url: null,
};
beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test.invalid/test");
  state.db = new PGlite();
  await state.db.exec('create table schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const directory = path.join(process.cwd(), "supabase", "migrations");
  for (const file of (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort()) {
    await state.db.exec(await readFile(path.join(directory, file), "utf8"));
  }
}, 30000);
afterAll(async () => {
  await closeDatabase();
  await state.db?.close();
  state.db = null;
  vi.unstubAllEnvs();
});

describe("PostgreSQL migration integration", () => {
  it("persists and deduplicates market snapshots", async () => {
    await saveMarkets([market, market]);
    await saveMarkets([market]);
    expect((await latestStoredMarkets())[0].id).toBe("123");
    expect((await storedMarket("123"))?.probability).toBe(.6);
    expect(await storedHistory("123")).toHaveLength(1);
    const count = await state.db!.query<{ count: number }>("select count(*)::int as count from market_snapshots");
    expect(count.rows[0].count).toBe(1);
  });
  it("retains report versions and creates a forecast record", async () => {
    const report = {
      market, generatedAt: new Date().toISOString(), model: "test",
      content: { summary: "Example", yes: [], no: [], uncertainties: [], estimate: null, confidence: "insufficient" },
      evidence: [], analytics: {}, verificationNotes: [], usage: { inputTokens: 1, outputTokens: 1 },
    } as unknown as ResearchReport;
    await saveResearchReport(report);
    await saveResearchReport(report);
    expect((await storedReport("123"))?.model).toBe("test");
    expect(await storedRecentReports()).toHaveLength(1);
    const count = await state.db!.query<{ count: number }>("select count(*)::int as count from forecasts");
    expect(count.rows[0].count).toBe(2);
  });
  it("prunes old snapshots while preserving each market's newest snapshot and research", async () => {
    const cutoff = new Date("2026-12-01T00:00:00Z");
    const expired = "2026-11-30T23:59:59Z";
    const atCutoff = cutoff.toISOString();
    await saveMarkets([{ ...market, id: "456", observedAt: expired }]);
    await saveMarkets([{ ...market, id: "456", observedAt: atCutoff }]);
    await saveMarkets([{ ...market, id: "789", observedAt: expired }]);
    const oldReport = {
      market: { ...market, id: "456", observedAt: "2026-11-29T00:00:00Z" }, generatedAt: atCutoff, model: "retention-test",
      content: { estimate: null, confidence: "insufficient" },
    } as ResearchReport;
    await saveResearchReport(oldReport);

    expect(await pruneMarketSnapshots(cutoff)).toBe(2);
    expect(await pruneMarketSnapshots(cutoff)).toBe(0);
    expect((await storedMarket("456"))?.observedAt).toBe(atCutoff);
    expect((await storedMarket("789"))?.observedAt).toBe(expired);
    expect((await storedReport("456"))?.model).toBe("retention-test");
    const saved = await state.db!.query<{ count: number }>(
      "select count(*)::int as count from forecasts where model = 'retention-test'");
    expect(saved.rows[0].count).toBe(1);
  });
  it("settles only pre-close forecasts and scores a market once", async () => {
    const sample = { ...market, id: "9876", closes: "2026-06-01T12:00:00Z" };
    const create = (generatedAt: string) => ({
      market: sample, generatedAt, model: "scorecard-test", content: { estimate: null, confidence: "insufficient" },
    }) as ResearchReport;
    await saveResearchReport(create("2026-06-01T11:00:00Z"));
    await saveResearchReport(create("2026-06-01T11:30:00Z"));
    await saveResearchReport(create("2026-06-01T12:30:00Z"));
    const before = evaluateForecasts(await liveForecasts());
    expect(before.pendingForecasts.filter((forecast) => forecast.marketId === sample.id)).toEqual([
      expect.objectContaining({
        reportId: expect.any(String),
        closesAt: "2026-06-01T12:00:00.000Z",
        predictedAt: "2026-06-01T11:00:00.000Z",
      }),
    ]);
    const result = { outcome: 0 as const, resolvedAt: "2026-06-01T13:00:00Z" };
    expect(await recordResolution(sample.id, result)).toBe(2);
    expect(await recordResolution(sample.id, result)).toBe(0);
    const tracked = (await liveForecasts()).filter((forecast) => forecast.marketId === sample.id);
    expect(tracked).toHaveLength(1);
    expect(evaluateForecasts(tracked).pendingForecasts).toHaveLength(0);
    expect(tracked[0]).toMatchObject({ outcome: 0, aiProbability: null, predictedAt: "2026-06-01T11:00:00.000Z" });
    const reportId = tracked[0].reportId!;
    expect((await storedReport(sample.id, reportId))?.generatedAt).toBe("2026-06-01T11:00:00Z");
    expect((await storedReport(sample.id))?.generatedAt).toBe("2026-06-01T12:30:00Z");
    expect(await storedReport("123", reportId)).toBeNull();
    expect((await latestStoredMarkets()).some((entry) => entry.id === sample.id)).toBe(false);

  });

  it("moves the earliest Elo and Polymarket pair from pending to scored after settlement", async () => {
    const observedAt = "2026-06-01T10:59:00Z";
    const create = (id: string, estimate: number | null, elo = true, generatedAt = "2026-06-01T11:00:00Z", probability = .6) => ({
      market: { ...market, id, observedAt, probability, closes: "2026-06-01T12:00:00Z" },
      generatedAt, model: "report-writer", estimateMethod: elo ? premierLeagueEstimateMethod : undefined,
      content: { estimate, confidence: estimate === null ? "insufficient" : "low" },
    }) as ResearchReport;

    await saveResearchReport(create("20001", .8));
    await saveResearchReport(create("20001", .3, true, "2026-06-01T11:30:00Z", .4));
    await saveResearchReport(create("20002", .7));
    await saveResearchReport(create("20003", null, false));
    await saveResearchReport(create("20003", .9, true, "2026-06-01T11:30:00Z"));

    const { mode, data: before } = await forecastEvaluation(true);
    expect(mode).toBe("live");
    expect(before.forecastCount).toBe(2);
    expect(before.pendingForecasts.map((forecast) => forecast.marketId)).toEqual(["20001", "20002"]);
    expect(before.pairedCount).toBe(0);
    expect(before.ai).toBeNull();
    expect(before.market).toBeNull();
    const pair = before.pendingForecasts[0];
    expect(pair).toMatchObject({ reportId: expect.any(String), aiProbability: .8, marketProbability: .6, marketObservedAt: observedAt });
    const all = (await forecastEvaluation()).data;
    expect(all.pendingForecasts.find((forecast) => forecast.marketId === "20003")?.aiProbability).toBeNull();

    const settlement = { outcome: 1 as const, resolvedAt: "2026-06-01T13:00:00Z" };
    expect(await recordResolution("20001", settlement)).toBe(2);
    expect(await recordResolution("20003", settlement)).toBe(2);

    const { data: after } = await forecastEvaluation(true);
    expect(after.pendingForecasts.map((forecast) => forecast.marketId)).toEqual(["20002"]);
    expect(after.resolvedMarkets).toEqual([expect.objectContaining({
      marketId: "20001", outcome: 1, reportId: pair.reportId, marketObservedAt: observedAt,
      aiProbability: .8, marketProbability: .6,
    })]);
    expect(after.pairedCount).toBe(1);
    expect(after.ai?.brier).toBeCloseTo(.04);
    expect(after.market?.brier).toBeCloseTo(.16);
    expect(after.ai?.logLoss).toBeCloseTo(-Math.log(.8));
    expect(after.market?.logLoss).toBeCloseTo(-Math.log(.6));
  });
});
