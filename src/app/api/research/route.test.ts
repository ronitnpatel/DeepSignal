import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ResearchReport } from "../../../lib/research-graph";
import { normalizePolymarket } from "../../../lib/market-provider";
import { POST } from "./route";

const fixtures = vi.hoisted(() => ({
  liveMarkets: vi.fn(),
  marketWithFallback: vi.fn(),
  getHistory: vi.fn(),
  getReport: vi.fn(),
  persistResearchReport: vi.fn(),
}));
vi.mock("../../../lib/live-data", () => ({
  liveMarkets: fixtures.liveMarkets, marketWithFallback: fixtures.marketWithFallback, marketProvider: { getHistory: fixtures.getHistory },
}));
vi.mock("../../../lib/report-store", () => ({
  persistResearchReport: fixtures.persistResearchReport, getReport: fixtures.getReport,
}));

const market = normalizePolymarket({
  id: "123", question: "Will the example rate fall?", category: "Economics", description: "Example settlement rule",
  endDate: new Date(Date.now() + 3_600_000).toISOString(), outcomes: ["Yes", "No"], outcomePrices: [0.6, 0.4],
}, new Date().toISOString())!;
const providerRequest = vi.fn(async (url: string | URL | Request) => {
  const host = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url).hostname;
  if (host === "en.wikipedia.org") return Response.json({ query: { pages: {
    1: { title: "Example", fullurl: "https://en.wikipedia.org/wiki/Example", extract: "The example rule has a threshold." },
  } } });
  if (host === "api.groq.com") return Response.json({ model: "test-model", choices: [{ message: { content: JSON.stringify({
    summary: "The sample rate must fall to settle YES.", estimate: .7, confidence: "medium",
    yes: [{ text: "The source defines a threshold.", sourceIds: ["S1"] }, { text: "Missing source", sourceIds: ["S99"] }],
    no: [], uncertainties: ["The next release is pending."],
  }) } }] });
  return new Response(null, { status: 503 });
});
const origin = "http://localhost:3000";
function request(body: { marketId: string; generate?: boolean } = { marketId: "123", generate: true }, source = origin) {
  return new Request("http://127.0.0.1:3000/api/research", {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: source, Host: "localhost:3000" },
  });
}

beforeEach(() => {
  vi.stubEnv("ENABLE_LIVE_RESEARCH", "true");
  vi.stubEnv("GROQ_API_KEY", "test-key");
  fixtures.marketWithFallback.mockResolvedValue({ market, status: "live" });
  fixtures.liveMarkets.mockResolvedValue({ markets: [market], status: "live" });
  fixtures.getHistory.mockResolvedValue([]);
  fixtures.persistResearchReport.mockImplementation(async () => {});
  vi.stubGlobal("fetch", providerRequest);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("generates, verifies and persists one report for overlapping requests on the same market", async () => {
  const [first, second] = await Promise.all([POST(request()), POST(request())]);
  expect(first.status).toBe(201);
  expect(second.status).toBe(201);
  expect(fixtures.persistResearchReport).toHaveBeenCalledTimes(1);
  const { data, status } = await first.json();
  expect(await second.json()).toEqual({ data, status, saved: true });
  expect(data.content).toMatchObject({ estimate: null, yes: [{ sourceIds: ["S1"] }] });
  expect(data.evidence).toHaveLength(1);
  const saved = fixtures.persistResearchReport.mock.calls[0][0] as ResearchReport;
  fixtures.getReport.mockResolvedValue(saved);
  const read = await POST(request({ marketId: "123" }));
  expect(await read.json()).toEqual({ data, status: "saved" });
});

it("keeps disabled, cross-origin and cached requests from calling the AI provider", async () => {
  expect((await POST(request(undefined, "https://example.com"))).status).toBe(403);
  vi.stubEnv("ENABLE_LIVE_RESEARCH", "false");
  expect((await POST(request())).status).toBe(503);
  vi.stubEnv("ENABLE_LIVE_RESEARCH", "true");
  fixtures.marketWithFallback.mockResolvedValue({ market, status: "cached" });
  expect((await POST(request())).status).toBe(503);
  expect(providerRequest).not.toHaveBeenCalled();
  expect(fixtures.persistResearchReport).not.toHaveBeenCalled();
});

it("rejects a provider-closed market before generating research", async () => {
  fixtures.marketWithFallback.mockResolvedValue({ market: { ...market, closed: true }, status: "live" });
  expect((await POST(request())).status).toBe(409);
  expect(providerRequest).not.toHaveBeenCalled();
});

const publicOrigin = "https://deepsignal-portfolio.vercel.app";
function publicRequest() {
  return new Request(publicOrigin + "/api/research", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: publicOrigin, Host: new URL(publicOrigin).host },
    body: JSON.stringify({ marketId: "123", generate: true }),
  });
}

it("returns a fresh public report without touching the stored reports or forecasts", async () => {
  vi.stubEnv("PUBLIC_RESEARCH_ORIGIN", publicOrigin);
  vi.stubEnv("RESEARCH_QUOTA_SECRET", "a".repeat(64));
  vi.stubEnv("MARKET_DASHBOARD_URL", "https://quota.example.com");
  vi.stubEnv("MARKET_DASHBOARD_PUBLISHABLE_KEY", "publishable-test-key");
  const quota = vi.fn(() => Response.json(true));
  vi.stubGlobal("fetch", (url: URL | string) =>
    String(url).startsWith("https://quota.example.com/") ? quota() : providerRequest(url));
  const result = await POST(publicRequest());
  expect(result.status).toBe(201);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toMatchObject({
    status: "generated", saved: false, data: { market: { id: "123", outcomeAssetId: null }, model: "test-model" },
  });
  expect(quota).toHaveBeenCalledOnce();
  expect(fixtures.getReport).not.toHaveBeenCalled();
  expect(fixtures.persistResearchReport).not.toHaveBeenCalled();
});

it("rejects public research when the shared allowance is exhausted or unavailable", async () => {
  vi.stubEnv("PUBLIC_RESEARCH_ORIGIN", publicOrigin);
  vi.stubEnv("RESEARCH_QUOTA_SECRET", "a".repeat(64));
  vi.stubEnv("MARKET_DASHBOARD_URL", "https://quota.example.com");
  vi.stubEnv("MARKET_DASHBOARD_PUBLISHABLE_KEY", "publishable-test-key");
  const quota = vi.fn()
    .mockResolvedValueOnce(Response.json(false))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", (url: URL | string) =>
    String(url).startsWith("https://quota.example.com/") ? quota() : providerRequest(url));
  expect((await POST(publicRequest())).status).toBe(429);
  expect((await POST(publicRequest())).status).toBe(503);
  expect(providerRequest).not.toHaveBeenCalled();
  expect(fixtures.persistResearchReport).not.toHaveBeenCalled();
});
