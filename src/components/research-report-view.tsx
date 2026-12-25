import { formatEasternTime } from "@/lib/display-time";
import { premierLeagueEstimateMethod } from "@/lib/premier-league-forecast";
import type { ResearchReport } from "@/lib/research-graph";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { ReportChat, type ReportChatTarget } from "@/components/report-chat";
import { ReportCitation } from "@/components/report-citation";

export function ResearchReportView({ report, saved, chat }: { report: ResearchReport; saved: boolean; chat?: ReportChatTarget }) {
  const sourcesById = new Map(report.evidence.map((source) => [source.id, source]));
  return <>
    <section className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> {saved ? "SAVED RESEARCH" : "LIVE RESEARCH"}</div>
      <h1 className="detail-title">{report.market.question}</h1><p>Generated {formatEasternTime(report.generatedAt)} · {report.model}</p></div></section>
    <section className="panel detail-panel"><h2>Executive summary</h2><p>{report.content.summary}</p>
      <div className="diagnostic-grid"><div><small>Market YES at snapshot</small><strong>{(report.market.probability * 100).toFixed(1)}%</strong></div>
        <div><small>{report.estimateMethod === premierLeagueEstimateMethod ? "Premier League Elo estimate" : "Independent estimate"}</small>
          <strong>{report.content.estimate === null ? "Withheld" : (report.content.estimate * 100).toFixed(1) + "%"}</strong></div>
        <div><small>Confidence</small><strong>{report.content.confidence}</strong></div></div>
      {([["Arguments for YES",report.content.yes],["Arguments for NO",report.content.no]] as const).map(([title,claims]) =>
        <div key={title}><h3>{title}</h3>{claims.length ? <ul>{claims.map((c,i) => <li key={i}>
          <p>{c.text}</p>
          {[...new Set(c.sourceIds)].map((sourceId) => {
            const source = sourcesById.get(sourceId);
            return source ? <ReportCitation key={sourceId} source={source}/> :
              <p className="panel-description" key={sourceId}>[{sourceId}] Source unavailable.</p>;
          })}
        </li>)}</ul> : <p>Insufficient supporting evidence.</p>}</div>)}
      <p className="panel-description">Market snapshot retrieved {formatEasternTime(report.market.observedAt)}</p>
      {report.market.description && <details><summary>Market resolution rules</summary>
        <p className="description-text">{report.market.description}</p>
      </details>}
      <h3>Uncertainties</h3><ul>{report.content.uncertainties.map((u,i) => <li key={i}>{u}</li>)}</ul>
    </section>
    <AnalyticsPanel result={report.analytics}/>
    {chat && <ReportChat key={report.generatedAt} target={chat} sources={report.evidence}/> }
    <section className="panel detail-panel"><h2>Sources</h2>{report.evidence.length ? <ul>{report.evidence.map((e) => <li key={e.id}>
      <ReportCitation source={e}/>
    </li>)}</ul> : <p>No sources were retrieved.</p>}
      <h3>Verification notes</h3><ul>{report.verificationNotes.map((n,i) => <li key={i}>{n}</li>)}</ul></section>
  </>;
}
