import { afterEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, databaseConfigured, saveMarkets, saveResearchReport, storedHistory } from "./database";
import type { ProviderMarket } from "./market-provider";
import type { ResearchReport } from "./research-graph";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), connect: vi.fn(), release: vi.fn(), end: vi.fn(),
}));
vi.mock("pg", () => ({
  default: { Pool: class {
    query = mocks.query;
    connect = mocks.connect;
    end = mocks.end;
  } },
}));
const market: ProviderMarket = {
  id: "123", provider: "Polymarket", question: "Example?", description: "",
  category: "Other", probability: .6, change24h: null, volume24h: 100,
  liquidity: null, closes: null, observedAt: "2026-12-19T12:00:00Z",
  updatedAt: null, outcomeAssetId: null, url: null,
};
function setup() {
  vi.stubEnv("DATABASE_URL", "postgresql://example.invalid/test");
  mocks.connect.mockResolvedValue({ query: mocks.query, release: mocks.release });
  mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
  mocks.end.mockResolvedValue(undefined);
}
afterEach(async () => {
  await closeDatabase();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe("PostgreSQL persistence", () => {
  it("writes snapshots in a transaction", async () => {
    setup();
    expect(databaseConfigured()).toBe(true);
    await saveMarkets([market, market]);
    expect(mocks.query.mock.calls[0][0]).toBe("begin");
    const write = mocks.query.mock.calls[1];
    expect(JSON.parse(write[1][0])).toHaveLength(1);
    expect(mocks.query.mock.calls[2][0]).toBe("commit");
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it("rolls back a failed write", async () => {
    setup();
    mocks.query.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("write failed")).mockResolvedValueOnce({});
    await expect(saveMarkets([market])).rejects.toThrow("write failed");
    expect(mocks.query.mock.calls[2][0]).toBe("rollback");
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it("stores the report and forecast together", async () => {
    setup();
    mocks.query.mockResolvedValueOnce({}).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ id: "2", market_id: "1" }] }).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const report = { market, generatedAt: "2026-12-19T12:01:00Z", model: "test",
      content: { estimate: null, confidence: "insufficient" } } as ResearchReport;
    await saveResearchReport(report);
    expect(mocks.query.mock.calls[2][0]).toContain("insert into research_reports");
    expect(mocks.query.mock.calls[3][0]).toContain("insert into forecasts");
    expect(mocks.query.mock.calls[4][0]).toBe("commit");
  });
  it("returns stored observations in chronological order", async () => {
    setup();
    mocks.query.mockResolvedValueOnce({ rows: [
      { observed_at: new Date("2026-12-19T12:00:00Z"), probability: .6 },
      { observed_at: new Date("2026-12-19T11:00:00Z"), probability: .5 },
    ] });
    expect((await storedHistory("123")).map((p) => p.value)).toEqual([.5,.6]);
  });
});