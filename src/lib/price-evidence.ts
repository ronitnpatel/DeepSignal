import type { ProviderMarket } from "./market-provider.ts";
import { formatEasternTime } from "./display-time.ts";
import { easternDay, easternInstant, englishMonths, sourceResponse, type SourceResult } from "./primary-source.ts";

const minute = 60_000;
const price = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
type Candle = { open: number; high: number; low: number; close: number; end: number };

export function completedBinanceCandles(raw: unknown, from: number, until: number): Candle[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(row => {
    if (!Array.isArray(row) || row.length < 7) return [];
    const open = Number(row[0]), high = Number(row[2]), low = Number(row[3]), close = Number(row[4]), end = Number(row[6]);
    return [open, high, low, close, end].every(Number.isFinite) && open >= from && end < until &&
      open % minute === 0 && end === open + minute - 1 && low > 0 && low <= close && close <= high ?
      [{open,high,low,close,end}] : [];
  }).sort((a,b) => a.open-b.open);
}

export function binanceTarget(market: ProviderMarket) {
  if (!/^\s*(?:Will\s+)?(?:Bitcoin|Ethereum|BTC|ETH)\b/i.test(market.question) || !/\bBinance\b/i.test(market.description) ||
    !/\b1[\s-]*minute candle\b/i.test(market.description)) return null;
  const pair = market.description.match(/\b(BTC|ETH)[\/_](USDT)\b/i);
  const measure = market.description.match(/\bfinal\s*["“]?(High|Low)\b/i)?.[1];
  const amount = market.question.match(/\$\s*([\d,]+(?:\.\d+)?)/)?.[1]?.replaceAll(",","");
  return pair && measure && amount && Number(amount)>0 ?
    { symbol: pair[1].toUpperCase() + "USDT", asset: pair[1].toUpperCase(), measure: measure.toLowerCase() === "high" ? "high" as const : "low" as const,
      threshold: Number(amount) } : null;
}

export function cryptoWindow(market: ProviderMarket) {
  const close = Date.parse(market.closes ?? "");
  if (!Number.isFinite(close)) return null;
  const monthPattern = englishMonths.join("|");
  const explicit = new RegExp("\\bbetween\\s+(" + monthPattern + ")\\s+(\\d{1,2}),\\s*(20\\d{2}),\\s*(\\d{1,2}):(\\d{2})", "i");
  const dated = market.description.match(explicit);
  if (dated) return {from:easternInstant(Number(dated[3]),englishMonths.findIndex(m=>m.toLowerCase()===dated[1].toLowerCase())+1,
    Number(dated[2]),Number(dated[4]),Number(dated[5])), until:close};
  if (/\bfrom (?:the )?creation\b/i.test(market.description)) {
    const from=Date.parse(market.createdAt ?? "");
    return Number.isFinite(from) ? {from,until:close} : null;
  }
  const named = market.question.match(new RegExp("\\b(" + monthPattern + ")(?:\\s+(\\d{1,2})(?=\\D|$))?", "i"));
  if (!named) return null;
  const eastern = easternDay(close);
  const month = englishMonths.findIndex(item => item.toLowerCase() === named[1].toLowerCase()) + 1;
  const day = named[2] ? Number(named[2]) : 1;
  const year = Number(eastern.year) - (month > Number(eastern.month) ? 1 : 0);
  const from = easternInstant(year,month,day);
  if (!Number.isFinite(from) || from >= close) return null;
  return {from,until:close};
}

export async function binanceEvidence(market: ProviderMarket, target: NonNullable<ReturnType<typeof binanceTarget>>, now = new Date()): Promise<SourceResult> {
  const {symbol,asset,measure,threshold} = target;
  const window = cryptoWindow(market);
  const limit = Math.min(now.getTime(),window?.until ?? Date.parse(market.closes ?? ""));
  const until = Math.floor(limit/minute)*minute;
  const from = Math.max(window?.from ?? -Infinity,until-1000*minute);
  const warnings: string[] = [];
  const unavailable = {sources:[],warnings:["No Binance one-minute data was verified for this contract."]};
  if (!Number.isFinite(from) || !Number.isFinite(until) || from>=until) return unavailable;
  const url=new URL("https://data-api.binance.vision/api/v3/klines");
  url.search=new URLSearchParams({symbol,interval:"1m",startTime:String(Math.ceil(from/minute)*minute),endTime:String(until-1),limit:"1000"}).toString();
  try {
    const candles=completedBinanceCandles(await (await sourceResponse(url)).json(),from,until);
    if(!candles.length) return unavailable;
    const observed = candles.reduce((a,b)=>measure==="high" ? (a.high>=b.high?a:b) : (a.low<=b.low?a:b));
    const last = candles.at(-1)!;
    const exceeded = measure==="high" ? observed.high>=threshold : observed.low<=threshold;
    const fullToDate = window && candles[0].open===Math.ceil(window.from/minute)*minute &&
      last.end===until-1 && candles.every((c,i)=>i===0||c.open===candles[i-1].open+minute);
    if(!fullToDate) warnings.push("The Binance sample covers only the interval shown. It cannot establish that the threshold was untouched earlier in the contract window.");
    return {sources:[{
      title:asset+"/USDT · Binance one-minute candles",publisher:"Binance",url:url.href,kind:"official price data",
      publishedAt:null,retrievedAt:now.toISOString(),
      excerpt: "Verified " + candles.length + " completed one-minute candles from " + formatEasternTime(candles[0].open) +
       " to " + formatEasternTime(last.end) + ". Sample " + measure + ": " + price.format(observed[measure]) +
       " USDT at " + formatEasternTime(observed.open) + ". Last completed close: " + price.format(last.close) +
       " USDT. The threshold of " + price.format(threshold) + " USDT " + (exceeded ? "was observed in these candles." : "was not observed in these candles.") +
       " This is exchange evidence. Polymarket confirms settlement separately.",
    }],warnings};
  } catch { return unavailable; }
}
