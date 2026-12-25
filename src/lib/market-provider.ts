import { eligibleForFocus, focusedMarketFeeds, gameWinnerLeague, selectFocusedMarkets } from "./market-focus.ts";
import { categories, type Category } from "./markets.ts";

export type PricePoint = { timestamp: string; value: number };
export type MarketObservation = {
  provider: string;
  marketId: string;
  timestamp: string;
  status: "available" | "unavailable";
  type: "probability" | "volume24h" | "liquidity";
  value: number | null;
};
export type ProviderMarket = {
  id: string;
  provider: string;
  question: string;
  slug?: string;
  closed?: boolean;
  eventId?: string;
  description: string;
  category: Category;
  probability: number;
  change24h: number | null;
  volume24h: number | null;
  liquidity: number | null;
  closes: string | null;
  observedAt: string;
  updatedAt: string | null;
  createdAt?: string;
  outcomeAssetId: string | null;
  outcomeLabel?: string;
  oppositeOutcomeLabel?: string;
  focused?: true;
  url: string | null;
};
export type EventMarket = Pick<ProviderMarket, "id" | "slug" | "question" | "probability"> & {
  label: string;
  closed: boolean;
};
export type MarketEvent = { title: string; markets: EventMarket[]; observedAt: string };

export interface MarketDataProvider {
  readonly name: string;
  discover(limit: number): Promise<ProviderMarket[]>;
  getMarket(id: string): Promise<ProviderMarket | null>;
  getHistory(market: ProviderMarket): Promise<PricePoint[]>;
}

function array(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
}
function number(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function string(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function normalizePolymarket(raw: unknown, observedAt: string): ProviderMarket | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const id = string(m.id), question = string(m.question);
  const labels = array(m.outcomes).map(string);
  if (!id || !question || labels.length !== 2 || !labels[0] || !labels[1] || labels[0] === labels[1]) return null;
  const binary = labels.map(label => label?.toLowerCase());
  const gameWinner = Boolean(gameWinnerLeague(m)) && !binary.some(label => label === "yes" || label === "no");
  const yesIndex = gameWinner ? 0 : binary.indexOf("yes");
  if (yesIndex < 0 || (!gameWinner && !binary.includes("no"))) return null;
  const probability = number(array(m.outcomePrices)[yesIndex]);
  if (probability === null || probability < 0 || probability > 1) return null;
  const assets = m.version === "v2" ? array(m.positionIds) : array(m.clobTokenIds);
  const category = categories.find((c) => c.toLowerCase() === String(m.category ?? "").toLowerCase()) ?? "Other";
  const slug = string(m.slug);
  const parent = array(m.events)[0];
  const eventId = parent && typeof parent === "object" && "id" in parent ? string(parent.id) : null;
  return {
    id, question: gameWinner ? "Will the " + labels[0] + " win against the " + labels[1] + "?" : question,
    provider: "Polymarket", category: gameWinner ? "Sports" : category, probability,
    ...(gameWinner ? { outcomeLabel: labels[0], oppositeOutcomeLabel: labels[1] } : {}),
    ...(slug ? { slug } : {}),
    ...(m.closed === true || m.archived === true ? { closed: true } : {}),
    ...(eventId && /^\d+$/.test(eventId) ? { eventId } : {}),
    description: string(m.description) ?? "",
    change24h: number(m.oneDayPriceChange), volume24h: number(m.volume24hr),
    liquidity: number(m.liquidityNum ?? m.liquidity), closes: string(m.endDate),
    observedAt, updatedAt: string(m.updatedAt),
    ...(string(m.createdAt) ? { createdAt: string(m.createdAt)! } : {}), outcomeAssetId: string(assets[yesIndex]),
    url: slug ? `https://polymarket.com/market/${encodeURIComponent(slug)}` : null,
  };
}

export function observations(market: ProviderMarket): MarketObservation[] {
  const values = [
    ["probability", market.probability], ["volume24h", market.volume24h], ["liquidity", market.liquidity],
  ] as const;
  return values.map(([type, value]) => ({
    provider: market.provider, marketId: market.id, timestamp: market.observedAt,
    type, value, status: value === null ? "unavailable" : "available",
  }));
}

class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfter: string | null;

  constructor(status: number, retryAfter: string | null) {
    super("Market data provider returned HTTP " + status);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function retryDelay(error: unknown, attempt: number): number | null {
  const backoff = 500 * 2 ** attempt;
  if (error instanceof ProviderHttpError) {
    if (![408, 429, 500, 502, 503, 504].includes(error.status)) return null;
    if (!error.retryAfter) return backoff;
    const seconds = Number(error.retryAfter);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(error.retryAfter) - Date.now();
    if (delay > 5000) return null;
    return Number.isFinite(delay) ? Math.max(delay, backoff) : backoff;
  }
  if (!(error instanceof Error)) return null;
  const cause = error.cause as { code?: string } | undefined;
  return error.name === "TimeoutError" || [
    "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET",
  ].includes(cause?.code ?? "") ? backoff : null;
}

async function readJson(url: string, attempts = 1): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: "no-store" });
      if (!response.ok) {
        const error = new ProviderHttpError(response.status, response.headers.get("Retry-After"));
        await response.body?.cancel().catch(() => {});
        throw error;
      }
      return await response.json();
    } catch (error) {
      const delay = retryDelay(error, attempt);
      if (attempt + 1 >= attempts || delay === null) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

export type BinaryResolution = { outcome: 0 | 1; resolvedAt: string };

function dataRows(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== "object" || !("data" in value) || !Array.isArray(value.data)) return [];
  return value.data.filter((row) => row && typeof row === "object");
}

export function parseBinaryResolution(assetId: string, tokens: unknown, resolutions: unknown, label = "Yes", oppositeLabel = "No"): BinaryResolution | null {
  const rows = dataRows(tokens);
  const yes = rows.find((row) => row.token_id === assetId && row.outcome === label && row.resolved === true);
  const no = rows.find((row) => row.token_id === yes?.opposite_token_id && row.outcome === oppositeLabel &&
    row.condition_id === yes?.condition_id && row.resolved === true);
  if (!yes || !no) return null;
  const outcome = number(yes.final_price);
  if ((outcome !== 0 && outcome !== 1) || number(no.final_price) !== 1 - outcome) return null;
  const timestamps = dataRows(resolutions).filter((row) =>
    row.condition_id === yes.condition_id && row.status === "resolved" && typeof row.resolved_at === "string")
    .map((row) => Date.parse(row.resolved_at as string)).filter((time) => Number.isFinite(time) && time <= Date.now());
  if (timestamps.length === 0) return null;
  return { outcome, resolvedAt: new Date(Math.min(...timestamps)).toISOString() };
}

export class PolymarketProvider implements MarketDataProvider {
  readonly name = "Polymarket";
  async discover(limit: number, attempts = 1): Promise<ProviderMarket[]> {
    const count = Math.max(1, Math.min(100, Math.floor(limit)));
    const raw = await readJson(`https://gamma-api.polymarket.com/markets/keyset?active=true&closed=false&limit=${count}&order=volume24hr&ascending=false`, attempts);
    const rows = raw && typeof raw === "object" ? (raw as Record<string, unknown>).markets : null;
    if (!Array.isArray(rows)) throw new Error("Unexpected market discovery response");
    const time = new Date().toISOString();
    return rows.filter((row) => row?.closed !== true && row?.archived !== true)
      .map((row) => normalizePolymarket(row, time)).filter((m): m is ProviderMarket => m !== null);
  }
  async discoverFocused(limit: number, attempts = 1): Promise<ProviderMarket[]> {
    const count = Math.max(1, Math.min(85, Math.floor(limit)));
    const now = Date.now();
    const time = new Date(now).toISOString();
    const batches = await Promise.all(focusedMarketFeeds.map(async ({ bucket, tags, category }) => {
      const pages = await Promise.allSettled(tags.map(async tag => {
        const query = new URLSearchParams({ tag_id: String(tag), active: "true", closed: "false",
          limit: "100", order: "volume24hr", ascending: "false" });
        if (category === "Sports") query.set("sports_market_types", "moneyline");
        else query.set("end_date_min", time);
        const raw = await readJson("https://gamma-api.polymarket.com/markets/keyset?" + query, attempts);
        if (!raw || typeof raw !== "object" || !("markets" in raw) || !Array.isArray(raw.markets)) {
          throw new Error("Unexpected market discovery response");
        }
        return raw.markets.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          if (category === "Sports" && gameWinnerLeague(item) !== bucket.toLowerCase()) return [];
          const market = normalizePolymarket(item, time);
          return market && eligibleForFocus(item, market, category, now) ? [{ ...market, category, focused: true as const }] : [];
        });
      }));
      return pages.flatMap(page => page.status === "fulfilled" ? page.value : []);
    }));
    const markets = selectFocusedMarkets(batches, count);
    if (markets.length === 0) throw new Error("No eligible focused markets returned");
    return markets;
  }
  async getMarket(id: string, attempts = 1): Promise<ProviderMarket | null> {
    if (!/^\d+$/.test(id)) return null;
    const raw = await readJson(`https://gamma-api.polymarket.com/markets/${id}`, attempts);
    return normalizePolymarket(raw, new Date().toISOString());
  }
  async getMarketBySlug(slug: string): Promise<ProviderMarket | null> {
    if (!/^[a-z0-9-]{1,200}$/.test(slug)) return null;
    const raw = await readJson("https://gamma-api.polymarket.com/markets/slug/" + slug, 3);
    return normalizePolymarket(raw, new Date().toISOString());
  }
  async getMarketEvent(market: ProviderMarket): Promise<MarketEvent | null> {
    if (!market.eventId || !/^\d+$/.test(market.eventId)) return null;
    const raw = await readJson("https://gamma-api.polymarket.com/events?id=" + market.eventId);
    const event = array(raw).find((row): row is Record<string, unknown> =>
      row !== null && typeof row === "object" && "id" in row && row.id === market.eventId);
    if (!event) return null;
    const observedAt = new Date().toISOString();
    const markets = new Map<string, EventMarket>();
    for (const rawMarket of array(event.markets)) {
      if (!rawMarket || typeof rawMarket !== "object") continue;
      const item = rawMarket as Record<string, unknown>;
      const normalized = normalizePolymarket(item, observedAt);
      if (!normalized || !/^\d+$/.test(normalized.id) || markets.has(normalized.id)) continue;
      const label = string(item.groupItemTitle) ?? normalized.question;
      markets.set(normalized.id, {
        id: normalized.id, slug: normalized.slug, question: normalized.question,
        label: /^draw\s*(?:\([^)]*\))?$/i.test(label) ? "Draw" : label,
        probability: normalized.probability, closed: item.closed === true,
      });
    }
    if (!markets.has(market.id)) return null;
    return { title: string(event.title) ?? "Polymarket event", markets: [...markets.values()], observedAt };
  }
  async getBinaryResolution(assetId: string, outcomeLabel = "Yes", oppositeLabel = "No"): Promise<BinaryResolution | null> {
    if (!/^\d{1,80}$/.test(assetId)) return null;
    const root = "https://data-api.polymarket.com/v2/";
    const metadata = await readJson(root + "tokens?token_id=" + assetId, 3);
    const token = dataRows(metadata).find((row) => row.token_id === assetId && row.outcome === outcomeLabel);
    if (!token || token.resolved !== true || typeof token.condition_id !== "string" ||
      !/^0x[0-9a-f]{64}$/i.test(token.condition_id) || typeof token.opposite_token_id !== "string" ||
      !/^\d{1,80}$/.test(token.opposite_token_id)) return null;
    const [opposite, resolutions] = await Promise.all([
      readJson(root + "tokens?token_id=" + token.opposite_token_id, 3),
      readJson(root + "resolutions?condition=" + token.condition_id, 3),
    ]);
    return parseBinaryResolution(assetId, { data: [token, ...dataRows(opposite)] }, resolutions, outcomeLabel, oppositeLabel);
  }

  async getHistory(market: ProviderMarket): Promise<PricePoint[]> {
    if (!market.outcomeAssetId) return [];
    const query = new URLSearchParams({ token_id: market.outcomeAssetId, interval: "1d", bucket_seconds: "3600" });
    const raw = await readJson(`https://data-api.polymarket.com/v2/prices-history?${query}`);
    const rows = raw && typeof raw === "object" ? (raw as Record<string, unknown>).data : null;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: Record<string, unknown>) => {
      const price = number(row.price), time = number(row.timestamp);
      if (price === null || price < 0 || price > 1 || time === null || !Number.isFinite(new Date(time * 1000).getTime())) return [];
      return [{ timestamp: new Date(time * 1000).toISOString(), value: price }];
    }).sort((a,b) => a.timestamp.localeCompare(b.timestamp));
  }
}
