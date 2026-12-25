import { formatEasternTime } from "@/lib/display-time";
import Link from "next/link";
import { Suspense } from "react";
import { RelatedMarkets } from "@/components/related-markets";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { LiveResearchAction } from "@/components/live-research-action";
import { openForResearch, researchMode } from "@/lib/market-research";
import { getReport } from "@/lib/report-store";
import type { ProviderMarket } from "@/lib/market-provider";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { liveMarkets, marketWithFallback, historyWithFallback } from "@/lib/live-data";
import { formatChange, formatProbability, formatVolume } from "@/lib/markets";
import { LiveHistory } from "@/components/live-history";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { analyzeMarket } from "@/lib/analytics";

export const dynamic = "force-dynamic";

async function MarketResearch({ market, fresh }: { market: ProviderMarket; fresh: boolean }) {
  const host = (await headers()).get("host");
  const mode = researchMode(host);
  const tracked = mode !== "public" || (await liveMarkets()).markets.some(item => item.id === market.id);
  const unavailable = !mode ? "Live report generation is temporarily unavailable."
    : !tracked ? "Choose a market from the current DeepSignal feed to generate a new report."
    : !fresh ? "A fresh market snapshot is needed to generate a report."
      : !openForResearch(market) ? "New research requires a market with a future scheduled close." : undefined;
  const report = await getReport(market.id).catch(() => null);
  return <LiveResearchAction marketId={market.id} slug={market.slug} hasReport={Boolean(report)} unavailable={unavailable}/>;
}
export default async function LiveDetail({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ slug?: string | string[] }>;
}) {
  const { id } = await params;
  const { slug } = await searchParams;
  if (!/^\d+$/.test(id)) notFound();
  let result;
  try { result = await marketWithFallback(id, typeof slug === "string" ? slug : undefined); }
  catch { return <section className="panel detail-panel"><h2>Market data unavailable</h2><p>Polymarket could not be reached. Try again later.</p><Link href="/markets" className="back-link">Back to live markets</Link></section>; }
  const { market, status } = result;
  if (!market) notFound();
  const { points, status: historyStatus } = await historyWithFallback(market);
  return <>
    <Link className="back-link" href="/markets"><ArrowLeft size={16}/> Live markets</Link>
    <section className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> POLYMARKET</div><h1 className="detail-title">{market.question}</h1>
      <p>{status === "cached" ? "Stored snapshot" : "Retrieved"} {formatEasternTime(market.observedAt)}</p></div></section>
    <section className="panel detail-panel"><div className="feature-stats"><strong>{formatProbability(market.probability)}</strong><span className="yes-label">YES</span>
      {market.change24h !== null && <span className={market.change24h >= 0 ? "change-up" : "change-down"}>{formatChange(market.change24h)} · 24h</span>}</div>
      <LiveHistory points={points}/>
      {historyStatus === "stored" && <p className="panel-description">History from stored snapshots.</p>}
      <div className="feature-footer"><span>24h volume {market.volume24h === null ? "—" : formatVolume(market.volume24h)}</span>
        <span>Liquidity {market.liquidity === null ? "—" : formatVolume(market.liquidity)}</span></div></section>
    <Suspense fallback={null}><MarketResearch market={market} fresh={status === "live"}/></Suspense>
    {points.length > 1 && <AnalyticsPanel result={analyzeMarket(points.map((p) => ({ timestamp: p.timestamp, probability: p.value })))}/>}
    <Suspense fallback={null}><RelatedMarkets market={market}/></Suspense>
    <section className="panel detail-panel"><h2>Resolution context</h2><p className="description-text">{market.description || "No description supplied."}</p>
      {market.url && <a className="back-link" href={market.url} target="_blank" rel="noreferrer">View on Polymarket <ArrowUpRight size={15}/></a>}</section>
  </>;
}
