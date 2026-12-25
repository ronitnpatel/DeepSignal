import type { ProviderMarket } from "./market-provider.ts";
import type { Category } from "./markets.ts";

const gameSlug = /^(nfl|nba)-[a-z0-9]+-[a-z0-9]+-\d{4}-\d{2}-\d{2}$/;
export const focusedMarketCount = 75;

const feeds = [
  { bucket: "NFL", category: "Sports", tags: [450], target: 15 },
  { bucket: "NBA", category: "Sports", tags: [745], target: 15 },
  { bucket: "Economics", category: "Economics", tags: [159, 131, 702, 993, 370], target: 20 },
  { bucket: "Financial Markets", category: "Financial Markets", tags: [1013, 105096, 102683, 102849, 102685, 104567], target: 15 },
  { bucket: "Cryptocurrency", category: "Cryptocurrency", tags: [235, 39, 1312], target: 10 },
] as const satisfies readonly { bucket: string; category: Category; tags: readonly number[]; target: number }[];
export { feeds as focusedMarketFeeds };

export function gameWinnerLeague(item: Record<string, unknown>) {
  if ((item.sportsMarketType ?? (item.sports as { sportsMarketType?: unknown } | undefined)?.sportsMarketType) !== "moneyline") return;
  return gameSlug.exec(String(item.slug ?? ""))?.[1];
}

export function eligibleForFocus(item: Record<string, unknown>, market: ProviderMarket, category: Category, now: number) {
  if (market.closed || !market.closes || !(Date.parse(market.closes) > now) ||
    !((market.liquidity ?? 0) >= 100 || (market.volume24h ?? 0) >= 100)) return false;
  const question = market.question;
  const rules = market.description + " " + String(item.resolutionSource ?? "");
  switch (category) {
    case "Sports":
      return Boolean(gameWinnerLeague(item));
    case "Economics":
      return /\b(?:interest rates?|cash rate|policy rate|deposit facility rate|inflation|cpi|ppi|gdp|unemployment|nonfarm payrolls|jobs report)\b/i.test(question)
        && !/\b(?:U\.?K\.?|ECB|EU|eurozone|euro area|Europe(?:an)?|United Kingdom|Britain|Bank of England|ONS|Canada|Australia|Japan)\b/i.test(question)
        && /\b(?:federalreserve\.gov|bls\.gov|bea\.gov)\b|\b(?:federal reserve|bureau of labor statistics|bureau of economic analysis|fomc)\b/i.test(rules);
    case "Financial Markets":
      return /\b(?:s&p\s*500|spx|nasdaq(?:\s*100)?|ndx|dow jones|djia|russell\s*2000|earnings|eps|revenue)\b/i.test(question)
        && /close|index|per share|quarter|earnings release|investor relations|reported revenue|official financial/i.test(rules);
    case "Cryptocurrency":
      return /^(?:will\s+)?(?:bitcoin|ethereum|btc|eth)\b/i.test(question)
        && Date.parse(market.closes) - now <= 14 * 24 * 60 * 60_000
        && /(?:\$\s*\d|\bprice\b)/i.test(question)
        && !/\b(?:minutes?|hours?|\d+m|\d+h|up or down)\b/i.test(question)
        && /coinbase|binance|kraken|bitstamp|chainlink|gemini|bybit|okx/i.test(rules);
    default:
      return false;
  }
}

function activity(market: ProviderMarket) {
  return (market.volume24h ?? 0) + (market.liquidity ?? 0);
}

export function selectFocusedMarkets(candidates: readonly ProviderMarket[][], limit: number) {
  const markets: ProviderMarket[] = [];
  const ids = new Set<string>();
  const eventCounts = new Map<string, number>();
  const ranked = candidates.map(group => [...group].sort((a, b) => activity(b) - activity(a) || a.id.localeCompare(b.id)));
  function add(market: ProviderMarket) {
    const event = market.eventId ?? market.id;
    const eventCount = eventCounts.get(event) ?? 0;
    if (ids.has(market.id) || eventCount >= (market.category === "Sports" ? 1 : 2)) return false;
    markets.push(market);
    ids.add(market.id);
    eventCounts.set(event, eventCount + 1);
    return true;
  }
  for (const [index, group] of ranked.entries()) {
    let selected = 0;
    const target = Math.round(feeds[index].target * limit / focusedMarketCount);
    for (const market of group) {
      if (selected >= target || markets.length >= limit) break;
      if (add(market)) selected++;
    }
  }
  const extra = ranked.flat().sort((a, b) => activity(b) - activity(a) || a.id.localeCompare(b.id));
  for (const market of extra) {
    if (markets.length >= limit) break;
    if (market.category === "Sports" && markets.filter(row => row.category === "Sports").length >= 45) continue;
    add(market);
  }
  return markets.sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0) || a.id.localeCompare(b.id));
}
