import Link from "next/link";
import { formatEasternTime } from "@/lib/display-time";
import { liveMarkets, marketProvider } from "@/lib/live-data";
import { liveMarketHref } from "@/lib/markets";
import type { ProviderMarket } from "@/lib/market-provider";

const limit = 12;
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

export async function RelatedMarkets({ market }: { market: ProviderMarket }) {
  if (!market.eventId) return null;
  let event;
  try { event = await marketProvider.getMarketEvent(market); }
  catch {
    return <section className="panel detail-panel"><h2>Related markets</h2>
      <p className="panel-description">Markets from this Polymarket event are temporarily unavailable.</p>
    </section>;
  }
  if (!event) return null;
  const tracked = new Set((await liveMarkets()).markets.map(item => item.id));
  const available = event.markets.filter(item => tracked.has(item.id));
  if (available.length < 2) return null;
  const currentIndex = available.findIndex((item) => item.id === market.id);
  const rows = available.filter((_, index) => index < limit - 1 || index === currentIndex ||
    (index === limit - 1 && currentIndex < limit));
  return <section className="panel detail-panel">
    <h2>Related markets</h2>
    <p className="panel-description">{event.title} · Retrieved {formatEasternTime(event.observedAt)}</p>
    <div className="table-scroll">
      <table className="market-table" aria-label="Related markets from the same Polymarket event">
        <thead><tr><th scope="col">Outcome</th><th scope="col">Market YES</th></tr></thead>
        <tbody>{rows.map((item) => <tr key={item.id}>
          <th scope="row">
            {item.id === market.id ? <>{item.label} <span className="category-tag">Current market</span></> :
              <Link className="market-name" href={liveMarketHref(item.id, item.slug)}>{item.label}</Link>}
            {item.closed && <span className="category-tag">Closed</span>}
            {item.question !== item.label && <p className="panel-description">{item.question}</p>}
          </th>
          <td className="numeric">{percent.format(item.probability)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="panel-description">Each probability comes from its own market. Open a market to check its resolution rules.</p>
    {available.length > rows.length && <p className="panel-description">Showing {rows.length} of {available.length} tracked markets for this event.</p>}
  </section>;
}