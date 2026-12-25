import { formatEasternTime } from "@/lib/display-time";
import Link from "next/link";
import { headers } from "next/headers";
import { ResearchMarketPicker } from "@/components/research-market-picker";
import { liveMarkets } from "@/lib/live-data";
import { openForResearch, researchMode } from "@/lib/market-research";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, Radar, TrendingUp } from "lucide-react";
import { MarketSnapshotTable, SnapshotTimestamp } from "@/components/market-snapshot-table";
import { dashboardMovers, getMarketDashboard, signalThreshold } from "@/lib/market-dashboard";
import { recentReports } from "@/lib/report-store";

const headings: Record<string, {title: string; description: string}> = {
  movers: {title: "Market movers", description: "Open Polymarket listings ranked by absolute change in YES price."},
  anomalies: {title: "Activity signals", description: "Open Polymarket listings with YES price moves of at least 6 percentage points."},
  research: {title: "AI Research", description: "Choose an open Polymarket market and generate a fresh report with citations and verification notes."},
  about: {title: "About DeepSignal", description: "Prediction-market intelligence built for transparent research."},
};

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const heading = headings[section];
  if (!heading) notFound();
  const isMovementPage = section === "movers" || section === "anomalies";
  const dashboard = isMovementPage ? await getMarketDashboard() : null;
  const movers = dashboard ? dashboardMovers(dashboard.markets) : [];
  const rows = section === "anomalies" ? movers.filter(m => Math.abs(m.change) >= signalThreshold) : movers;
  const isResearch = section === "research";
  const mode = isResearch ? researchMode((await headers()).get("host")) : null;
  const [feed, reports] = await Promise.all([
    mode ? liveMarkets() : null,
    isResearch ? recentReports().catch(() => null) : [],
  ]);
  const researchMarkets = feed?.status === "live"
    ? feed.markets.filter(openForResearch).map(({ id, question, slug }) => ({ id, question, slug }))
    : [];
  return <>
    <section className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> INTELLIGENCE WORKSPACE</div><h1>{heading.title}</h1><p>{heading.description}</p></div></section>
    {isMovementPage && <section className="panel table-panel">
      <div className="section-kicker"><span className="kicker-icon">{section === "movers" ? <TrendingUp size={16}/> : <Radar size={16}/>}</span> POLYMARKET SNAPSHOTS</div>
      <h2>{section === "movers" ? "Ranked movements" : "Highlighted signals"}</h2>
      {dashboard ? <>
        <SnapshotTimestamp capturedAt={dashboard.capturedAt}/>
        <p className="panel-description">Compared with a saved price about {dashboard.comparisonHours}h earlier.</p>
        {rows.length ? <MarketSnapshotTable markets={rows} comparisonHours={dashboard.comparisonHours}/>
          : <p className="panel-description">{movers.length ? "No markets crossed the threshold in this snapshot." : "Waiting for comparable snapshots."}</p>}
      </> : <p className="panel-description">Saved market snapshots are temporarily unavailable.</p>}
    </section>}
    {isResearch && <>
      {researchMarkets.length > 0 ? <ResearchMarketPicker markets={researchMarkets}/> :
        <section className="panel detail-panel">
          <p className="panel-description">{mode ? "No markets are available to research from the live feed right now." :
            "Live report generation is temporarily unavailable."}</p>
        </section>}
      <Link className="back-link" href="/markets">Browse live markets <ArrowRight size={16}/></Link>
    </>}
    {isResearch && <section className="panel detail-panel"><details><summary>Previous reports</summary>{reports === null ?
        <p className="panel-description">Saved live reports are temporarily unavailable.</p> : reports.length ?
        <ul>{reports.map((r) => <li key={r.market.id}><Link className="back-link" href={`/reports/${r.market.id}`}>{r.market.question}</Link> · {formatEasternTime(r.generatedAt)}</li>)}</ul> :
        <p className="panel-description">No previous reports are available.</p>}</details></section>}
    {section === "about" && <section className="panel detail-panel"><div className="section-kicker"><span className="kicker-icon"><BookOpen size={16}/></span> PRODUCT BRIEF</div>
      <h2>Discover the signals behind the probabilities.</h2><p>DeepSignal brings prediction-market activity, quantitative analysis, and evidence-based research into one workspace.</p>
      <p>DeepSignal stores Polymarket snapshots and publishes cited reports and forecast results as they become available.</p>
      <Link className="primary-button" href="/markets">Explore markets <ArrowRight size={16}/></Link></section>}
  </>;
}
