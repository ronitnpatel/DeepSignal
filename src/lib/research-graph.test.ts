import { afterEach, describe, expect, it, vi } from "vitest";
import { evidenceQueries, retrieveEvidence } from "./evidence";
import { createResearchGraph } from "./research-graph";
import { normalizePolymarket } from "./market-provider";

afterEach(() => vi.unstubAllGlobals());
describe("research workflow", () => {
  it("removes unknown citations and withholds unsupported estimates", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const market = normalizePolymarket({ id: "123", question: "Will rates fall?",
      outcomes: '["Yes","No"]', outcomePrices: '["0.6","0.4"]' }, "2026-12-19T12:00:00Z")!;
    const llm = { generate: vi.fn(async () => ({
      text: JSON.stringify({ summary: "Insufficient evidence", yes: [{ text: "Claim", sourceIds: ["S999"] }],
        no: [], uncertainties: ["No sources"], estimate: .7, confidence: "high" }),
      model: "test", usage: { inputTokens: 1, outputTokens: 1 },
    })) };
    const result = await createResearchGraph(llm).invoke({ market, history: [] });
    expect(llm.generate).toHaveBeenCalledTimes(1);
    expect(result.report.content.yes).toEqual([]);
    expect(result.report.content.estimate).toBeNull();
    expect(result.report.content.confidence).toBe("insufficient");
  });
});

describe("research search terms", () => {
  it("uses both fixture participants from the resolution rules", () => {
    expect(evidenceQueries("Will Chelsea FC win on 2026-12-21?",
      "In the upcoming Premier League game between Chelsea FC and Aston Villa FC, originally scheduled for Monday:").news)
      .toBe('"Chelsea" "Aston Villa"');
  });
  it("excludes date fragments from general news queries", () => {
    expect(evidenceQueries("Will Bitcoin finish above 100000 on 2026-12-21?", "").news)
      .toBe("Bitcoin");
  });
});

it("rejects the Coventry home claim when the cited Sky Sports result was away", async () => {
  const skyUrl = "https://www.skysports.com/football/coventry-city-vs-chelsea/559605";
  const html = `<main>
    <h1>Coventry City vs Chelsea</h1><p>Sunday 27th December 2026</p>
    <div class="sdc-site-last-games__teams">
      <h3 class="sdc-site-last-games__team-name">Coventry</h3>
      <a class="sdc-site-last-games__result">1 - 1 vs B'mouth (a) <span class="sdc-site-last-games__date">19 Dec 2026</span></a>
      <a class="sdc-site-last-games__result">0 - 6 vs Aston Villa (h) <span class="sdc-site-last-games__date">13 Dec 2026</span></a>
      <h3 class="sdc-site-last-games__team-name">Chelsea</h3>
      <a class="sdc-site-last-games__result">3 - 0 vs Liverpool (h) <span class="sdc-site-last-games__date">5 Dec 2026</span></a>
    </div>
  </main>`;
  vi.stubGlobal("fetch", vi.fn(async (url) => String(url) === skyUrl
    ? new Response(html, { headers: { "Content-Type": "text/html" } })
    : new Response(null, { status: 503 })));
  const market = normalizePolymarket({
    id: "7923692", question: "Will Chelsea FC win on 2026-12-27?",
    description: "In the Premier League match between Coventry City FC and Chelsea FC, originally scheduled for Sunday.",
    outcomes: '["Yes","No"]', outcomePrices: '["0.595","0.405"]',
  }, "2026-12-22T14:00:00Z")!;
  const badClaim = "Coventry managed a 1-1 draw against Bournemouth, indicating they can secure points at home.";
  const correctClaim = "Coventry earned a 1–1 away draw at Bournemouth. Home performance against Chelsea is still uncertain.";
  const trueHomeClaim = "Coventry lost 0–6 against Aston Villa at home.";
  const otherPerspective = "Bournemouth drew 1–1 against Coventry at home.";
  const llm = { generate: vi.fn(async () => ({
    text: JSON.stringify({ summary: "Form evidence", yes: [],
      no: [badClaim, correctClaim, trueHomeClaim, otherPerspective].map((text) => ({ text, sourceIds: ["S1"] })),
      uncertainties: [], estimate: null, confidence: "insufficient" }),
    model: "test", usage: { inputTokens: 1, outputTokens: 1 },
  })) };
  const { report } = await createResearchGraph(llm, [skyUrl]).invoke({ market, history: [] });
  expect(report.evidence[0].excerpt).toContain("1 - 1 vs B'mouth (a)");
  expect(report.content.no.map(({ text }) => text)).toEqual([correctClaim, trueHomeClaim, otherPerspective]);
  expect(report.verificationNotes).toContain("A claim was removed because its home or away wording conflicted with the cited match result.");
});
it("omits unrelated search results for a dated Bitcoin price market", async () => {
  const entries = [
    { title: "Economy of Italy", fullurl: "https://en.wikipedia.org/wiki/Economy_of_Italy", extract: "An unrelated extract." },
    { title: "Bitcoin", fullurl: "https://en.wikipedia.org/wiki/Bitcoin", extract: "A relevant background extract." },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: URL) => url.hostname === "en.wikipedia.org"
    ? Response.json({ query: { pages: entries } })
    : Response.json({ articles: [
      { title: "Italian economy news", url: "https://example.org/italy" },
      { title: "Bitcoin prices swing", url: "https://example.org/bitcoin" },
    ] })));
  const question = "Will Bitcoin dip to $25,000 by December 31, 2026?";
  expect(evidenceQueries(question, "")).toEqual({ reference: "Bitcoin", news: "Bitcoin" });
  const { sources } = await retrieveEvidence(question, "", "Cryptocurrency");
  expect(sources.map(({ title }) => title)).toEqual(["Bitcoin", "Bitcoin prices swing"]);
});
