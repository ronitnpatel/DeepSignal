import Link from "next/link";
import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Layers3, Radio, TrendingUp, Zap } from "lucide-react";
import { LiveHistory } from "./live-history";
import { MarketSnapshotTable, SnapshotChange, SnapshotTimestamp } from "./market-snapshot-table";
import { formatChange, formatVolume, liveMarketHref } from "@/lib/markets";
import { dashboardMovers, signalThreshold, type MarketDashboard } from "@/lib/market-dashboard";

export function Overview({ dashboard }: { dashboard: MarketDashboard | null }) {
  const heading = <section className="page-heading">
    <div><h1>Market overview</h1>
      {dashboard && <SnapshotTimestamp capturedAt={dashboard.capturedAt}/>}
    </div>
    <Link className="outline-button" href="/research">Read market research <ArrowRight size={16}/></Link>
  </section>;
  if (!dashboard || !dashboard.markets.length) return <>{heading}<section className="panel detail-panel">
    <h2>{dashboard ? "No open markets in the latest snapshot" : "Saved market snapshots are unavailable"}</h2>
    <Link className="primary-button" href="/markets">Browse live markets <ArrowRight size={16}/></Link>
  </section></>;

  const { markets, comparisonHours, featuredId, featuredHistory } = dashboard;
  const featured = markets.find(market => market.id === featuredId) ?? markets[0];
  const featuredHref = liveMarketHref(featured.id, featured.slug ?? undefined);
  const movers = dashboardMovers(markets);
  const alerts = movers.filter(market => Math.abs(market.change) >= signalThreshold);
  const withVolume = markets.filter(market => market.volume24h !== null);
  const metrics = [
    { label: "Open markets", value: String(markets.length), detail: "In the latest snapshot", icon: Layers3 },
    { label: "Reported 24h volume", value: withVolume.length ? formatVolume(withVolume.reduce((sum, market) => sum + (market.volume24h ?? 0), 0)) : "—", detail: "Across markets with volume data", icon: BarChart3 },
    { label: "Largest move", value: movers.length ? formatChange(movers[0].change) : "—", detail: "Over about " + comparisonHours + "h", icon: TrendingUp },
    { label: "Activity signals", value: movers.length ? String(alerts.length) : "—", detail: movers.length ? "Moves of at least 6 pp" : "Waiting for comparable snapshots", icon: Radio },
  ];

  return <>
    {heading}
    <section className="metric-grid" aria-label="Market summary">
      {metrics.map(({label, value, detail, icon: Icon}) => <div className="metric-card" key={label}>
        <div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={17}/></span></div>
        <div className="metric-value">{value}</div><div className="metric-bottom"><small>{detail}</small></div>
      </div>)}
    </section>
    <div className="feature-grid">
      <section className="panel feature-panel">
        <div className="panel-heading"><div className="section-kicker"><span className="kicker-icon"><Activity size={16}/> </span> FEATURED MARKET</div>
          <Link className="icon-link" href={featuredHref} aria-label="Open featured market"><ArrowUpRight size={19}/></Link></div>
        <div className="feature-title-row"><span className="category-tag">{featured.category}</span><h2><Link href={featuredHref}>{featured.question}</Link></h2></div>
        <div className="feature-stats"><strong>{(featured.probability * 100).toFixed(1)}%</strong><span className="yes-label">YES</span>
          {featured.change !== null && <><SnapshotChange change={featured.change}/><span className="stat-period">{comparisonHours}h</span></>}
        </div>
        {featured.id === featuredId && <LiveHistory points={featuredHistory} label="YES price · Stored snapshots"/>}
        <div className="feature-footer"><span><BarChart3 size={15}/> {featured.volume24h === null ? "Volume unavailable" : formatVolume(featured.volume24h) + " 24h volume"}</span>
          <Link href={featuredHref}>Market details <ArrowRight size={15}/></Link></div>
      </section>
      <section className="panel radar-panel">
        <div className="section-kicker"><span className="kicker-icon amber"><Zap size={16}/></span> SIGNAL MONITOR</div>
        <h2>Activity signals</h2><p className="panel-description">YES price moved at least 6 percentage points over about {comparisonHours}h.</p>
        {alerts.length ? <div className="alert-list">{alerts.slice(0, 4).map(market =>
          <Link href={liveMarketHref(market.id, market.slug ?? undefined)} className="alert-row" key={market.id}>
            <span className={market.change < 0 ? "alert-icon down" : "alert-icon"}>{market.change < 0 ? <ArrowDownRight size={18}/> : <ArrowUpRight size={18}/>}</span>
            <span className="alert-text"><small>{market.category}</small><strong>{market.question}</strong></span>
            <SnapshotChange change={market.change}/>
          </Link>
        )}</div> : <p className="panel-description">{movers.length ? "No markets crossed the threshold in this snapshot." : "Waiting for comparable snapshots."}</p>}
        <Link href="/anomalies" className="panel-link">View all signals <ArrowRight size={15}/></Link>
      </section>
    </div>
    <section className="panel table-panel">
      <div className="table-heading"><div><h2>Markets by volume</h2></div><Link href="/markets" className="outline-button">Browse live markets <ArrowRight size={15}/></Link></div>
      <MarketSnapshotTable markets={markets.slice(0, 5)} comparisonHours={comparisonHours}/>
    </section>
  </>;
}
