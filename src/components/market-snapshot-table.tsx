import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { formatEasternTime } from "@/lib/display-time";
import { formatChange, formatVolume, liveMarketHref } from "@/lib/markets";
import type { DashboardMarket, MarketDashboard } from "@/lib/market-dashboard";

export function SnapshotTimestamp({ capturedAt, savedOnly = false }: { capturedAt: string; savedOnly?: boolean }) {
  const stale = Date.now() - Date.parse(capturedAt) > 30 * 60_000;
  return <p className="panel-description">{savedOnly || stale ? "Last saved Polymarket snapshot" : "Polymarket snapshot"} as of{" "}
    <time dateTime={capturedAt}>{formatEasternTime(capturedAt)}</time>.
  </p>;
}

export function SnapshotChange({ change }: { change: number | null }) {
  if (change === null) return <span className="muted">—</span>;
  return <span className={change >= 0 ? "change-up" : "change-down"}>{formatChange(change)}</span>;
}

export type MarketTableRow = Pick<DashboardMarket, "id" | "slug" | "question" | "category" | "probability" | "change" | "comparisonAt" | "volume24h"> & {
  liquidity?: number | null;
};

export type MarketSortKey = "question" | "category" | "probability" | "change" | "volume24h" | "liquidity";
export type MarketSort = { key: MarketSortKey; direction: "ascending" | "descending" };

export function MarketSnapshotTable({ markets, comparisonHours, showLiquidity = false, sort, onSort }: {
  markets: MarketTableRow[]; comparisonHours?: MarketDashboard["comparisonHours"]; showLiquidity?: boolean;
  sort?: MarketSort; onSort?: (key: MarketSortKey) => void;
}) {
  function heading(key: MarketSortKey, label: string) {
    const direction = sort?.key === key ? sort.direction : undefined;
    const Arrow = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ChevronsUpDown;
    return <th scope="col" aria-sort={direction}>{onSort ?
      <button className="market-sort-button" type="button" onClick={() => onSort(key)}>
        {label}<Arrow size={12} aria-hidden="true"/>
      </button> : label}</th>;
  }

  return <div className="table-scroll"><table className="market-table">
    <thead><tr>
      {heading("question", "Market")}
      {heading("category", "Category")}
      {heading("probability", "YES")}
      {heading("change", (comparisonHours ?? 24) + "h change")}
      {heading("volume24h", "24h volume")}
      {showLiquidity && heading("liquidity", "Liquidity")}
    </tr></thead>
    <tbody>{markets.map((market) => <tr key={market.id}>
      <th scope="row"><Link className="market-name" href={liveMarketHref(market.id, market.slug ?? undefined)}>{market.question}</Link></th>
      <td><span className="category-tag">{market.category}</span></td>
      <td className="numeric">{(market.probability * 100).toFixed(1)}%</td>
      <td title={market.comparisonAt ? "Compared with " + formatEasternTime(market.comparisonAt) : comparisonHours ? "No comparable saved price" : undefined}>
        <SnapshotChange change={market.change}/>
      </td>
      <td className="numeric muted">{market.volume24h === null ? "—" : formatVolume(market.volume24h)}</td>
      {showLiquidity && <td className="numeric muted">{market.liquidity == null ? "—" : formatVolume(market.liquidity)}</td>}
    </tr>)}</tbody>
  </table></div>;
}
