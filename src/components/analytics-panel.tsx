import type { Analytics } from "@/lib/analytics";

export function AnalyticsPanel({ result }: { result: Analytics }) {
  const percent = (v: number | null) => v === null ? "Unavailable" : `${(v*100).toFixed(2)} pp`;
  const score = (v: number | null) => v === null ? "Unavailable" : `${v.toFixed(2)}σ`;
  return <section className="panel detail-panel">
    <div className="section-kicker"><span className="kicker-icon">∿</span> QUANTITATIVE ANALYSIS</div>
    <h2>Movement diagnostics</h2>
    <p className="panel-description">Calculated from the available price observations. Sparse intervals can affect comparisons.</p>
    <div className="diagnostic-grid">
      {[["Change",percent(result.change)],["Volatility",percent(result.volatility)],["Momentum",percent(result.momentum)],
        ["Movement z-score",score(result.components.movement)],["Volume z-score",score(result.components.volume)],
        ["Volatility z-score",score(result.components.volatility)],["Anomaly score",result.anomalyScore === null ? "Unavailable" : `${result.anomalyScore}/100`]
      ].map(([label,value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}
    </div>
    <p className="panel-description">The score averages available absolute z-scores, capped at 5σ and scaled to 100. At least five baseline observations are required for each component.</p>
  </section>;
}
