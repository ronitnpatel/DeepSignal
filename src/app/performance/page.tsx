import Link from "next/link";
import { premierLeagueEstimateMethod } from "@/lib/premier-league-forecast";
import { PerformancePanel } from "@/components/performance-panel";

export const dynamic = "force-dynamic";

export default async function ForecastPerformancePage({ searchParams }: {
  searchParams: Promise<{ model?: string | string[] }>;
}) {
  const { model } = await searchParams;
  const eloOnly = model === premierLeagueEstimateMethod;
  return <>
    <section className="page-heading">
      <div>
        <div className="eyebrow"><span className="eyebrow-line"/> INTELLIGENCE WORKSPACE</div>
        <h1>Forecast performance</h1>
        <p>Track forecast evaluation as resolved predictions become available.</p>
      </div>
    </section>
    <nav aria-label="Forecast model" className="filter-bar forecast-filters">
      <Link className="outline-button" href="/performance" aria-current={!eloOnly ? "page" : undefined}>All forecasts</Link>
      <Link className="outline-button" href={{ pathname: "/performance", query: { model: premierLeagueEstimateMethod } }}
        aria-current={eloOnly ? "page" : undefined}>Premier League Elo</Link>
    </nav>
    <PerformancePanel eloOnly={eloOnly}/>
  </>;
}
