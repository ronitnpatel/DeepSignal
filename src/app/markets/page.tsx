import { Explorer } from "@/components/explorer";
import { LiveMarketRefresh } from "@/components/live-market-refresh";
import { SnapshotTimestamp } from "@/components/market-snapshot-table";
import { formatEasternTime } from "@/lib/display-time";
import { liveMarkets } from "@/lib/live-data";
import { getMarketDashboard } from "@/lib/market-dashboard";

export const dynamic = "force-dynamic";

export default async function MarketsPage() {
  const { markets, status } = await liveMarkets();
  const snapshot = markets.length ? null : await getMarketDashboard();
  const rows = snapshot?.markets ?? markets.map(market => ({
    id: market.id, slug: market.slug ?? null, question: market.question, category: market.category,
    probability: market.probability, volume24h: market.volume24h, liquidity: market.liquidity,
    change: market.change24h, comparisonAt: null,
  }));
  const observedAt = markets[0]?.observedAt;

  return <>
    <section className="page-heading">
      <div><h1>Live markets</h1><p>Search and filter the open Polymarket markets tracked by DeepSignal.</p></div>
    </section>
    {snapshot ? <SnapshotTimestamp capturedAt={snapshot.capturedAt} savedOnly/> : observedAt &&
      <p className="panel-description">{status === "live" ? "Polymarket feed" : "Last available Polymarket data"} · Retrieved{" "}
        <time dateTime={observedAt}>{formatEasternTime(observedAt)}</time>
      </p>}
    <LiveMarketRefresh/>
    <Explorer source={rows} comparisonHours={snapshot?.comparisonHours}
      emptyMessage={status === "unavailable" && !rows.length ? "The market feed is temporarily unavailable." : undefined}/>
  </>;
}
