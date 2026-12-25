import { eligibleForFocus } from "./market-focus";
import { describe, expect, it, vi, afterEach } from "vitest";
import { normalizePolymarket, observations, parseBinaryResolution, PolymarketProvider } from "./market-provider";

const raw = {
  id: "123", question: "Example question?", outcomes: '["Yes","No"]',
  outcomePrices: '["0.62","0.38"]', clobTokenIds: '["yes-id","no-id"]',
  volume24hr: "1200", liquidityNum: 850, oneDayPriceChange: .04,
};
afterEach(() => vi.unstubAllGlobals());
describe("Polymarket normalization", () => {
  it("maps binary outcomes and timestamped observations", () => {
    const market = normalizePolymarket(raw, "2026-12-19T12:00:00Z")!;
    expect(market.probability).toBe(.62);
    expect(market.outcomeAssetId).toBe("yes-id");
    expect(observations(market)).toHaveLength(3);
    expect(observations(market)[0]).toMatchObject({ marketId: "123", type: "probability", value: .62, status: "available" });
  });
  it("preserves missing values and skips unsupported outcomes", () => {
    expect(normalizePolymarket({ ...raw, outcomes: '["A","B"]' }, "now")).toBeNull();
    expect(normalizePolymarket({ ...raw, outcomePrices: '["bad","0.4"]' }, "now")).toBeNull();
    const market = normalizePolymarket({ ...raw, volume24hr: null }, "now")!;
    expect(observations(market).find((o) => o.type === "volume24h")?.status).toBe("unavailable");
  });
  it("uses the YES index and version-specific asset identifier", () => {
    const market = normalizePolymarket({ ...raw, version: "v2", outcomes: '["No","Yes"]',
      outcomePrices: '["0.3","0.7"]', positionIds: ["no-position","yes-position"] }, "now")!;
    expect(market.probability).toBe(.7);
    expect(market.outcomeAssetId).toBe("yes-position");
  });
  it("reads and orders timestamped history", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: [{ timestamp: 20, price: .6 }, { timestamp: 10, price: .5 }, { timestamp: 30, price: 4 }],
    }))));
    const market = normalizePolymarket(raw, "now")!;
    const history = await new PolymarketProvider().getHistory(market);
    expect(history.map((p) => p.value)).toEqual([.5, .6]);
    expect(history[0].timestamp).toBe("1970-01-01T00:00:10.000Z");
  });
});

describe("Polymarket discovery retries", () => {
  it("recovers from a connection reset before returning one batch", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed", {
      cause: { code: "ECONNRESET" },
    })).mockResolvedValueOnce(Response.json({ markets: [raw] }));
    vi.stubGlobal("fetch", fetch);
    expect(await new PolymarketProvider().discover(100, 3)).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("stops if the provider asks for a longer backoff", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, {
      status: 429, headers: { "Retry-After": "60" },
    }));
    vi.stubGlobal("fetch", fetch);
    await expect(new PolymarketProvider().discover(100, 3)).rejects.toThrow("HTTP 429");
    expect(fetch).toHaveBeenCalledOnce();
  });
});

it("requires matching settled tokens and a final resolution timestamp", () => {
  const yes = { token_id: "10", condition_id: "test", outcome: "Yes", opposite_token_id: "11", resolved: true, final_price: 0 };
  const no = { token_id: "11", condition_id: "test", outcome: "No", resolved: true, final_price: 1 };
  const row = { condition_id: "test", status: "resolved", resolved_at: "2026-06-01T00:00:00Z" };
  const tokens = { data: [yes,no] };
  expect(parseBinaryResolution("10", tokens, { data: [row] })).toEqual({ outcome: 0, resolvedAt: "2026-06-01T00:00:00.000Z" });
  expect(parseBinaryResolution("10", tokens, { data: [{ ...row, status: "disputed" }] })).toBeNull();
  expect(parseBinaryResolution("10", { data: [{ ...yes, final_price: 0.5 }, { ...no, final_price: 0.5 }] }, { data: [row] })).toBeNull();
  expect(parseBinaryResolution("10", { data: [yes,{ ...no, condition_id: "another-market" }] }, { data: [row] })).toBeNull();
});

describe("markets from the same event", () => {
  it("keeps the three binary outcomes of the parent event with exact prices and market slugs", async () => {
    const market = normalizePolymarket({ ...raw, events: [{ id: "77" }] }, "2026-12-22T00:00:00Z")!;
    const marketRow = (id: string, label: string, price: string) => ({
      ...raw, id, question: label + "?", slug: "fixture-" + id, groupItemTitle: label,
      outcomePrices: JSON.stringify([price, String(1-Number(price))]),
    });
    const fetch = vi.fn().mockResolvedValue(Response.json([
      { id: "12", title: "Unrelated event", markets: [marketRow("123", "Other", "0.9")] },
      { id: "77", title: "Coventry City FC vs. Chelsea FC", markets: [
        marketRow("124", "Coventry City FC", "0.195"),
        marketRow("125", "Draw (Coventry City FC vs. Chelsea FC)", "0.215"),
        marketRow("123", "Chelsea FC", "0.595"),
        { ...marketRow("126", "Unsupported", "0.2"), outcomes: '["Team A","Team B"]' },
      ] },
    ]));
    vi.stubGlobal("fetch",fetch);
    const event = await new PolymarketProvider().getMarketEvent(market);
    expect(event?.markets.map((m) => [m.id,m.label,m.slug,m.probability])).toEqual([
      ["124","Coventry City FC","fixture-124",.195],
      ["125","Draw","fixture-125",.215],
      ["123","Chelsea FC","fixture-123",.595],
    ]);
    expect(fetch).toHaveBeenCalledWith("https://gamma-api.polymarket.com/events?id=77",expect.any(Object));
  });

  it("ignores event data that does not include the current market", async () => {
    const market = normalizePolymarket({ ...raw, events: [{ id: "77" }] }, "2026-12-22T00:00:00Z")!;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json([{id:"77",markets:[{...raw,id:"456"}]}])));
    expect(await new PolymarketProvider().getMarketEvent(market)).toBeNull();
  });
});
it("tracks an NFL moneyline by its named side and excludes spreads and other leagues", () => {
  const item = {
    id: "123", slug: "nfl-chi-gb-2026-12-25", question: "Bears vs. Packers", sportsMarketType: "moneyline",
    endDate: "2026-12-25T18:00:00Z", outcomes: ["Bears", "Packers"], outcomePrices: [0.46, 0.54],
    clobTokenIds: ["901", "902"], liquidity: 3000,
  };
  const observed = "2026-12-23T20:00:00Z";
  const market = normalizePolymarket(item, observed)!;
  expect(market).toMatchObject({
    category: "Sports", question: "Will the Bears win against the Packers?", probability: 0.46,
    outcomeAssetId: "901", outcomeLabel: "Bears", oppositeOutcomeLabel: "Packers",
  });
  expect(eligibleForFocus(item, market, "Sports", Date.parse(observed))).toBe(true);
  expect(eligibleForFocus({ ...item, sportsMarketType: "spreads" }, market, "Sports", Date.parse(observed))).toBe(false);
  expect(eligibleForFocus({ ...item, slug: "epl-che-ars-2026-12-25" }, market, "Sports", Date.parse(observed))).toBe(false);
  expect(eligibleForFocus({ ...item, slug: "nfl-chi-gb-2026-12-25-second-half" }, market, "Sports", Date.parse(observed))).toBe(false);
});

it("limits focused economics markets to U.S. releases and Fed decisions", () => {
  const observed = "2026-12-23T20:00:00Z";
  const listing = (question: string, description: string) => normalizePolymarket({
    id: "123", question, description, endDate: "2027-01-13T13:30:00Z",
    outcomes: ["Yes", "No"], outcomePrices: [0.45, 0.55], liquidity: 2000,
  }, observed)!;
  const eligible = (question: string, description: string) =>
    eligibleForFocus({}, listing(question, description), "Economics", Date.parse(observed));
  expect(eligible("Will December CPI be 3.5%?", "As reported by the Bureau of Labor Statistics.")).toBe(true);
  expect(eligible("Will UK annual GDP rise?", "The Office for National Statistics is the source.")).toBe(false);
  expect(eligible("Will the ECB decrease interest rates?", "European Central Bank. The Federal Reserve is mentioned for comparison.")).toBe(false);
  expect(eligible("Will the central bank cut interest rates?", "As reported by the central bank.")).toBe(false);
});
