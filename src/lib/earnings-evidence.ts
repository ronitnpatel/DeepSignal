import type { CheerioAPI } from "cheerio";
import type { ProviderMarket } from "./market-provider.ts";
import { clean, sourceHtml, sourceResponse, type PrimarySource, type SourceResult } from "./primary-source.ts";

const edgar = "https://www.sec.gov";
const secData = "https://data.sec.gov";
const headers = { "User-Agent": "DeepSignal Research https://deepsignal-portfolio.vercel.app/about" };
const issuers: Record<string,{cik:string;name:string;news:string}> = {
  NVDA: {cik:"1045810",name:"NVIDIA",news:"https://nvidianews.nvidia.com/news?q=financial+results"},
  AMD: {cik:"2488",name:"AMD",news:"https://ir.amd.com/news-events/press-releases"},
  CRWV: {cik:"1769628",name:"CoreWeave",news:"https://investors.coreweave.com/news/default.aspx"},
};
const ordinals=["first","second","third","fourth"];
function fiscalPeriod(text:string) {
  const short=text.match(/\bQ([1-4])\s+(?:FY\s*)?(20\d{2})\b/i);
  if(short) return {quarter:Number(short[1]),year:Number(short[2])};
  const long=text.match(/\b(first|second|third|fourth|[1-4](?:st|nd|rd|th)) quarter(?:\s+of)?\s+(?:fiscal(?:\s+year)?\s+)?(20\d{2})\b/i);
  if(long) return {quarter:ordinals.indexOf(long[1].toLowerCase())+1||Number(long[1][0]),year:Number(long[2])};
  return null;
}
export function earningsTarget(market:ProviderMarket) {
  if(!/\b(?:earnings|EPS|revenue)\b/i.test(market.question)||
    !/\b(?:quarter|quarterly|Q[1-4]|fiscal)\b/i.test(market.question+" "+market.description)) return null;
  const ticker=market.question.match(/\(([A-Z][A-Z.]{0,6})\)/)?.[1];
  const period=fiscalPeriod(market.question);
  if(!ticker||!period) return null;
  const rules=market.description.match(/\breports? (non[-‑ ]GAAP EPS|GAAP EPS|revenue)\b/i)?.[1] ?? "";
  const measure=/^non/i.test(rules)?"non-GAAP EPS":/^GAAP/i.test(rules)?"GAAP EPS":/revenue/i.test(rules||market.question)?"revenue":"EPS";
  return {ticker,period,measure};
}
type Target=NonNullable<ReturnType<typeof earningsTarget>>;
function isEarlier(period:NonNullable<ReturnType<typeof fiscalPeriod>>,target:Target) {
  return period.year * 4 + period.quarter < target.period.year*4+target.period.quarter;
}
async function company(ticker:string) {
  if(issuers[ticker]) return issuers[ticker];
  const raw=await (await sourceResponse(edgar+"/files/company_tickers.json",headers)).json() as Record<string,{ticker?:string;cik_str?:number;title?:string}>;
  const row=Object.values(raw).find(entry=>entry.ticker===ticker);
  return row?.cik_str && row.title?{cik:String(row.cik_str),name:row.title,news:""}:null;
}
export function earningsExtract($:CheerioAPI,target:Target,hint="") {
  const article=$(".article-body, .press-release-content").first().length
    ? $(".article-body, .press-release-content").first() : $("article").first();
  const body=article.length?article:($("main").first().length?$("main").first():$("body"));
  const lines=[...new Set(body.find("p,div").toArray().slice(0,500).map(p=>clean($(p).text()))
    .filter(line=>line.length>0&&line.length<=1200))];
  const heading=lines.find(line=>line.length<150&&/(?:reports|announces).*(?:results|earnings)/i.test(line)&&fiscalPeriod(line));
  const title=clean($("h1").first().text()||heading||hint||$("title").first().text());
  const period=fiscalPeriod(title)||fiscalPeriod(heading??"")||fiscalPeriod(hint)||lines.slice(0,25).map(fiscalPeriod).find(Boolean);
  if(!period||!isEarlier(period,target))return null;
  const selected=lines.filter(line=>line.length<=1400 && /\d/.test(line)&&
    !/\b(?:expects|outlook|guidance|forward-looking|we expect|next quarter)\b/i.test(line)&&
    (target.measure==="revenue"?/\brevenue\b/i.test(line):/\b(?:earnings|income|loss)\s+per\s+(?:diluted\s+)?share\b|\bEPS\b/i.test(line)));
  const supportsBasis=(line:string)=>{
    const nonGaap=/non[-‑ ]GAAP/i.test(line);
    const gaap=/\bGAAP\b/i.test(line.replace(/non[-‑ ]GAAP/gi,""));
    return target.measure==="non-GAAP EPS" ? nonGaap : target.measure==="GAAP EPS" ? gaap : true;
  };
  const matched=target.measure.endsWith("GAAP EPS")?selected.filter(supportsBasis):selected;
  const tableRows=body.find("tr").toArray().map(row=>{
    const cells=$(row).children("td,th").toArray().map(cell=>clean($(cell).text())).filter(Boolean);
    const joined=cells.join(" | ");
    if (!/^(?:basic |diluted )?net loss per share\b/i.test(joined)) return joined;
    const table=$(row).closest("table");
    const labels=clean(table.find("tr").slice(0,4).text());
    const tableText=clean(table.text());
    return /Three Months Ended/i.test(labels)&&/Revenue.*Operating expenses.*Net loss/i.test(tableText)&&!/non-GAAP|adjusted net loss/i.test(tableText)
      ? "GAAP reported financial results · "+joined+" · periods: "+labels.slice(0,120) : joined;
  }).filter(line=>line.length<550&&/\d/.test(line)&&
     (target.measure==="revenue"?/^revenue\b/i.test(line):/^(?:GAAP|Non[-‑ ]GAAP).*(?:per share|EPS)\b/i.test(line)));
  const relevantRows=target.measure.endsWith("GAAP EPS")?tableRows.filter(supportsBasis):tableRows;
  return {title,period,excerpt:[...new Set([...matched.slice(0,3),...relevantRows.slice(0,2)])].join("\n").slice(0,1500)};
}
function describe(target:Target,result:NonNullable<ReturnType<typeof earningsExtract>>) {
  return "Prior issuer results for Q"+result.period.quarter+" "+result.period.year+". Requested market metric: "+target.measure+
    ". Target market quarter: Q"+target.period.quarter+" "+target.period.year+". "+result.excerpt;
}
async function companyRelease(issuer:NonNullable<Awaited<ReturnType<typeof company>>>,target:Target,now:Date):Promise<PrimarySource|null> {
  if(!issuer.news)return null;
  const index=new URL(issuer.news);
  const $=await sourceHtml(index);
  const links=new Map<string,string>();
  for(const item of $("a[href]").toArray()){
    const title=clean($(item).text());
    const url=URL.parse($(item).attr("href") ?? "",index);
    const period=fiscalPeriod(title);
    if(!url||url.origin!==index.origin||url.username||url.password||
       !/^\/(?:news\/|news-events\/press-releases\/detail\/)[a-z0-9/-]+\/?$/i.test(url.pathname)||
       !/(?:announces|reports).*financial results/i.test(title)||!period||!isEarlier(period,target))continue;
    url.search="";url.hash="";
    links.set(url.href,title);
  }
  for(const [url,title] of [...links].slice(0,2)){
    const article=await sourceHtml(url).catch(()=>null);
    if(!article)continue;
    const parsed=earningsExtract(article,target,title);
    const metadata=article("meta[property='article:published_time']").attr("content") ||
      article("time[datetime]").first().attr("datetime") ||
      article("script[type='application/ld+json']").toArray().map(node=>article(node).text().match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1]).find(Boolean);
    const dateText=article("article div, main div, body div").toArray().map(node=>clean(article(node).text()))
      .find(value=>/^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d{2}$/.test(value));
    const releaseDate=parsed?.excerpt.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.? \d{1,2}, 20\d{2}\b/i)?.[0];
    const date=Date.parse(metadata ?? dateText ?? releaseDate ?? "");
    if(!parsed?.excerpt||!Number.isFinite(date)||(metadata?.includes("T")?date:date+86_400_000)>now.getTime())continue;
    return {kind:"official earnings release",title:parsed.title,publisher:issuer.name+" investor news",url,
      retrievedAt:now.toISOString(),publishedAt:metadata?.includes("T")?new Date(date).toISOString():null,excerpt:describe(target,parsed)};
  }
  return null;
}
type FilingIndex={name?:string;tickers?:string[];filings?:{recent?:{
  form:string[];items:string[];accessionNumber:string[];acceptanceDateTime:string[]; filingDate:string[];
}}};
async function edgarRelease(issuer:NonNullable<Awaited<ReturnType<typeof company>>>,target:Target,now:Date):Promise<PrimarySource|null> {
  const submissions=await (await sourceResponse(secData+"/submissions/CIK"+issuer.cik.padStart(10,"0")+".json",headers)).json() as FilingIndex;
  if(!submissions.tickers?.includes(target.ticker))return null;
  const records=submissions.filings?.recent;
  if(!records)return null;
  const entries=records.form.flatMap((form,index)=>{
    const accession=records.accessionNumber[index];
    const filed=Date.parse(records.acceptanceDateTime[index]);
    return form==="8-K"&&records.items[index]?.includes("2.02")&&/^\d{10}-\d{2}-\d{6}$/.test(accession)&&
      Number.isFinite(filed)&&filed<=now.getTime()?[{accession,filed}]:[];
  }).slice(0,2);
  for(const {accession,filed} of entries){
    const path="/Archives/edgar/data/"+issuer.cik+"/"+accession.replaceAll("-","")+"/";
    const url=edgar+path+accession+"-index.html";
    const $=await sourceHtml(url,headers).catch(()=>null);
    if(!$)continue;
    const exhibit=$("tr").toArray().map(row=>{
      const cells=$(row).children("td");
      return {description:clean(cells.eq(1).text()),type:clean(cells.eq(3).text()),path:cells.eq(2).find("a").attr("href")??""};
    }).filter(row=>/^EX-99(?:\.1|\.01)?$/i.test(row.type)&&row.path.startsWith(path)&&
      /^[a-z0-9_.-]+\.html?$/i.test(row.path.slice(path.length)))
      .sort((a,b)=>Number(/release/i.test(b.description))-Number(/release/i.test(a.description)))[0];
    if(!exhibit)continue;
    const release=await sourceHtml(edgar+exhibit.path,headers).catch(()=>null);
    if(!release)continue;
    const parsed=earningsExtract(release,target,exhibit.description);
    if(!parsed?.excerpt)continue;
    return {kind:"official earnings release",title:issuer.name+" · SEC Exhibit "+exhibit.type,
      publisher:"SEC EDGAR",url:edgar+exhibit.path,retrievedAt:now.toISOString(),publishedAt:new Date(filed).toISOString(),excerpt:describe(target,parsed)};
  }
  return null;
}

export async function earningsEvidence(target:Target,now=new Date()):Promise<SourceResult>{
  const issuer=await company(target.ticker).catch(()=>null);
  if(!issuer)return {sources:[],warnings:["No SEC ticker match was verified for this earnings contract."]};
  const outcomes=await Promise.allSettled([companyRelease(issuer,target,now),edgarRelease(issuer,target,now)]);
  const sources=outcomes.flatMap(item=>item.status==="fulfilled"&&item.value?[item.value]:[]);
  return {sources,warnings:sources.length?[]:["No prior issuer release or SEC exhibit was verified for the exact earnings measure."]};
}
