import Link from "next/link";
import { CrossMarketAgent, CrossMarketBoard } from "./cross-market-workspace";

const tabs = [
  { view: "markets", href: "/cross-market", label: "Matched Markets" },
  { view: "hunter", href: "/cross-market/hunter", label: "Disagreement Hunter" },
  { view: "agent", href: "/cross-market/agent", label: "Ask the Market Agent" },
] as const;

export function CrossMarketPage({ view }: { view: (typeof tabs)[number]["view"] }) {
  return <>
    <section className="page-heading">
      <div>
        <h1>Arbitrage Watch</h1>
        <p>Compare live prices for the same game on Polymarket and Kalshi.</p>
      </div>
    </section>
    <nav aria-label="Arbitrage Watch tabs" className="filter-bar forecast-filters">
      {tabs.map(tab => <Link key={tab.view} className="outline-button" href={tab.href}
        aria-current={tab.view === view ? "page" : undefined}>{tab.label}</Link>)}
    </nav>
    {view === "agent" ? <CrossMarketAgent hosted={process.env.VERCEL === "1"}/>
      : <CrossMarketBoard key={view} view={view} hosted={process.env.VERCEL === "1"}/>}
  </>;
}
