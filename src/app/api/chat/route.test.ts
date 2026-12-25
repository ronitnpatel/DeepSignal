import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createReportChatToken } from "../../../lib/report-chat";
import { normalizePolymarket } from "../../../lib/market-provider";
import { analyzeMarket } from "../../../lib/analytics";
import type { ResearchReport } from "../../../lib/research-graph";
import { POST } from "./route";

const store = vi.hoisted(() => ({ getReport: vi.fn() }));
vi.mock("../../../lib/report-store", () => store);

const origin = "https://deepsignal.example";
const generatedAt = "2026-12-23T18:00:00.000Z";
const report: ResearchReport = {
  generatedAt, model: "test", usage: { inputTokens: 0, outputTokens: 0 }, analytics: analyzeMarket([]),
  market: normalizePolymarket({
    id: "123", question: "Will the reference rate fall?", description: "Settlement uses the published rate.",
    outcomes: ["Yes","No"], outcomePrices: [.47,.53],
  }, generatedAt)!,
  content: { summary: "A later release could change the assessment.", yes: [], no: [], uncertainties: [], estimate: null, confidence: "insufficient" },
  evidence: [{ id: "S1", title: "Previous release", publisher: "Agency", kind: "official economic release",
    url: "https://agency.example/release", publishedAt: null, retrievedAt: generatedAt, excerpt: "The previous rate was 4%." }],
  verificationNotes: [],
};
const provider = vi.fn();
const quota = vi.fn();

function request(body: unknown, from = origin) {
  return new Request(origin + "/api/chat", {
    method: "POST", headers: { host: new URL(origin).host, origin: from, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("PUBLIC_RESEARCH_ORIGIN", origin);
  vi.stubEnv("RESEARCH_QUOTA_SECRET", "a".repeat(64));
  vi.stubEnv("GROQ_API_KEY", "test");
  vi.stubEnv("MARKET_DASHBOARD_URL", "https://quota.example");
  vi.stubEnv("MARKET_DASHBOARD_PUBLISHABLE_KEY", "test");
  quota.mockImplementation(() => Response.json(true));
  provider.mockImplementation(() => Response.json({ choices: [{ message: { content: JSON.stringify({
    status: "answered", answer: "The previous rate was 4%.", sourceIds: ["S1"],
  }) } }] }));
  vi.stubGlobal("fetch",(url: string|URL, options: RequestInit) =>
    new URL(url).hostname === "quota.example" ? quota() : provider(options));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("answers from the exact signed live report without retrieving or changing a saved report", async () => {
  const response = await POST(request({ chatToken: createReportChatToken(report), question: "What was the previous rate?",
    previousQuestions: ["Which release matters?"] }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ answer: "The previous rate was 4%.", sourceIds: ["S1"] });
  const submitted = JSON.parse(provider.mock.calls[0][0].body as string);
  expect(JSON.parse(submitted.messages[1].content)).toMatchObject({
    context: { sources: [{ id: "S1", excerpt: "The previous rate was 4%." }] },
    previousQuestions: ["Which release matters?"],
  });
  expect(submitted.max_completion_tokens).toBe(1500);
  expect(quota).toHaveBeenCalledOnce();
  expect(store.getReport).not.toHaveBeenCalled();
});

it("rejects tampered, expired, or cross-origin requests before using the public quota", async () => {
  const token = createReportChatToken(report)!;
  const tampered = (token.startsWith("A") ? "B" : "A") + token.slice(1);
  expect((await POST(request({ chatToken: tampered, question: "Explain." }))).status).toBe(409);
  expect((await POST(request({ chatToken: createReportChatToken(report, Date.now() - 7_300_000), question: "Explain." }))).status).toBe(409);
  expect((await POST(request({ chatToken: token, question: "Explain." }, "https://elsewhere.example"))).status).toBe(403);
  expect(quota).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it("uses the requested saved version and rejects an outdated view or a fabricated citation", async () => {
  store.getReport.mockResolvedValue(report);
  const params = { marketId: "123", reportId: "5", question: "Explain.", generatedAt };
  expect((await POST(request({ ...params, generatedAt: "old" }))).status).toBe(409);
  expect(quota).not.toHaveBeenCalled();
  provider.mockImplementationOnce(() => Response.json({ choices: [{ message: { content: JSON.stringify({
    status: "answered", answer: "An unsupported statement.", sourceIds: ["S99"],
  }) } }] }));
  const result = await POST(request(params));
  expect(store.getReport).toHaveBeenLastCalledWith("123", "5");
  expect(await result.json()).toMatchObject({ status: "insufficient_evidence", sourceIds: [] });
});

it("stops a public follow-up before model generation when the shared quota is exhausted", async () => {
  quota.mockImplementationOnce(() => Response.json(false));
  const response = await POST(request({ chatToken: createReportChatToken(report), question: "Explain." }));
  expect(response.status).toBe(429);
  expect(provider).not.toHaveBeenCalled();
});
