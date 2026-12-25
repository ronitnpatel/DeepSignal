import Link from "next/link";
import { CalibrationChart } from "./calibration-chart";
import { forecastEvaluation } from "@/lib/forecast-evaluation";
import { formatEasternTime } from "@/lib/display-time";
import { premierLeagueEstimateMethod } from "@/lib/premier-league-forecast";

export async function PerformancePanel({ eloOnly = false }: { eloOnly?: boolean }) {
  let evaluation: Awaited<ReturnType<typeof forecastEvaluation>>;
  try { evaluation = await forecastEvaluation(eloOnly); }
  catch {
    return <section className="panel detail-panel"><h2>Forecast scorecard</h2>
      <p className="panel-description">Live forecast evaluation is temporarily unavailable.</p></section>;
  }
  const { data: result } = evaluation;
  const modelLabel = eloOnly ? "Elo" : "Model";
  const reportModelQuery = eloOnly ? `&model=${premierLeagueEstimateMethod}` : "";
  const now = Date.now();
  const pct = (v: number | null) => v === null ? "—" : `${(v*100).toFixed(1)}%`;
  const calibration = result.ai ? { label: modelLabel, bins: result.ai.calibration }
    : result.marketAll ? { label: "Polymarket", bins: result.marketAll.calibration } : null;

  return <>
    <section className="panel detail-panel"><div className="section-kicker">LIVE EVALUATION</div>
      <h2>{eloOnly ? "Premier League Elo scorecard" : "Forecast scorecard"}</h2>
      <p className="panel-description">One forecast per market, using the earliest eligible report.
        {" "}{eloOnly
          ? "This view includes markets whose earliest eligible report contains a Premier League Elo estimate."
          : "Market scores cover all resolved records. The paired comparison uses the same markets for both sides."}</p>
      <div className="diagnostic-grid">{[
        ["Market Brier",result.marketAll?.brier.toFixed(3) ?? "—"],
        ["Market log loss",result.marketAll?.logLoss.toFixed(3) ?? "—"],
        ["Model coverage",pct(result.coverage)],
        [eloOnly ? "Paired forecasts resolved" : "Resolved markets", `${result.count} / ${result.forecastCount}`],
      ].map(([k,v]) => <div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
    </section>
    <section className="panel detail-panel">
      <h2>Pending forecasts</h2>
      {result.pendingForecasts.length ? <>
        <p className="panel-description">These markets are waiting for an official outcome. The table shows the YES probabilities saved with each forecast.</p>
        <div className="table-scroll"><table className="market-table" aria-label="Pending forecasts">
          <thead><tr>
            <th scope="col">Market</th><th scope="col">Forecast saved</th><th scope="col">Scheduled close</th>
            <th scope="col">Status</th><th scope="col">Polymarket YES</th><th scope="col">Price observed</th>
            <th scope="col">{modelLabel} YES</th>
          </tr></thead>
          <tbody>{result.pendingForecasts.map((forecast) => <tr key={forecast.marketId}>
            <th scope="row">{forecast.question}
              {forecast.reportId && <div><Link className="back-link" href={`/reports/${forecast.marketId}?reportId=${forecast.reportId}${reportModelQuery}`}>View forecast report</Link></div>}
            </th>
            <td><time dateTime={forecast.predictedAt}>{formatEasternTime(forecast.predictedAt)}</time></td>
            <td>{forecast.closesAt ? <time dateTime={forecast.closesAt}>{formatEasternTime(forecast.closesAt)}</time> : "Unavailable"}</td>
            <td>{forecast.closesAt && Date.parse(forecast.closesAt) > now ? "Before scheduled close" : "Awaiting settlement"}</td>
            <td className="numeric">{pct(forecast.marketProbability)}</td>
            <td>{forecast.marketObservedAt ? <time dateTime={forecast.marketObservedAt}>{formatEasternTime(forecast.marketObservedAt)}</time> : "Unavailable"}</td>
            <td>{forecast.aiProbability === null ? "Withheld" : pct(forecast.aiProbability)}</td>
          </tr>)}</tbody>
        </table></div>
      </> : <p className="panel-description">No saved forecasts are waiting to resolve.</p>}
    </section>
    <section className="panel detail-panel">
      <h2>Resolved markets</h2>
      <p className="panel-description">Each row shows the saved YES probabilities and the error once the market resolved. Lower Brier scores are better.</p>
      {result.resolvedMarkets.length ? <div className="table-scroll"><table className="market-table" aria-label="Resolved markets">
        <thead><tr>
          <th scope="col">Market</th><th scope="col">Forecast saved</th><th scope="col">Resolved</th>
          <th scope="col">Outcome</th><th scope="col">Polymarket YES</th><th scope="col">Price observed</th><th scope="col">Market Brier</th>
          <th scope="col">{modelLabel} YES</th><th scope="col">{modelLabel} Brier</th>
        </tr></thead>
        <tbody>{result.resolvedMarkets.map((market) => <tr key={market.marketId}>
          <th scope="row">{market.question}
            {market.reportId && <div><Link className="back-link" href={`/reports/${market.marketId}?reportId=${market.reportId}${reportModelQuery}`}>View scored report</Link></div>}
          </th>
          <td><time dateTime={market.predictedAt}>{formatEasternTime(market.predictedAt)}</time></td>
          <td><time dateTime={market.resolvedAt}>{formatEasternTime(market.resolvedAt)}</time></td>
          <td>{market.outcome === 1 ? "YES" : "NO"}</td>
          <td className="numeric">{pct(market.marketProbability)}</td>
          <td>{market.marketObservedAt ? <time dateTime={market.marketObservedAt}>{formatEasternTime(market.marketObservedAt)}</time> : "Unavailable"}</td>
          <td className="numeric">{market.marketBrier.toFixed(3)}</td>
          <td>{market.aiProbability === null ? "Withheld" : pct(market.aiProbability)}</td>
          <td className="numeric">{market.aiBrier?.toFixed(3) ?? "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="panel-description">No saved forecasts have resolved yet.</p>}
    </section>
    <section className="panel detail-panel"><h2>{modelLabel} and market comparison</h2>
      {result.ai && result.market ? <>
        <div className="diagnostic-grid">{[
          [`${modelLabel} Brier`,result.ai.brier.toFixed(3)],["Paired market Brier",result.market.brier.toFixed(3)],
          [`${modelLabel} log loss`,result.ai.logLoss.toFixed(3)],["Paired market log loss",result.market.logLoss.toFixed(3)],
          [`${modelLabel} accuracy`,pct(result.ai.accuracy)],
        ].map(([k,v]) => <div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
        <p className="panel-description">{result.pairedCount} resolved {result.pairedCount === 1 ? "pair" : "pairs"}. Lower Brier score and log loss are better.</p>
      </> : <p className="panel-description">No paired scores yet. Both forecasts will be scored on each market that settles.</p>}
    </section>
    <section className="panel detail-panel"><h2>Calibration</h2>
      {calibration ? <>
        <p className="panel-description">{calibration.label} predictions and observed YES frequency by probability band. Small samples are descriptive.</p>
        <CalibrationChart bins={calibration.bins}/>
      </> : <p className="panel-description">Calibration will appear once a saved forecast resolves.</p>}
    </section>
    {!eloOnly && result.categories.length > 0 && <section className="panel detail-panel"><h2>Paired performance by category</h2><div className="table-scroll"><table className="market-table">
      <thead><tr><th>Category</th><th>Records</th><th>Model Brier</th><th>Market Brier</th></tr></thead>
      <tbody>{result.categories.map((c) => <tr key={c.category}><td>{c.category}</td><td>{c.count}</td><td>{c.aiBrier.toFixed(3)}</td><td>{c.marketBrier.toFixed(3)}</td></tr>)}</tbody>
    </table></div></section>}
  </>;
}
