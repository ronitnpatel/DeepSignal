import { load } from "cheerio";
import { expect, it } from "vitest";
import { beaSchedule, beaTarget } from "./bea-evidence";
import { completedBinanceCandles } from "./price-evidence";
import { earningsExtract } from "./earnings-evidence";
import { membershipFromFeed, yahooObservations } from "./index-evidence";

it("matches the BEA quarter and estimate named in the rules", () => {
  const target=beaTarget("Will U.S. GDP growth in Q4 2026 be below 1.5%?", "The BEA Advance Estimate on bea.gov determines this market.")!;
  const schedule=load("<table><tr><td>January 28</td><td>News</td><td>GDP (Advance Estimate), 4th Quarter and Year 2026</td></tr>" +
    "<tr><td>February 25</td><td>News</td><td>GDP (Second Estimate), 4th Quarter and Year 2026</td></tr></table>");
  expect(beaSchedule(schedule,target.period!,target.edition!)?.[0]).toBe("January 28");
});

it("uses only completed Binance candles inside the supplied window", () => {
  const candle=(time:number)=>[time,"20","22","18","21","2",time+59_999];
  expect(completedBinanceCandles([candle(0),candle(60_000),candle(120_000)],60_000,150_000))
    .toEqual([{open:60_000,high:22,low:18,close:21,end:119_999}]);
});

it("preserves the company’s reported GAAP and non-GAAP values in their original order", () => {
  const html=load("<h1>NVIDIA Announces Financial Results for Third Quarter Fiscal 2027</h1>"+
    "<p>GAAP and non-GAAP earnings per diluted share were $2.70 and $2.68, respectively.</p>");
  const target={ticker:"NVDA",period:{quarter:4,year:2027},measure:"non-GAAP EPS"};
  expect(earningsExtract(html,target)?.excerpt).toContain("$2.70 and $2.68, respectively");
  expect(earningsExtract(html,{...target,period:{quarter:3,year:2027}})).toBeNull();
});

it("does not treat an unfinished session as a Yahoo Finance daily close", () => {
  const now=Date.parse("2026-12-23T20:00:00Z");
  const payload={chart:{result:[{
    meta:{symbol:"^GSPC",exchangeTimezoneName:"America/New_York",currentTradingPeriod:{regular:{end:Date.parse("2026-12-23T21:00:00Z")/1000}}},
    timestamp:[Date.parse("2026-12-22T14:30:00Z")/1000,Date.parse("2026-12-23T14:30:00Z")/1000],
    indicators:{quote:[{low:[10,12],high:[12,14],close:[11,13]}]},
  }]}};
  expect(yahooObservations(payload,{symbol:"^GSPC",intraday:false},now).map(row=>row.close)).toEqual([11]);
});

it("labels an S&P feed notice as headline evidence and excludes future notices", () => {
  const xml="<rss><channel><item><title>Company A Set to Join S&amp;P 500</title>" +
    "<link>https://press.spglobal.com/2026-12-04-Company-A-Set-to-Join-S-P-500</link><pubDate>Fri, 04 Dec 2026 17:00:00 GMT</pubDate></item>" +
    "<item><title>HEICO Set to Join S&amp;P 500</title>" +
    "<link>https://press.spglobal.com/2026-12-24-HEICO-Set-to-Join-S-P-500</link><pubDate>Thu, 24 Dec 2026 17:00:00 GMT</pubDate></item></channel></rss>";
  const now=new Date("2026-12-23T21:00:00Z");
  const result=membershipFromFeed(xml,"2026-12-23T20:30:00Z",{issuer:"HEICO",ticker:"HEI"},now)!;
  expect(result.sources.map(s=>s.title)).toEqual(["Company A Set to Join S&P 500"]);
  expect(result.sources[0].excerpt).toContain("No verified mention");
});
