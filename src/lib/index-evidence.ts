import { load } from "cheerio";
import { publicMarketDataConfigured, readPublicMarketData } from "./public-market-data.ts";
import type { ProviderMarket } from "./market-provider.ts";
import { formatEasternTime } from "./display-time.ts";
import { clean, easternDay, sourceHtml, sourceResponse, type PrimarySource, type SourceResult } from "./primary-source.ts";

export function yahooTarget(market: ProviderMarket) {
  if (!/\b(?:resolution source|primary source)[^.\n]{0,50}Yahoo Finance\b/i.test(market.description)) return null;
  const symbol = market.description.match(/(?:%5E|\^)(GSPC|SPX|NDX|DJI|IXIC|RUT)\b/i)?.[1];
  if (!symbol) return null;
  return {symbol:"^"+symbol.toUpperCase(),intraday:/\b(?:1m|1[\s-]minute)\b/i.test(market.description)};
}

type YahooChart = {chart?:{result?:{meta?:{symbol?:string; exchangeTimezoneName?:string; currentTradingPeriod?:{regular?:{end?:number}}};
 timestamp?:number[]; indicators?:{quote?:{close?: (number|null)[]; high?: (number|null)[]; low?: (number|null)[]}[]}}[]}};
export function yahooObservations(payload: YahooChart, target: NonNullable<ReturnType<typeof yahooTarget>>, until: number) {
  const result=payload.chart?.result?.[0];
  if(result?.meta?.symbol!==target.symbol || result.meta.exchangeTimezoneName!=="America/New_York")return [];
  const quote=result.indicators?.quote?.[0];
  const day=(time:number)=>{const {year,month,day}=easternDay(time);return year+"-"+month+"-"+day;};
  const cutoffDay=day(until);
  const dailyClose=(result.meta.currentTradingPeriod?.regular?.end ?? Infinity)*1000;
  return (result.timestamp ?? []).flatMap((value,index)=>{
    const at=value*1000;
    if (!Number.isFinite(at)||at>=until) return [];
    if (target.intraday ? at+60_000>until : day(at)===cutoffDay && dailyClose>until) return [];
    const close=quote?.close?.[index],high=quote?.high?.[index],low=quote?.low?.[index];
    return typeof close==="number" && typeof high==="number" && typeof low==="number" &&
      [close,high,low].every(Number.isFinite) && low<=close && close<=high ? [{at,close,high,low}] : [];
  }).sort((a,b)=>a.at-b.at);
}

export async function yahooEvidence(market:ProviderMarket,target: NonNullable<ReturnType<typeof yahooTarget>>,now=new Date()):Promise<SourceResult> {
  const until=Math.min(now.getTime(),Date.parse(market.closes ?? ""));
  const unavailable={sources:[],warnings:["No completed observations were verified from the Yahoo Finance series named in the rules."]};
  if(!Number.isFinite(until))return unavailable;
  const url=new URL("https://query1.finance.yahoo.com/v8/finance/chart/"+encodeURIComponent(target.symbol));
  url.search=new URLSearchParams({interval:target.intraday?"1m":"1d",range:target.intraday?"5d":"1mo",includePrePost:"false"}).toString();
  try {
    const rows=yahooObservations(await (await sourceResponse(url)).json(),target,until);
    if(!rows.length)return unavailable;
    const last=rows.at(-1)!;
    const low=Math.min(...rows.map(row=>target.intraday?row.low:row.close));
    const high=Math.max(...rows.map(row=>target.intraday?row.high:row.close));
    const day=(at:number)=>{const p=easternDay(at);return p.year+"-"+p.month+"-"+p.day;};
    const time=target.intraday?formatEasternTime(last.at):day(last.at)+" trading day (Eastern Time)";
    return {sources:[{
      kind:"official price data",publisher:"Yahoo Finance",title:target.symbol+" · Yahoo Finance "+(target.intraday?"one-minute data":"daily closes"),
      url:"https://finance.yahoo.com/quote/"+encodeURIComponent(target.symbol)+(target.intraday?"/chart/":"/history/"),
      publishedAt:null,retrievedAt:now.toISOString(),excerpt:"Latest verified "+(target.intraday?"completed candle close":"unadjusted daily close")+
      ": "+last.close.toFixed(2)+" for "+time+". Observed "+(target.intraday?"candle low and high":"range of unadjusted daily closes")+
      " across "+rows.length+" observations from "+day(rows[0].at)+" through "+day(last.at)+": "+low.toFixed(2)+" to "+high.toFixed(2)+
      ". These observations provide context for the displayed range only.",
    }],warnings:["Yahoo Finance coverage reflects the available observation window. It does not establish the full contract outcome."]};
  } catch {return unavailable;}
}

const press="https://press.spglobal.com";
const archive=press+"/?category=784&l=100";
function canonical(text:string) {
  return " "+text.toLowerCase().replace(/[^a-z0-9]+/g," ").trim()+" ";
}
export function membershipTarget(market:ProviderMarket) {
  if (!/\bS\s*&\s*P\s*500\b/i.test(market.question) ||
    !/S&P (?:Global|Dow Jones Indices)/i.test(market.description)) return null;
  const company=market.question.match(/^Will (.+?) (?:be added to|join)\b/i)?.[1] ??
    market.question.match(/^(.+?)(?:\s+IPO)?:\s+Officially added\b/i)?.[1];
  return company ? {issuer:company.replace(/\s+\([A-Z.]{1,8}\)$/,""),ticker:company.match(/\(([A-Z.]{1,8})\)$/)?.[1]} : null;
}

const rssUrl = press + "/index.php?s=2429&category=784&pagetemplate=rss";

export function membershipFromFeed(xml: string, retrievedAt: string, target: NonNullable<ReturnType<typeof membershipTarget>>, now: Date): SourceResult | null {
  const retrieved = Date.parse(retrievedAt);
  if (!Number.isFinite(retrieved) || retrieved>now.getTime() || now.getTime()-retrieved>7*86_400_000) return null;
  const $=load(xml,{xml:true});
  const records=$("item").toArray().flatMap(item=>{
    const title=clean($(item).children("title").text());
    const url=URL.parse(clean($(item).children("link").text()));
    const pubDate=Date.parse($(item).children("pubDate").text());
    if(!url || url.origin!==press || url.username || url.password || url.search || url.hash ||
      !/^\/20\d{2}-\d{2}-\d{2}-[\w,%.-]+$/.test(url.pathname) || !/S&P\s+500\b/i.test(title) ||
      !Number.isFinite(pubDate) || pubDate>now.getTime()) return [];
    return [{title,url:url.href,publishedAt:new Date(pubDate).toISOString(),
      mentioned:canonical(title).includes(canonical(target.issuer))}];
  });
  if(!records.length)return null;
  const matching=records.filter(item=>item.mentioned);
  const chosen=matching.length?matching:records.slice(0,1);
  return {sources:chosen.map(item=>({
    kind:"official index notice",publisher:"S&P Dow Jones Indices",url:item.url,title:item.title,
    publishedAt:item.publishedAt,retrievedAt,excerpt:item.mentioned?
      "The issuer is named in the official release headline. Consult the full announcement for the index, ticker, action, and effective date.":
      "Recent index announcement from the official publisher feed. No verified mention of the requested issuer. The feed provides headline coverage.",
  })),warnings:["The official announcement feed provides headline coverage. Verify effective dates in the publisher’s notice."]};
}

async function indexNoticeFallback(target: NonNullable<ReturnType<typeof membershipTarget>>, now: Date) {
  if (publicMarketDataConfigured()) {
    const cached=await readPublicMarketData<{xml:string;retrievedAt:string}>("sp_announcement_feed","feed").catch(()=>null);
    const result=cached&&typeof cached.xml==="string"&&membershipFromFeed(cached.xml,cached.retrievedAt,target,now);
    if(result)return result;
  }
  try {
    const xml=await (await sourceResponse(rssUrl)).text();
    return membershipFromFeed(xml,now.toISOString(),target,now);
  } catch { return null; }
}

export async function membershipEvidence(target: NonNullable<ReturnType<typeof membershipTarget>>, now=new Date()):Promise<SourceResult> {
  const unavailable={sources:[],warnings:["No S&P Dow Jones Indices membership announcements could be retrieved."]};
  try {
    const $=await sourceHtml(archive);
    const candidates=new Map<string,{url:string;title:string;date:string;related:boolean}>();
    for (const link of $("a[href]").toArray()) {
      const title=clean($(link).text());
      const url=URL.parse($(link).attr("href") ?? "",archive);
      if (!url||url.origin!==press||url.username||url.password||url.search||url.hash||
        !/\b(?:Added to (?:the )?|Set to Join (?:the )?|Changes to (?:the )?)S&P 500\b/i.test(title)) continue;
      const date=url.pathname.match(/^\/(20\d{2}-\d{2}-\d{2})-[\w,%.-]+$/)?.[1];
      if (!date || !Number.isFinite(Date.parse(date)) || Date.parse(date+"T23:59:59Z")>now.getTime()) continue;
      candidates.set(url.href,{url:url.href,title,date,related:canonical(title).includes(canonical(target.issuer))});
    }
    const ranked=[...candidates.values()].sort((a,b)=>Number(b.related)-Number(a.related)||b.date.localeCompare(a.date)).slice(0,4);
    const articles=await Promise.allSettled(ranked.map(async item=>{
      const page=await sourceHtml(item.url);
      const body=page("#wd_printable_content, .wd_body, .wd_content").first();
      const paragraphs=(body.length?body.find("p"):page("main p")).toArray().map(p=>clean(page(p).text()));
      const context=paragraphs.filter(p=>/will (?:make|replace)|effective|S&P 500/i.test(p)).slice(0,4);
      if (!context.length) return null;
      const rows=body.find("tr").toArray().map(row=>page(row).children("td,th").toArray()
        .map(cell=>clean(page(cell).text())).filter(Boolean).join(" | "));
      const matched=[...context,...rows].filter(line=>canonical(line).includes(canonical(target.issuer)) ||
        (target.ticker && new RegExp("\\(NYSE:\\s*"+target.ticker.replaceAll(".","\\.")+"\\)|\\(NASDAQ:\\s*"+target.ticker.replaceAll(".","\\.")+"\\)","i").test(line)));
      const source:PrimarySource={
        kind:"official index notice",publisher:"S&P Dow Jones Indices",title:item.title,url:item.url,retrievedAt:now.toISOString(),publishedAt:null,
        excerpt:"Announcement date: "+item.date+". "+(matched.length?"Issuer mentioned in this notice. Verify the index, ticker, action, and effective date. ":
          "Recent index announcement for context. No verified mention of the requested issuer in the extracted paragraphs. ") +
          (matched.length?matched:context).join("\n").slice(0,1600),
      };
      return {source,matched:matched.length>0};
    }));
    const verified=articles.flatMap(item=>item.status==="fulfilled"&&item.value?[item.value]:[]);
    if(!verified.length)return await indexNoticeFallback(target,now) ?? unavailable;
    const matches=verified.filter(item=>item.matched);
    return {sources:(matches.length?matches:verified.slice(0,1)).map(item=>item.source),
      warnings:matches.length?[]:["No issuer-specific S&P notice was verified in the sampled announcements. This does not establish whether an addition was announced elsewhere."]};
  } catch { return await indexNoticeFallback(target,now) ?? unavailable; }
}
